# SAHL Ecommerce Backend

An **interview-ready** ecommerce backend built with **Node.js / TypeScript / NestJS (Express adapter) / TypeORM / PostgreSQL**, packaged for Docker, tested end-to-end, and documented. Everything in this repo actually runs: install, build, lint, unit tests, e2e tests, migrations, seed, and server startup are all exercised and green.

```
D:\SAHL
├── src/
│   ├── main.ts                 # bootstrap: helmet, CORS, pipes, Swagger, raw /express mount
│   ├── app.module.ts           # root module: guards/interceptors/filters registered globally
│   ├── common/                 # decorators, guards, interceptors, filters, pagination, money, retry
│   ├── config/                 # fail-fast env validation (Joi) + typed AppConfig
│   ├── database/               # data-source, migration, seeder, prod runner scripts
│   ├── express/                # raw Express router mounted alongside NestJS
│   └── modules/                # auth, users, categories, products, cart, orders, payments, webhooks, admin, health
├── test/                       # unit (50) + e2e (49) suites, isolated test DB, helpers
├── scripts/simulate-webhook.ts # HMAC-signed webhook simulator for local demos
├── Dockerfile                  # multi-stage node:24-alpine build
├── docker-compose.yml          # app + postgres:16
├── docker-compose.test.yml     # dedicated test database (port 5433)
└── docs/                       # architecture & ops deep-dives (see below)
```

## Highlights

| Area | Implementation |
| --- | --- |
| Auth | JWT **access** (`{sub, role, type}`) + **refresh** rotation with SHA-256-hashed server-side sessions, **argon2** password hashing, **RBAC** via `@Roles()` + `RolesGuard` (roles: `user`, `manager`, `admin`) |
| Payments | Gateway **abstraction** (`PAYMENT_GATEWAY` token + `MockPaymentGateway`), **idempotency** via unique key — timeouts resolve to `UNKNOWN`, never blind re-charges, `POST /payments/:id/reconcile` |
| Webhooks | **HMAC-SHA256** verification over the raw body, `event_id` dedupe, at-least-once safe consumption |
| Orders | Server-authoritative pricing, **price snapshots**, state machine, **transactional** placement with deterministic lock order + deadlock retry, refunds only after commit |
| Catalog | **Cursor (keyset) pagination by default** (stable under concurrent inserts), offset opt-in via `?page=`, filters (category / price / inStock / search) — one SQL statement, no N+1 |
| API hardening | 401 vs 403, correlation IDs, uniform error envelope, Helmet, CORS, throttling, body-size limits, DTO validation, secure error responses |
| Platform | NestJS (**middleware, guards, pipes, interceptors, filters all demonstrated**), raw Express router at `/express`, Swagger at `/docs`, structured logging |

## Quickstart

Prerequisites: Node ≥ 20 (developed on 24), Docker.

```bash
# 1. install dependencies
npm install

# 2. config
cp .env.example .env          # defaults point at localhost:5432 (sahl_ecommerce)

# 3. database (PostgreSQL 16 in Docker)
docker compose up -d db

# 4. schema + demo data
npm run migration:run         # applies migrations (synchronize is OFF — schema is migration-managed)
npm run seed                  # idempotent; admin/manager/user demo accounts

# 5. run
npm run start:dev             # or: npm run build && npm run start:prod
```

The API is served at **http://localhost:3000/api** (health probe on `/`, interactive Swagger on **`/docs`**).

### Verify it works

```bash
npm run typecheck && npm run lint   # static analysis
npm run test:unit                    # 50 unit tests (Jest)
npm run test:e2e                     # 49 e2e tests (Supertest, isolated DB)
```

E2E tests need the isolated test database first:

```bash
docker compose -f docker-compose.test.yml up -d   # postgres on 5433
npm run migration:run:test
```

### Docker (full stack)

```bash
docker compose up --build    # builds the image, runs migrate/seed, starts the API
```

## Demo accounts (seed)

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@example.com` | `Admin@12345` |
| Manager | `manager@example.com` | `Manager@12345` |
| User | `user@example.com` | `User@12345` |

> Development-only credentials — see `src/database/seed.ts`.

## 5-minute payment demo

```bash
# register/login → capture the access token
TOKEN=$(curl -s -X POST localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"user@example.com","password":"User@12345"}' | ...)   # data.accessToken

# add to cart, place the order
curl -X POST localhost:3000/api/cart/items -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"productId":"<id>","quantity":2}'
ORDER=$(curl -s -X POST localhost:3000/api/orders -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{}')                        # data.id

# pay — the Idempotency-Key is REQUIRED
PAYMENT=$(curl -s -X POST localhost:3000/api/payments -H "Authorization: Bearer $TOKEN" \
  -H 'Idempotency-Key: demo-1' -H 'Content-Type: application/json' \
  -d "{\"orderId\":\"$ORDER\"}")                                      # data.id

# reconcile local state against the provider
curl -s -X POST localhost:3000/api/payments/$PAYMENT/reconcile \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{}'

# simulate a provider webhook (HMAC-signed) for the same payment
npm run webhook:simulate -- $PAYMENT payment.succeeded
```

Test failure/retry behavior without changing code — the gateway honors a
`x-payment-scenario: timeout|declined|network-error` request header in
non-production environments (see `docs/payments.md`).

## API surface

All routes live under `/api` (global prefix, `/health` excluded). Full
request/response examples: **[docs/api-examples.md](docs/api-examples.md)**.

```
POST   /api/auth/register | login | refresh | logout | revoke-all
GET    /api/users/me                     PATCH /api/users/me
GET    /api/users/me/addresses           POST/PATCH/DELETE /api/users/me/addresses[/:id]
GET    /api/products                     GET /api/products/:id        (public)
GET    /api/categories                   GET /api/categories/:slug    (public)
GET    /api/cart                         POST /api/cart/items
PATCH  /api/cart/items/:itemId           DELETE /api/cart/items/:itemId   DELETE /api/cart
POST   /api/orders                       GET /api/orders   GET /api/orders/:id   POST /api/orders/:id/cancel
POST   /api/payments                     GET /api/payments/:id   POST /api/payments/:id/reconcile
POST   /api/webhooks/payments            (HMAC-signed provider webhooks)
GET    /api/admin/users[/:id]            PATCH /api/admin/users/:id/role
GET    /api/admin/orders                 GET /api/admin/stats
POST/PATCH/DELETE /api/admin/products[/:id]   POST/PATCH/DELETE /api/admin/categories[/:id]
GET    /health                           (bare, not wrapped)
GET    /express/*                        (raw Express router: health, demo, echo)
GET    /docs                             (Swagger UI)
```

## Response envelope

Success responses are wrapped: `{ "success": true, "data": … }` (bare
endpoints — health, webhooks, raw `/express` routes — are not wrapped).
Errors always use one shape so clients parse them uniformly:

```json
{
  "success": false,
  "statusCode": 400,
  "message": "Insufficient stock for \"Widget\" (requested 5, available 2)",
  "error": "BAD_REQUEST",
  "details": null,
  "timestamp": "2026-09-24T12:00:00.000Z",
  "path": "/api/orders",
  "requestId": "0f8c0f2a-…"
}
```

`requestId` is the correlation id propagated through logs for that request.

## Documentation

| Doc | What it covers |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | System overview, module map, key flows, money handling, why PostgreSQL (and the MySQL swap path) |
| [docs/nestjs-architecture.md](docs/nestjs-architecture.md) | How NestJS primitives are used: guards, pipes, interceptors, filters, middleware, DI tokens, raw Express mount, Swagger |
| [docs/database.md](docs/database.md) | Schema, migrations, indexes and their reasoning, constraints, transactions |
| [docs/performance.md](docs/performance.md) | N+1 avoidance, cursor vs offset pagination, index strategies, retry/backoff/jitter, throttling |
| [docs/authentication.md](docs/authentication.md) | JWT + refresh rotation, sessions, argon2, RBAC, 401 vs 403 semantics |
| [docs/payments.md](docs/payments.md) | Gateway abstraction, idempotency, attempts/retries, reconcile, HMAC webhooks, event dedupe, state machine |
| [docs/production-debugging.md](docs/production-debugging.md) | Correlation IDs, logs, health, env fail-fast, Docker ops, common pitfalls |
| [docs/api-examples.md](docs/api-examples.md) | Copy-paste request/response examples for every resource |

## Key engineering decisions

- **Money = integer cents** internally; APIs accept decimal strings (`"19.99"`) via DTOs; helpers in `src/common/utils/money.ts`. No float rounding surprises.
- **`synchronize: false`** — the schema is 100% migration-managed (`src/database/migrations/`). TypeORM never mutates the schema at runtime.
- **Gateway over a concrete HTTP client** — `PAYMENT_GATEWAY` custom DI token; controllers/services depend on the interface, so a real Stripe-like client can replace `MockPaymentGateway` without touching business logic.
- **Idempotency with safety** — a unique partial index on `payments.idempotency_key` makes concurrent duplicate requests serialize correctly; a provider **timeout resolves to `UNKNOWN`** (`POST /payments/:id/reconcile` later decides) — we never blindly re-charge a request whose outcome is unknown.
- **Order placement is transactional** — inventory rows are locked `FOR UPDATE` in deterministic (sorted) order to prevent deadlocks; `40P01`/`40001` collisions retry up to 3 times with backoff; refunds happen **after** the commit, never inside the DB transaction.
- **Cursor pagination is the default listing mode** — keyset predicates are stable when new rows are inserted between page requests; totals are available on demand with `?page=N`.
- **Database is PostgreSQL**, while the original brief mentioned MySQL — everything is repository/entity-based; the swap is documented in `docs/database.md` (change the driver, adjust a handful of types, keep the same migrations approach).

## License

MIT — demo/portfolio project; nothing here is production-proven payment infrastructure.