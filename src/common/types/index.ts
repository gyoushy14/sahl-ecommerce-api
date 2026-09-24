/**
 * Domain-wide enums.
 *
 * These are the single source of truth for every stateful/role field in the
 * system. Keeping them in one place (instead of magic strings scattered across
 * the codebase) prevents typos and makes the state machines auditable.
 */

export enum Role {
  USER = 'user',
  MANAGER = 'manager',
  ADMIN = 'admin',
}

/** Lifecycle of an order. Transitions are enforced (see order-statemachine). */
export enum OrderStatus {
  PENDING = 'pending',
  CONFIRMED = 'confirmed',
  PAID = 'paid',
  PROCESSING = 'processing',
  SHIPPED = 'shipped',
  DELIVERED = 'delivered',
  CANCELLED = 'cancelled',
}

/**
 * Status of a Payment.
 *
 * `UNKNOWN` is an intentional state: when a provider request times out we do
 * NOT assume failure. The payment is marked UNKNOWN until reconciliation,
 * a webhook, or a provider status lookup determines the real outcome.
 */
export enum PaymentStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  SUCCEEDED = 'succeeded',
  FAILED = 'failed',
  REFUNDED = 'refunded',
  UNKNOWN = 'unknown',
}

/** Status of a single attempt against the payment provider. */
export enum PaymentAttemptStatus {
  STARTED = 'started',
  SUCCEEDED = 'succeeded',
  FAILED = 'failed',
  TIMEOUT = 'timeout',
}

export enum WebhookEventStatus {
  RECEIVED = 'received',
  PROCESSED = 'processed',
  FAILED = 'failed',
}

export enum PaymentEventType {
  PAYMENT_SUCCEEDED = 'payment.succeeded',
  PAYMENT_FAILED = 'payment.failed',
  PAYMENT_REFUNDED = 'payment.refunded',
}