# Payments — idempotency, retries, reconciliation, webhooks

## The abstraction

`PaymentsService`/`OrdersService` depend on the **`PaymentGateway` interface**
(not a concrete client):

```ts
// src/modules/payments/interfaces/payment-gateway.interface.ts
interface PaymentGateway {
  createIntent(input: { reference, amountCents, currency, idempotencyKey }): Promise<GatewayResult>;
  getPayment(providerPaymentId: string): Promise<GatewayResult | null>;
  refund(providerPaymentId: string, reason?: string): Promise<GatewayResult>;
}
```

The runtime implementation is `MockPaymentGateway` — an in-memory provider
with deterministic behavior (useful for tests and demos), injected via the
`PAYMENT_GATEWAY` custom DI token. Swapping to Stripe/Adyen = provide a new
class implementing the same interface. **No service code changes.**

## Payment creation — `POST /api/payments`

```
Headers:  Authorization: Bearer <access>        (required)
          Idempotency-Key: <uuid-or-opaque>     (required)
Body:     { "orderId": "<uuid>" }
```

1. **Idempotency**: the key is stored in `payments.idempotency_key` behind a
   **partial unique index**
   (`uq_payments_idempotency_key WHERE idempotency_key IS NOT NULL`).
   - Duplicate key = same order? → return the **existing** payment (`200`-style
     idempotent response), never a second charge.
   - Duplicate key = different order → `409 Conflict` (the key is being
     illegally reused).
   - Concurrent requests serialize on the unique index inside a transaction —
     exactly one row wins, the other re-reads it.
2. **Provider call with bounded retries**: each attempt is recorded in
   `payment_attempts` (`started` → `succeeded|failed|timeout` + latency + error
   code/message). Retries use exponential backoff with **full jitter** and an
   attempt cap (`PAYMENT_MAX_ATTEMPTS`, default 3).
3. **Timeout ≠ failure**: if the provider call times out, the payment is set to
   **`UNKNOWN`** — we do NOT know whether money moved, and we never blindly
   re-charge. The correct next step is reconciliation (below) or waiting for
   the provider webhook.
4. On success the payment is `succeeded` and the order transitions to `paid`
   (same transaction as the payment status update where possible).

### Statuses

```
pending ──▶ processing ──▶ succeeded  ──▶ refunded
                │             │
                ▼             ▼
             failed         unknown
```

`UNKNOWN` is intentional: an in-flight/indeterminate outcome awaiting
reconciliation or a webhook.

## Reconciliation — `POST /api/payments/:id/reconcile`

Asks the provider what IT believes (`getPayment(providerPaymentId)`), then
converges local state:

| Provider says | Local was | Action |
| --- | --- | --- |
| `succeeded` | `pending`/`processing`/`unknown` | mark `succeeded` + order `paid` → `performed: true` |
| `failed` | `pending`/`processing`/`unknown` | mark `failed` → `performed: true` |
| matches | already correct | no-op → `performed: false` |

Response (inside `data`):

```json
{
  "id": "...",
  "status": "succeeded",
  "providerPaymentId": "pay_...",
  "reconciliation": {
    "before": "unknown",
    "after": "succeeded",
    "providerSays": "succeeded",
    "performed": true
  }
}
```

Idempotent and safe to run repeatedly (scheduled jobs, manual ops).

## Webhooks — `POST /api/webhooks/payments`

Provider → our server, delivery is **at-least-once**, so every step tolerates
duplicates:

1. **HMAC verification**: NestJS starts with `rawBody: true`; the signature is
   computed over the **exact bytes** received (`x-webhook-signature` header)
   with the configured `PAYMENT_WEBHOOK_SECRET`, compared **timing-safe**.
   Bad signature → `401` and the event is dropped.
2. **Dedupe**: `event_id` is UNIQUE (`uq_webhook_events_event_id`). A duplicate
   delivery is acknowledged (`200 { success: true, duplicate: true }`) without
   re-applying.
3. **One transaction** applies the event: verify amount + reference, load the
   payment, transition payment + order statuses together.
4. **At-least-once safe**: unknown payment ids and amount mismatches are
   **logged and acknowledged** (not 5xx'd) — a 5xx would make the provider
   retry forever; a genuinely unknown event is a provider-side bug, not ours.

### Payload

```json
{
  "eventId": "evt_123",
  "type": "payment.succeeded",
  "occurredAt": "2026-09-24T12:00:00.000Z",
  "data": {
    "paymentReference": "<our payment uuid>",
    "providerPaymentId": "pay_123",
    "amountCents": 1999,
    "currency": "USD"
  }
}
```

Types: `payment.succeeded` · `payment.failed` · `payment.refunded`.

## Simulating provider behavior (non-production)

The mock gateway honors an **`x-payment-scenario` request header** when
`NODE_ENV !== 'production'`:

| Scenario | Behavior |
| --- | --- |
| *(none)* | succeed immediately |
| `timeout` | never respond → payment becomes `UNKNOWN` (then reconcile/webhook resolves it) |
| `network-error` | transient `ECONNRESET` → retry visible in `attempts` |
| `declined` | deterministic `failed` |

Full demo script:

```bash
npm run webhook:simulate -- <paymentId> payment.succeeded
npm run webhook:simulate -- <paymentId> payment.refunded
```

## Attempts ledger (audit)

Every provider interaction writes a `payment_attempts` row — `attemptNumber`,
`status`, `latencyMs`, error code/message — returned with the payment. This is
what makes "we retried 3 times, the 2nd timed out" verifiable rather than
anecdotal.

## Failure-mode decisions (interview highlights)

- **Idempotency is enforced by the database, not the application thread** —
  two pods racing on the same key cannot double-charge.
- **`UNKNOWN` instead of a blind retry** — the classic payments bug is
  "retry the charge after a timeout" → double charge. Here a timeout is a
  *state* with a defined resolution path (reconcile/webhook/provider lookup).
- **Retries respect the same idempotency key** — retrying an *intention* is
  safe; retrying a blind charge is not.
- **No DB transaction spans a network call** — refunds/charges happen outside
  the transaction that commits the state change (see [architecture.md](architecture.md)).