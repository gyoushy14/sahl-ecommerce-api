import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { OrderStatus, PaymentAttemptStatus, PaymentStatus, Role } from '../../common/types';
import { canTransitionOrder } from '../../common/types/order-state-machine';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { Order } from '../orders/entities/order.entity';
import { withRetry, RetryAborted } from '../../common/utils/retry';
import { Payment } from './entities/payment.entity';
import { PaymentAttempt } from './entities/payment-attempt.entity';
import { PAYMENT_GATEWAY } from './gateway/payment-gateway.token';
import { PaymentGateway, PaymentGatewayResult } from './gateway/payment-gateway.interface';
import {
  PaymentTimeoutError,
  isRetryableGatewayError,
} from './gateway/payment-gateway.errors';
import { PaymentScenario } from './gateway/mock-payment.gateway';

/**
 * Payment orchestration.
 *
 * The sequence (each phase deliberately separated):
 *
 *   1. Idempotency check   — same Idempotency-Key → return the SAME payment,
 *                            never create a second charge.
 *   2. Order validation    — order exists, owned by the caller, payable.
 *   3. Local record        — Payment row inserted with the idempotency key
 *                            (partial unique index = the DB enforces it even
 *                            under concurrent retries).
 *   4. Provider attempts   — bounded retries w/ exponential backoff + jitter.
 *   5. Outcome mapping:
 *        success            → payment SUCCEEDED, order → PAID
 *        timeout (all)      → payment UNKNOWN (never "failed" — the provider
 *                             may have charged us; see docs/payments.md)
 *        permanent failure  → payment FAILED
 *
 * Reconciliation (POST /payments/:id/reconcile) resolves the UNKNOWN case by
 * asking the provider for the real outcome.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger('PaymentsService');

  constructor(
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(PaymentAttempt) private readonly attempts: Repository<PaymentAttempt>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Initiate a payment for an order.
   *
   * Requires the `Idempotency-Key` header. See docs/payments.md for the
   * duplicate-prevention story.
   */
  async initiatePayment(
    user: AuthenticatedUser,
    orderId: string,
    idempotencyKey: string,
    scenarioHeader?: string,
  ): Promise<Payment> {
    if (!idempotencyKey) {
      throw new BadRequestException('Idempotency-Key header is required for payment creation');
    }

    // ── 1. Idempotency replay ─────────────────────────────────────────────
    const existing = await this.payments.findOne({
      where: { idempotencyKey },
      relations: { order: true, attempts: true },
    });
    if (existing) {
      this.ensureCanAccess(user, existing);
      // Replay: return the state WITHOUT charging again.
      this.logger.log(`Idempotent replay for key=${idempotencyKey}, returning payment ${existing.id}`);
      return existing;
    }

    // ── 2. Order validation ───────────────────────────────────────────────
    const order = await this.orders.findOne({ where: { id: orderId }, relations: { payment: true } });
    if (!order) throw new NotFoundException('Order not found');
    const isStaff = user.role === Role.ADMIN || user.role === Role.MANAGER;
    if (order.userId !== user.sub && !isStaff) {
      throw new ForbiddenException('You can only pay for your own orders');
    }

    // One payment per order (unique constraint) — if one already exists we
    // return it instead of charging twice.
    if (order.payment) {
      this.ensureCanAccess(user, order.payment);
      return order.payment;
    }

    // ── 3. Create the local payment record (idempotency key enforced by a
    //        partial unique index; concurrent identical requests race here,
    //        the loser hits 23505 and is served the winner's record). ─────
    let payment: Payment;
    try {
      payment = await this.dataSource.transaction(async (manager) => {
        const created = await manager.save(
          manager.create(Payment, {
            orderId: order.id,
            userId: order.userId,
            amountCents: order.totalCents,
            currency: order.currency,
            status: PaymentStatus.PROCESSING,
            provider: this.gateway.name,
            idempotencyKey,
          }),
        );
        // ensure the order is not suddenly paid by a race
        const fresh = await manager.findOne(Order, { where: { id: order.id } });
        if (!fresh || ![OrderStatus.PENDING, OrderStatus.CONFIRMED].includes(fresh.status)) {
          throw new ConflictException('Order is not in a payable state');
        }
        return created;
      });
    } catch (err) {
      if ((err as { driverError?: { code?: string } })?.driverError?.code === '23505') {
        const winner = await this.payments.findOne({
          where: { idempotencyKey },
          relations: { order: true, attempts: true },
        });
        if (winner) return winner;
      }
      throw err;
    }

    // ── 4. Provider attempts (bounded retry, backoff, jitter) ─────────────
    // maxAttempts/baseDelay come from env so tests/demos can drive scenarios
    // (e.g. PAYMENT_MAX_ATTEMPTS=1 + timeout → UNKNOWN → reconcile).
    const maxAttempts = parseInt(process.env.PAYMENT_MAX_ATTEMPTS ?? '3', 10);
    const baseDelayMs = parseInt(process.env.PAYMENT_BASE_DELAY_MS ?? '200', 10);
    const scenario = this.resolveScenario(scenarioHeader);
    const state = { attemptsMade: 0 };

    try {
      const result = await withRetry(
        () => {
          state.attemptsMade += 1;
          return this.executeAttempt(payment, state.attemptsMade, scenario);
        },
        {
          maxAttempts,
          baseDelayMs,
          maxDelayMs: 2000,
          isRetryable: (err) => isRetryableGatewayError(err),
          onRetry: (info) =>
            this.logger.warn(
              `Payment ${payment.id} attempt ${info.attempt} failed (${(info.error as Error)?.message}), retrying in ${info.delayMs}ms`,
            ),
        },
      );

      await this.markSucceeded(payment, order, result);
    } catch (err) {
      const cause = err instanceof RetryAborted ? err.cause : err;

      if (cause instanceof PaymentTimeoutError) {
        // Provider may or may not have charged us — mark UNKNOWN, DO NOT
        // create a second payment. Reconciliation will resolve it.
        await this.markUnknown(payment, order);
      } else {
        await this.markFailed(payment, order, cause);
      }
    }

    return this.payments.findOne({
      where: { id: payment.id },
      relations: { order: true, attempts: true },
    }) as Promise<Payment>;
  }

  async getPayment(user: AuthenticatedUser, paymentId: string): Promise<Payment> {
    const payment = await this.payments.findOne({
      where: { id: paymentId },
      relations: { order: true, attempts: true },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    this.ensureCanAccess(user, payment);
    return payment;
  }

  /**
   * Reconciliation — resolves UNKNOWN/PENDING payments by asking the PROVIDER
   * for ground truth:
   *
   *   our DB says PENDING   +   provider says SUCCESS  →  mark SUCCEEDED
   *   our DB says PENDING   +   provider says FAILED   →  mark FAILED
   *   provider has no record                            →  stays UNKNOWN
   *
   * This is the "crash between charge and DB-update" recovery path
   * (see docs/payments.md §crash-consistency).
   */
  async reconcile(user: AuthenticatedUser, paymentId: string): Promise<Payment & { reconciliation?: unknown }> {
    const payment = await this.getPayment(user, paymentId);
    const order = await this.orders.findOne({ where: { id: payment.orderId } });
    if (!order) throw new NotFoundException('Order not found');

    const before = payment.status;
    let after = payment.status;
    let providerSays = 'unknown';

    if (payment.status === PaymentStatus.SUCCEEDED) {
      return { ...payment, reconciliation: { before, after, providerSays: 'succeeded (already local)', performed: false } };
    }

    // Ask the provider using OUR payment id as the reference.
    const provider = await this.gateway.getPaymentStatus(payment.id);
    providerSays = provider.status;

    if (provider.status === 'succeeded') {
      await this.markSucceeded(payment, order, {
        status: 'succeeded',
        providerPaymentId: provider.providerPaymentId ?? payment.providerPaymentId ?? `pay_${payment.id}`,
        providerRequestId: `rec_${payment.id}`,
      });
      after = PaymentStatus.SUCCEEDED;
    } else if (provider.status === 'failed') {
      payment.status = PaymentStatus.FAILED;
      payment.errorCode = 'PROVIDER_REPORTED_FAILURE';
      payment.errorMessage = 'Provider reports the payment failed';
      payment.reconciledAt = new Date();
      after = PaymentStatus.FAILED;
      await this.payments.save(payment);
    }

    return {
      ...(await this.getPayment(user, paymentId)),
      reconciliation: { before, after, providerSays, performed: before !== after },
    };
  }

  // ── internals ────────────────────────────────────────────────────────────

  /** One gateway call + one auditable PaymentAttempt row. */
  private async executeAttempt(
    payment: Payment,
    attemptNumber: number,
    scenario?: PaymentScenario,
  ): Promise<PaymentGatewayResult> {
    const startedAt = Date.now();
    const attempt = await this.attempts.save(
      this.attempts.create({
        paymentId: payment.id,
        attemptNumber,
        status: PaymentAttemptStatus.STARTED,
      }),
    );

    try {
      const result = await this.gateway.createPayment({
        reference: payment.id,
        orderId: payment.orderId,
        amountCents: payment.amountCents,
        currency: payment.currency,
        idempotencyKey: payment.idempotencyKey!,
        scenario,
      });
      attempt.status = PaymentAttemptStatus.SUCCEEDED;
      attempt.providerRequestId = result.providerRequestId;
      attempt.providerPaymentId = result.providerPaymentId;
      attempt.latencyMs = Date.now() - startedAt;
      await this.attempts.save(attempt);
      return result;
    } catch (err) {
      attempt.status =
        err instanceof PaymentTimeoutError ? PaymentAttemptStatus.TIMEOUT : PaymentAttemptStatus.FAILED;
      attempt.errorCode = (err as { code?: string }).code ?? 'PROVIDER_ERROR';
      attempt.errorMessage = (err as Error).message;
      attempt.latencyMs = Date.now() - startedAt;
      await this.attempts.save(attempt);
      throw err;
    }
  }

  private async markSucceeded(payment: Payment, order: Order, result: PaymentGatewayResult): Promise<void> {
    payment.status = PaymentStatus.SUCCEEDED;
    payment.providerPaymentId = result.providerPaymentId;
    payment.externalReference = result.providerRequestId;
    payment.errorCode = null;
    payment.errorMessage = null;
    payment.succeededAt = new Date();
    await this.payments.save(payment);

    // Advance the order through the state machine (PENDING → PAID).
    if (order.status !== OrderStatus.PAID && canTransitionOrder(order.status, OrderStatus.PAID)) {
      await this.orders.update({ id: order.id }, { status: OrderStatus.PAID });
    }
  }

  private async markUnknown(payment: Payment, _order: Order): Promise<void> {
    payment.status = PaymentStatus.UNKNOWN;
    payment.errorCode = 'TIMEOUT';
    payment.errorMessage = 'Provider did not confirm within the timeout — outcome unknown, do not re-charge blindly';
    await this.payments.save(payment);
  }

  private async markFailed(payment: Payment, order: Order, cause: unknown): Promise<void> {
    payment.status = PaymentStatus.FAILED;
    payment.errorCode = (cause as { code?: string }).code ?? 'PROVIDER_ERROR';
    payment.errorMessage = (cause as Error)?.message ?? 'Payment failed';
    await this.payments.save(payment);

    // Order stays PENDING so the user can pay again... but note: the unique
    // payments.order_id constraint means a retry reuses THIS payment record
    // (see docs/payments.md for production caveats).
    void order;
  }

  private ensureCanAccess(user: AuthenticatedUser, payment: Payment): void {
    const isStaff = user.role === Role.ADMIN || user.role === Role.MANAGER;
    if (payment.userId !== user.sub && !isStaff) {
      throw new ForbiddenException('You can only access your own payments');
    }
  }

  /** Scenario override is a DEMO/TEST mechanism only (never honored in production). */
  private resolveScenario(header?: string): PaymentScenario | undefined {
    if (this.configService.getOrThrow<string>('nodeEnv') === 'production') return undefined;
    const allowed: PaymentScenario[] = ['success', 'timeout', 'transient-failure', 'permanent-failure'];
    const candidate = (header ?? '').toLowerCase();
    if (allowed.includes(candidate as PaymentScenario)) return candidate as PaymentScenario;
    return undefined;
  }
}