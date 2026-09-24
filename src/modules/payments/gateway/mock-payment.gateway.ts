import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  CreatePaymentInput,
  PaymentGateway,
  PaymentGatewayResult,
  PaymentStatusResult,
  RefundResult,
} from './payment-gateway.interface';
import {
  PermanentPaymentError,
  PaymentTimeoutError,
  RetryablePaymentError,
} from './payment-gateway.errors';

export type PaymentScenario = 'success' | 'timeout' | 'transient-failure' | 'permanent-failure';

interface StoredCharge {
  status: 'succeeded';
  providerPaymentId: string;
  providerRequestId: string;
}

/**
 * MockPaymentGateway — stands in for a real payment provider (Stripe/Adyen).
 *
 * It behaves like a real HTTP API:
 *  - carries its OWN idempotency store: re-sending the same idempotencyKey
 *    returns the ORIGINAL result instead of charging again (no double charge);
 *  - supports failure/timeout scenarios for demos and tests;
 *  - records "provider-side truth" so crash/reconciliation scenarios work.
 *
 * IMPORTANT: no real money, no real cards — this is a simulation with the same
 * architectural shape as a production integration.
 */
@Injectable()
export class MockPaymentGateway implements PaymentGateway {
  readonly name = 'mock';

  private readonly logger = new Logger('MockPaymentGateway');

  /** idempotencyKey → stored result (simulates the provider's own side). */
  private readonly charges = new Map<string, StoredCharge>();

  /** our payment reference (payment.id) → stored result, for reconciliation. */
  private readonly chargesByReference = new Map<string, StoredCharge>();

  /** providerPaymentId → status for status lookups. */
  private readonly statusByProviderId = new Map<string, StoredCharge>();

  private readonly transientFailures = new Map<string, number>();

  constructor(
    /** Default scenario applied when a request does not override it. */
    private readonly defaultScenario: PaymentScenario = 'success',
    /** Simulated network latency before provider answers. */
    private readonly latencyMs = 0,
  ) {}

  /**
   * Reset in-memory state (tests/demos only).
   */
  reset(): void {
    this.charges.clear();
    this.chargesByReference.clear();
    this.statusByProviderId.clear();
    this.transientFailures.clear();
  }

  async createPayment(input: CreatePaymentInput): Promise<PaymentGatewayResult> {
    await this.sleep(this.latencyMs);
    const scenario = input.scenario ?? this.defaultScenario;

    // ── Provider-side idempotency: replay returns the original result ──────
    const existing = this.charges.get(input.idempotencyKey);
    if (existing) {
      this.logger.log(
        `Idempotent replay: key=${input.idempotencyKey} returned existing charge ${existing.providerPaymentId}`,
      );
      return { ...existing };
    }

    switch (scenario) {
      case 'success': {
        const charge = this.recordCharge(input);
        return { ...charge };
      }

      case 'timeout': {
        // Simulates: the provider PROCESSED the charge but the response was
        // lost (timeout/crash). Later attempts with the same idempotency key
        // discover the existing charge and return SUCCESS.
        this.recordCharge(input);
        throw new PaymentTimeoutError();
      }

      case 'transient-failure': {
        const attempts = this.transientFailures.get(input.idempotencyKey) ?? 0;
        this.transientFailures.set(input.idempotencyKey, attempts + 1);
        // First TWO attempts fail with a transient 503-like error, third succeeds.
        if (attempts < 2) {
          throw new RetryablePaymentError('Provider temporarily unavailable (503)');
        }
        const charge = this.recordCharge(input);
        return { ...charge };
      }

      case 'permanent-failure': {
        throw new PermanentPaymentError('Card declined by provider', 'CARD_DECLINED');
      }

      default:
        throw new PermanentPaymentError(`Unknown scenario: ${scenario}`, 'BAD_SCENARIO');
    }
  }

  async getPaymentStatus(providerPaymentId: string): Promise<PaymentStatusResult> {
    await this.sleep(this.latencyMs);
    const charge =
      this.chargesByReference.get(providerPaymentId) ?? this.statusByProviderId.get(providerPaymentId);
    if (!charge) {
      return { status: 'unknown', raw: { reference: providerPaymentId, found: false } };
    }
    return { status: 'succeeded', providerPaymentId: charge.providerPaymentId, raw: { found: true } };
  }

  async refundPayment(_reference: string): Promise<RefundResult> {
    await this.sleep(this.latencyMs);
    return { status: 'refunded', providerRequestId: `ref_${randomUUID()}` };
  }

  private recordCharge(input: CreatePaymentInput): StoredCharge {
    const charge: StoredCharge = {
      status: 'succeeded',
      providerPaymentId: `pay_${randomUUID()}`,
      providerRequestId: `req_${randomUUID()}`,
    };
    this.charges.set(input.idempotencyKey, charge);
    this.chargesByReference.set(input.reference, charge);
    this.statusByProviderId.set(charge.providerPaymentId, charge);
    return charge;
  }

  private sleep(ms: number): Promise<void> {
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
  }
}