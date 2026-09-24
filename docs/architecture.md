# Architecture

## System overview

```
┌───────────────────────────────────────────────────────────────────┐
│                        HTTP clients (SPA / mobile / CLI)          │
└───────────────┬───────────────────────────────────────────────────┘
                │ HTTPS
┌───────────────▼───────────────────────────────────────────────────┐
│  NestJS application (one process, one HTTP server)                │
│                                                                   │
│  NestJS layer:  controllers → guards → pipes → interceptors       │
│       │  @nestjs/platform-express adapter                         │
│  Express layer: the actual HTTP engine (rawBody, parsers,         │
│                 the /express router is mounted directly here)     │
│                                                                   │
│  Modules: auth · users · categories · products · cart · orders    │
│           payments · webhooks · admin · health                    │
│  Services depend on INTERFACES (custom DI tokens), never on       │
│  concrete clients (e.g. PaymentGateway).                          │
└───────────────┬───────────────────────────────────────────────────┘
                │ TypeORM
┌───────────────▼───────────────────────────────────────────────────┐
│  PostgreSQL 16  (migration-managed schema, `synchronize: false`)  │
└───────────────────────────────────────────────────────────────────┘
```

The whole API is one NestJS app. NestJS sits on top of Express via
`@nestjs/platform-express` — that is *not* hidden: the project deliberately
mounts a **raw Express router at `/express`** (see
[nestjs-architecture.md](nestjs-architecture.md)) to prove the layering and to
show where NestJS stops and Express begins.

## Module map

| Module (`src/modules/*`) | Responsibility |
| --- | --- |
| `auth` | register, login, refresh rotation, logout, revoke-all. Argons password hashing, JWT signing, server-side refresh sessions. |
| `users` | `/users/me` profile + address book (CRUD), current-user serialization. |
| `categories` | Public read of category slugs + names. |
| `products` | Public catalog (cursor/offset pagination, filters), product/inventory writes used by admin. |
| `cart` | Server-authoritative cart: prices computed from the DB, stock validated at add/update time. |
| `orders` | Transactional order placement (snapshots, stock locks, deadlock retry), order lifecycle, cancellation + refund trigger. |
| `payments` | Payment intent creation (idempotent), provider gateway call with retries, attempts ledger, reconciliation, status lookup. |
| `webhooks` | HMAC-verified provider webhooks, `event_id` dedupe, payment status transitions. |
| `admin` | RBAC-guarded staff endpoints: user listing/role changes, order listing, stats, product & category management. |
| `health` | Bare `GET /health` — process + DB liveness (used by Docker healthchecks). |

Cross-cutting helpers live in `src/common/`:

- `decorators/` — `@Public()`, `@Roles()`, `@CurrentUser()`, `@BareResponse()`.
- `guards/` — `JwtAuthGuard`, `RolesGuard` (registered globally, opt-out via `@Public()`).
- `interceptors/` — `ResponseTransformInterceptor` (the `{success,data}` envelope), `LoggingInterceptor` (access logs).
- `filters/` — `HttpExceptionFilter` (uniform error envelope with `requestId`).
- `middleware/` — `correlation-id.middleware` (request-scoped correlation ids).
- `pagination/` — keyset cursor encode/decode + offset meta builder.
- `retry/` — bounded retry with exponential backoff + full jitter + transient-error classification.
- `utils/` — money (`toCents`/`toDecimal`), `slugify`.

## Money

**Every monetary value is an integer number of cents** in the database and in
business logic. APIs exchange **decimal strings** (`"19.99"`), validated with
a regex and converted at the DTO boundary:

```
src/common/utils/money.ts
  toCents("19.99")   → 1999
  toDecimal(1999)    → "19.99"
```

No floats, no rounding drift, no `0.1 + 0.2` surprises. Serializers convert
back to decimal strings for consumers.

## Key flows

### Order placement (`POST /api/orders`)

1. Load the user's cart (server-side; prices snapshot **from the DB**, never
   from the client).
2. One DB transaction:
   - Lock inventory rows **`FOR UPDATE`** in **deterministic (sorted product id)
     order** — prevents deadlocks between concurrent checkouts.
   - Validate requested quantity against available stock.
   - Recompute unit prices, create the order + line items (price **snapshots**
     so later price changes never rewrite history), decrement stock.
   - Clear the cart.
3. `COMMIT`; any error → `ROLLBACK` (no partial stock changes).
4. `40P01`/`40001` (deadlock/serialization) collisions retry up to 3 times
   with a short backoff.
5. Refunds (order cancel on a paid order) are triggered **after** the DB
   transaction commits — the DB transaction never wraps a network call.

### Payment creation (`POST /api/payments`)

1. `Idempotency-Key` header is **required**.
2. The key is stored in `payments.idempotency_key` behind a **partial unique
   index** (`uq_payments_idempotency_key WHERE idempotency_key IS NOT NULL`).
   Concurrent duplicate requests serialize on the unique violation — one wins,
   the other gets the existing payment (idempotent semantics).
3. The gateway call happens with **bounded retries** (exponential backoff +
   jitter). A **timeout is NOT treated as failure** — the payment transitions
   to `UNKNOWN` so the operator can reconcile later. We never blind re-charge
   an outcome that may have succeeded.
4. Every attempt is recorded in `payment_attempts` (started/succeeded/failed/
   timeout + latency) for audit and retry analytics.

### Webhook delivery (`POST /api/webhooks/payments`)

1. The raw request body (`rawBody: true`) is HMAC-SHA256 verified with
   `x-webhook-signature` (timing-safe compare) using the configured webhook
   secret.
2. The event (`event_id`) is deduplicated with a unique index — the same event
   delivered twice (at-least-once providers) is applied exactly once.
3. One transaction applies the status transition (e.g. `succeeded` on the
   payment **and** `paid` on the order).
4. Unknown payment ids / duplicate events are **consumed without error**
   (respond `200`) for at-least-once delivery safety.

### Reconciliation (`POST /api/payments/:id/reconcile`)

Compares local state against the provider, then converges:

- provider says `succeeded` & local `pending/unknown` → mark succeeded + order `paid`
- provider says `failed` & local still open → mark failed
- local already matches → no-op (`performed: false`)

Returns `{ before, after, providerSays, performed }` so operators can audit
the effect of each reconciliation run.

## Why PostgreSQL (and the MySQL swap path)

The original brief mentioned *MySQL*; this project ships with PostgreSQL 16.
Rationale:

- TypeORM supports both; Postgres gives richer index features (partial
  indexes for idempotency keys, `citext`-style case handling), `FOR UPDATE
  SKIP LOCKED`-style concurrency, `gen_random_uuid()`, and better JSON support.
- The domain logic does not touch SQL dialects — it goes through TypeORM
  repositories/query builders.

**Swap path to MySQL** (for interview discussions):

1. `npm i mysql2`; switch the `type` in `src/database/typeorm.options.ts` and
   the driver in `data-source.ts`.
2. Re-type the handful of Postgres-specific columns: `timestamptz` → `datetime(6)`,
   `varchar` unchanged, uuid columns → `char(36)` (or keep app-generated UUIDs;
   drop `gen_random_uuid()` defaults in migrations).
3. Replace the partial unique index with a generated column or app-enforced
   idempotency (e.g. an application-level lock around the unique check).
4. Re-run `npm run migration:run` against a fresh MySQL database (migrations
   are dialect-aware through TypeORM's `queryRunner.query` — new SQL may be
   needed for index DDL).