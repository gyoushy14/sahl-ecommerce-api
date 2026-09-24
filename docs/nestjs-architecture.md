# NestJS architecture — where every framework piece lives

This project deliberately demonstrates **every common NestJS building block**
and explains *why* it is placed where it is. This is the file to open when an
interviewer asks "walk me through how you structured a NestJS app."

## Request pipeline (in order)

```
HTTP request
  → correlation-id.middleware                 (src/common/middleware/correlation-id.middleware.ts)
  → helmet / CORS / body parsers              (src/main.ts)
  → ThrottlerGuard                            (global, APP_GUARD)
  → JwtAuthGuard + RolesGuard                 (global, APP_GUARD — @Public() opts out)
  → ValidationPipe                            (global — DTO-bound, whitelist + forbidNonWhitelisted)
  → Controller → Service → Repository/Entity   (module layer)
  → ResponseTransformInterceptor              (global, APP_INTERCEPTOR — {success,data} envelope)
  → LoggingInterceptor                        (global — access logs with requestId + userId)
  → HttpExceptionFilter                       (global, APP_FILTER — uniform error envelope)
```

## Global vs per-route

| Concern | Where | Why |
| --- | --- | --- |
| Auth on every route | `JwtAuthGuard` via `APP_GUARD` (`src/app.module.ts`) | **Secure by default** — a new endpoint is protected unless it explicitly declares `@Public()`. |
| RBAC | `RolesGuard` via `APP_GUARD`, activated by `@Roles(Role.ADMIN)` / `@Roles(Role.ADMIN, Role.MANAGER)` | Roles are read from the JWT (`sub`, `role`), and re-checked against the DB for role changes to take effect; see [authentication.md](authentication.md). |
| DTO validation | global `ValidationPipe` with `transform: true`, `whitelist: true`, `forbidNonWhitelisted: true` | Clients cannot smuggle unknown fields (`priceCents` server-side fields are rejected — covered by tests). |
| 401 vs 403 | `JwtAuthGuard` throws `UnauthorizedException` (missing/invalid token); `RolesGuard`/services throw `ForbiddenException` | 401 = "who are you", 403 = "you aren't allowed"; the two are never conflated. |

Decorators that opt out / annotate:

- `@Public()` — `src/common/decorators/public.decorator.ts` (health, catalog reads, auth flows, webhooks).
- `@Roles(...)` — `src/common/decorators/roles.decorator.ts`.
- `@CurrentUser()` — injects the validated `AuthenticatedUser` (`{sub, role}`) into a handler param.
- `@BareResponse()` — skips the `{success,data}` envelope for raw payloads (webhooks), set on the HTTP method metadata read by `ResponseTransformInterceptor`.

## Custom DI tokens (Clean Architecture boundary)

Business logic depends on **interfaces**, injected via `Symbol` tokens, so the
concrete implementation can be swapped without touching services:

| Token | Interface | Implementation |
| --- | --- | --- |
| `PAYMENT_GATEWAY` (`src/modules/payments/interfaces/payment-gateway.interface.ts`) | `PaymentGateway { createIntent, getPayment, refund }` | `MockPaymentGateway` (in-memory, singleton, `reset()` for tests) |
| `USERS_REPOSITORY` | `UsersRepository { findById, create, ... }` | `TypeOrmUsersRepository` (`users.module.ts`) |
| `PRODUCTS_REPOSITORY` | `ProductsRepository { findPage, findPageCursor, ... }` | `TypeOrmProductsRepository` |

Registering a real provider later = provide a new implementation for the same
token (e.g. `StripeGateway implements PaymentGateway`) — zero changes to
`OrdersService`/`PaymentsService`.

## Middleware, guards, pipes, interceptors, filters — one each, demonstrated

| NestJS piece | File | What it does |
| --- | --- | --- |
| **Middleware** | `src/common/middleware/correlation-id.middleware.ts` | Reads/pulls `x-request-id`, stores it in `request-context`, echoes it back; every log line carries it. |
| **Guard** | `src/common/guards/jwt-auth.guard.ts` + `roles.guard.ts` | Auth + RBAC (above). |
| **Pipe** | global `ValidationPipe` in `main.ts` | class-validator/class-transformer DTO enforcement. All DTOs live beside their controllers: `src/modules/<module>/dto/*.dto.ts`. |
| **Interceptor** | `src/common/interceptors/response-transform.interceptor.ts` | Wraps `data` into `{success:true,data}`; unwraps `@BareResponse()`. |
| **Filter** | `src/common/filters/http-exception.filter.ts` | Uniform error envelope + `requestId` propagation, hides internals, maps known error `code`s. |

## The raw Express router (and a real framework gotcha we hit)

`src/express/raw-express.router.ts` is a plain `express.Router()` mounted
directly on the underlying Express instance that NestJS is running on:

```ts
const expressInstance = app.getHttpAdapter().getInstance();
expressInstance.use('/express', rawExpressRouter);
```

Routes: `GET /express/health`, `GET /express/demo`, `POST /express/echo`
(parses `req.body` via the JSON parser NestJS configured).

**Ordering gotcha (worth knowing for interviews):** NestJS registers its own
global 404 handler during `app.init()`. If middleware/routers are mounted with
`app.use(...)`/`expressInstance.use(...)` **after** `init()`, requests never
reach them — they hit the 404 handler first. In `main.ts` (and in the test
harness `test/helpers.ts`) the `/express` mount therefore happens **before**
`app.listen()`/`app.init()` — same relative position as any other middleware
(helmet, CORS, body parsers), which is exactly how plain Express behaves.
`main.ts` also calls `app.useBodyParser('json', ...)` explicitly **before** the
mount so `/express/echo` sees a parsed body (Nest registers its own parsers
during init, which would otherwise land after the mount).

## Swagger

`main.ts` builds the OpenAPI document with `DocumentBuilder` and serves it at
`/docs` (Swagger UI) + `/docs-json` (raw spec). Controllers carry
`@ApiTags`, `@ApiOperation`, and DTO models render the request/response
schemas. The same setup is applied in the e2e harness so `/docs` is covered by
a smoke test.

## Global prefix and route table

`app.setGlobalPrefix('api', { exclude: ['health'] })` — everything lives under
`/api`, `GET /health` stays at the root for load balancers. `getOrThrow` is
used for required config (fail fast), and `ConfigModule.forRoot` registers a
typed loader (`buildConfig`) so `configService.get('payment.timeoutMs')`
resolves — config keys are typed, not stringly-matched at runtime.