/**
 * Domain errors thrown by payment gateway implementations.
 *
 * Each carries `retryable` so the retry policy can distinguish:
 *   - timeout / transient  → safe to retry ONLY under idempotency protection
 *   - permanent            → retrying is pointless (rejected card, bad amount)
 */
export class PaymentGatewayError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'PaymentGatewayError';
  }
}

export class PaymentTimeoutError extends PaymentGatewayError {
  constructor(message = 'Payment provider did not respond in time') {
    super(message, 'TIMEOUT', true);
    this.name = 'PaymentTimeoutError';
  }
}

export class RetryablePaymentError extends PaymentGatewayError {
  constructor(message: string, code = 'TRANSIENT') {
    super(message, code, true);
    this.name = 'RetryablePaymentError';
  }
}

export class PermanentPaymentError extends PaymentGatewayError {
  constructor(message: string, code = 'PERMANENT') {
    super(message, code, false);
    this.name = 'PermanentPaymentError';
  }
}

export function isRetryableGatewayError(err: unknown): boolean {
  if (err instanceof PaymentGatewayError) return err.retryable;
  return false;
}