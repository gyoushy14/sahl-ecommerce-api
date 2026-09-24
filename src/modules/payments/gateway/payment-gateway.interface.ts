/**
 * PaymentGateway — the abstraction our business logic depends on (DIP).
 *
 * High-level services (PaymentsService) depend on THIS interface, never on a
 * concrete provider. Adding Stripe/Braintree/Adyen tomorrow means writing one
 * new class implementing this contract — the order/payment business logic
 * does not change (OCP).
 *
 * Runtime note: TypeScript interfaces vanish at runtime, so NestJS supplies
 * the implementation through a custom injection token (see payment-gateway.token.ts)
 * and @Inject(PAYMENT_GATEWAY).
 */
import { PaymentScenario } from './mock-payment.gateway';

export interface CreatePaymentInput {
  /** Our internal payment id — the reference we keep for reconciliation. */
  reference: string;
  orderId: string;
  amountCents: number;
  currency: string;
  /** Client-supplied idempotency key — forwards to the provider too. */
  idempotencyKey: string;
  /** Demo/test-only scenario override (see mock gateway). */
  scenario?: PaymentScenario;
}

export interface PaymentGatewayResult {
  /** True only when the provider confirmed a successful authorization. */
  status: 'succeeded' | 'failed';
  providerPaymentId: string;
  providerRequestId: string;
  raw?: Record<string, unknown>;
}

export interface PaymentStatusResult {
  status: 'succeeded' | 'failed' | 'unknown';
  providerPaymentId?: string;
  raw?: Record<string, unknown>;
}

export interface RefundResult {
  status: 'refunded' | 'failed';
  providerRequestId: string;
}

export interface PaymentGateway {
  readonly name: string;
  createPayment(input: CreatePaymentInput): Promise<PaymentGatewayResult>;
  getPaymentStatus(reference: string): Promise<PaymentStatusResult>;
  refundPayment(reference: string): Promise<RefundResult>;
}