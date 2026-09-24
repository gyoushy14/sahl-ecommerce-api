import { toDecimal } from '../../../common/utils/money';
import { Payment } from '../entities/payment.entity';

export interface PaymentResponse {
  id: string;
  orderId: string;
  amount: string;
  currency: string;
  status: string;
  provider: string;
  providerPaymentId: string | null;
  idempotencyKey: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  succeededAt: string | null;
  reconciledAt: string | null;
  attempts: Array<{
    attemptNumber: number;
    status: string;
    errorCode: string | null;
    errorMessage: string | null;
    latencyMs: number | null;
    createdAt: string;
  }>;
  createdAt: string;
}

export function toPaymentResponse(payment: Payment): PaymentResponse {
  return {
    id: payment.id,
    orderId: payment.orderId,
    amount: toDecimal(payment.amountCents),
    currency: payment.currency,
    status: payment.status,
    provider: payment.provider,
    providerPaymentId: payment.providerPaymentId,
    idempotencyKey: payment.idempotencyKey,
    errorCode: payment.errorCode,
    errorMessage: payment.errorMessage,
    succeededAt: payment.succeededAt?.toISOString() ?? null,
    reconciledAt: payment.reconciledAt?.toISOString() ?? null,
    attempts: (payment.attempts ?? [])
      .slice()
      .sort((a, b) => a.attemptNumber - b.attemptNumber)
      .map((attempt) => ({
        attemptNumber: attempt.attemptNumber,
        status: attempt.status,
        errorCode: attempt.errorCode,
        errorMessage: attempt.errorMessage,
        latencyMs: attempt.latencyMs,
        createdAt: attempt.createdAt.toISOString(),
      })),
    createdAt: payment.createdAt.toISOString(),
  };
}