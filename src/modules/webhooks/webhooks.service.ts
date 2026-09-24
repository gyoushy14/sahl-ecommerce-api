import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { OrderStatus, PaymentEventType, PaymentStatus, WebhookEventStatus } from '../../common/types';
import { canTransitionOrder } from '../../common/types/order-state-machine';
import { Order } from '../orders/entities/order.entity';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentWebhookDto } from './dto/payment-webhook.dto';
import { WebhookEvent } from './entities/webhook-event.entity';
import { WebhookSignatureService } from './webhook-signature.service';

export interface WebhookHandlingResult {
  success: true;
  duplicate?: boolean;
}

/**
 * Webhook ingestion.
 *
 * Webhook delivery is AT-LEAST-ONCE: the provider may deliver the same event
 * many times. Processing must therefore be idempotent:
 *
 *   1. Verify HMAC signature (raw body bytes).
 *   2. Validate the payload (DTO).
 *   3. Deduplicate: event_id has a UNIQUE constraint — a second delivery
 *      either finds the row already processed, or hits the constraint while
 *      inserting (concurrent duplicates) → both paths return 200 without
 *      repeating side effects.
 *   4. Process + persist in ONE transaction (no lost/partial side effects).
 *   5. Return 200 so the provider stops retrying.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger('WebhooksService');

  constructor(
    @InjectRepository(WebhookEvent) private readonly events: Repository<WebhookEvent>,
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly signatureService: WebhookSignatureService,
    private readonly dataSource: DataSource,
  ) {}

  async handlePaymentWebhook(
    signature: string | undefined,
    rawBody: Buffer,
    dto: PaymentWebhookDto,
  ): Promise<WebhookHandlingResult> {
    // 1. Signature first — the payload is never trusted on its own.
    this.signatureService.verify(rawBody, signature);

    // 3. Already processed exactly once?
    const existing = await this.events.findOne({ where: { eventId: dto.eventId } });
    if (existing) {
      this.logger.log(`Duplicate webhook event_id=${dto.eventId} ignored (already ${existing.status})`);
      return { success: true, duplicate: true };
    }

    try {
      await this.dataSource.transaction(async (manager) => {
        // Persist the event (receipt) + apply side effects atomically.
        const event = manager.create(WebhookEvent, {
          eventId: dto.eventId,
          type: dto.type,
          payload: dto as unknown as Record<string, unknown>,
          status: WebhookEventStatus.RECEIVED,
          processedAt: new Date(),
        });
        await manager.save(event);
        await this.applyEvent(manager, dto);
        event.status = WebhookEventStatus.PROCESSED;
        await manager.save(event);
      });
    } catch (err) {
      // Concurrent duplicate delivery: the loser hits the unique index.
      if ((err as { driverError?: { code?: string } })?.driverError?.code === '23505') {
        this.logger.log(`Concurrent duplicate webhook event_id=${dto.eventId} ignored`);
        return { success: true, duplicate: true };
      }
      // Any other processing error: record it (never silently swallowed).
      this.logger.error(
        `Failed to process webhook event_id=${dto.eventId}: ${(err as Error).message}`,
        (err as Error).stack,
      );
      await this.events.update({ eventId: dto.eventId }, { status: WebhookEventStatus.FAILED, error: (err as Error).message });
      throw err;
    }

    return { success: true };
  }

  /**
   * Map a provider event to OUR local state. Runs inside the same transaction
   * as the event insert → crash-consistent.
   *
   * Guarded by status checks so re-processing (belt & braces beyond the
   * event_id dedup) never overwrites a newer state (e.g. a paid payment stays
   * paid even if an old duplicate 'failed' event arrives late).
   */
  private async applyEvent(manager: import('typeorm').EntityManager, dto: PaymentWebhookDto): Promise<void> {
    const payment = await manager.findOne(Payment, {
      where: { id: dto.data.paymentReference },
    });
    if (!payment) {
      this.logger.warn(`Webhook ${dto.eventId} references unknown payment ${dto.data.paymentReference}`);
      return; // event consumed + recorded; nothing to update
    }

    if (payment.amountCents !== dto.data.amountCents) {
      this.logger.warn(
        `Webhook ${dto.eventId}: amount mismatch provider=${dto.data.amountCents} local=${payment.amountCents}`,
      );
    }

    switch (dto.type) {
      case PaymentEventType.PAYMENT_SUCCEEDED: {
        if (payment.status !== PaymentStatus.SUCCEEDED) {
          payment.status = PaymentStatus.SUCCEEDED;
          payment.providerPaymentId = dto.data.providerPaymentId ?? payment.providerPaymentId;
          payment.succeededAt = new Date(dto.occurredAt);
          await manager.save(payment);
        }
        const order = await manager.findOne(Order, { where: { id: payment.orderId } });
        if (order && order.status !== OrderStatus.PAID && canTransitionOrder(order.status, OrderStatus.PAID)) {
          await manager.update(Order, { id: order.id }, { status: OrderStatus.PAID });
        }
        break;
      }
      case PaymentEventType.PAYMENT_FAILED: {
        if (payment.status === PaymentStatus.PENDING || payment.status === PaymentStatus.PROCESSING) {
          payment.status = PaymentStatus.FAILED;
          payment.errorCode = 'WEBHOOK_REPORTED_FAILURE';
          payment.errorMessage = 'Provider reported failure via webhook';
          await manager.save(payment);
        }
        break;
      }
      case PaymentEventType.PAYMENT_REFUNDED: {
        if (payment.status === PaymentStatus.SUCCEEDED) {
          payment.status = PaymentStatus.REFUNDED;
          await manager.save(payment);
        }
        break;
      }
      default: {
        this.logger.warn(`Unknown webhook type: ${dto.type}`);
      }
    }
  }
}