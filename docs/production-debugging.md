# Production debugging & operations

## 1. Correlation IDs — follow one request through every log

`src/common/middleware/correlation-id.middleware.ts`:

- Reads `x-request-id` if the caller provides one, otherwise generates a UUID.
- Stores it in the Node `AsyncLocalStorage` request context.
- Echoes it back in the `x-request-id` response header.
- Every log line (access log, error filter, webhook warnings) carries
  `requestId`.

Concrete flow when something fails:

```
[Nest] WARN  [HttpExceptionFilter] [2bf06e04-...] GET /api/payments/.../reconcile → 404 Cannot GET ...
[Nest] LOG   [AccessLog] {"requestId":"2bf06e04-...","method":"GET","path":"...","statusCode":404, ...}
```

Take the `requestId` from the customer's error body, grep it in the logs, and
you have the exact lifecycle of that request (including the error-filter line
and the access log with latency).

## 2. The error envelope is stable — clients and bots depend on it

```json
{
  "success": false,
  "statusCode": 404,
  "message": "Cannot GET /api/payments/<id>/reconcile",
  "error": "NOT_FOUND",
  "details": null,
  "timestamp": "2026-09-24T12:45:30.000Z",
  "path": "/api/payments/<id>/reconcile",
  "requestId": "2bf06e04-..."
}
```

- `error` is a stable machine code (`BAD_REQUEST`, `FORBIDDEN`, `NOT_FOUND`,
  `UNAUTHORIZED`, `CONFLICT`, `UNPROCESSABLE_ENTITY`, `INTERNAL_SERVER_ERROR`).
- `details` carries validation errors (field-level) when the failure is a DTO
  rejection.
- Unexpected errors are logged with the stack trace **server-side** but the
  client sees a generic message + requestId — internals never leak.
- `src/common/filters/http-exception.filter.ts` is the single place that
  shapes errors; it also maps driver error codes (e.g. `23505` duplicate key
  → `409`) into the same envelope.

## 3. Health probes

`GET /health` (bare, no envelope) —

```json
{ "status": "ok", "checks": { "database": "up" }, "uptime": 42, "timestamp": "..." }
```

- Returns non-200 when the DB ping fails → load balancers and the Docker
  healthcheck use it (`docker compose` marks the container unhealthy and
  restarts it).
- Auth-free on purpose.

## 4. Environment validation fails fast

`src/config/env.validation.ts` — Joi schema validated at boot:

- `DATABASE_URL` **required** (+ must look like `postgres://…`).
- JWT secrets **≥ 16 chars** (guards against `change-me` values).
- `PAYMENT_WEBHOOK_SECRET ≥ 16`, `PAYMENT_PROVIDER_SECRET ≥ 8`.
- `PORT` must be a valid port number.

If any rule fails the process exits immediately with a readable message
instead of crashing later mid-request halfway through a payment.

Missing/renamed config keys are caught by `configService.getOrThrow(...)` —
the app refuses to boot on an unregistered key, which is exactly how a
misconfigured deploy surfaces in CI, not at 3 a.m.

## 5. Docker operations

```bash
docker compose up --build         # app + postgres:16 (auto migrate + seed)
docker compose up -d db           # database only (dev)
docker compose -f docker-compose.test.yml up -d   # isolated e2e DB on 5433
docker compose ps                 # health column shows container state
docker compose logs -f app        # follow API logs
docker compose exec db psql -U postgres -d sahl_ecommerce   # SQL console
```

### Compose services

| Service | Port | Notes |
| --- | --- | --- |
| `db` | 5432 | `postgres:16-alpine`, named volume, healthcheck `pg_isready` |
| `test-db` | 5433 | separate volume/database for `npm run test:e2e` — dev data untouched |
| `app` | 3000 | multi-stage `node:24-alpine` build; runs `migrate:prod`, `seed:prod`, then `start:prod`; healthcheck hits `/health` |

## 6. Diagnostic checklist (most common failures after a fresh checkout)

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `ECONNREFUSED` on 5432 at boot | dev DB not started | `docker compose up -d db` |
| `Configuration key "payment" does not exist` | `ConfigModule.forRoot` missing the `load:` function | ensure `load: [() => buildConfig(process.env)]` is present |
| `Cannot find module dist/main.js` | stale/misaligned build (this repo pins `rootDir: src`) | `npm run build` (outputs `dist/main.js`) |
| E2E fail on every suite | test DB missing/schema absent | `docker compose -f docker-compose.test.yml up -d` then `npm run migration:run:test` |
| `query failed ... null value in column "id"` | migration lacks `DEFAULT gen_random_uuid()` | don't re-edit applied migrations; drop schema and re-migrate |
| 404 on `/express/*` or `/docs` after refactor | mounted **after** `app.init()` (shadowed by Nest's 404 handler) | mount before `init()`/`listen()` — see [nestjs-architecture.md](nestjs-architecture.md) |
| Webhooks `401` | wrong `PAYMENT_WEBHOOK_SECRET` between provider and us | align `.env` with the provider's configured secret |
| Payment stuck `unknown` | timeout scenario; resolve via `POST /api/payments/:id/reconcile` or webhook | `npm run webhook:simulate -- <paymentId> payment.succeeded` |

## 7. Structured logging

- `LoggingInterceptor` writes one JSON access log per request:
  `{ event: 'request.incoming' }` at entry, `{ event: 'access.log' }` with
  `statusCode`, `latencyMs`, `userId`, `requestId` at exit.
- Domain warnings (webhook amount mismatch, reconcile drift, retry exhaustion)
  use the same `requestId` so they trace back to the originating request.
- No PII in logs: passwords/tokens are never logged.