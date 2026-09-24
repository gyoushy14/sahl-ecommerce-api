# Authentication & authorization

## Model at a glance

- **Access token** — short-lived JWT (`JWT_ACCESS_EXPIRES_IN`, default `15m`),
  payload `{ sub, role, type: 'access' }`. Guards read `sub` + `role` from it.
- **Refresh token** — long-lived JWT (`7d`), payload `{ sub, jti, type:
  'refresh' }`, used only at `POST /api/auth/refresh`. Each refresh token is a
  **server-side session** row in `refresh_tokens`.
- **Password hashing** — **argon2** (`argon2id`), the current password-hashing
  recommendation (memory-hard, resistant to GPU cracking). Hashes are stored in
  `users.password_hash`; argon2 params come from the library defaults.

```
register   → hash(plain) → users row            → issue access + refresh
login      → verify argon2(password_hash)        → issue access + refresh
refresh    → verify refresh JWT → lookup session → rotate (revoke old, issue new)
logout     → revoke the presented refresh session
revoke-all → revoke every session for the user
```

All five auth endpoints are `@Public()`.

## Refresh rotation + server-side sessions

At login, a `refresh_tokens` row is created:

```
id            uuid
user_id       uuid FK
token_hash    sha256(raw refresh JWT)     ← the raw token is NEVER stored
expires_at    timestamptz
revoked_at    timestamptz NULL
replaced_by_token_hash  varchar NULL    ← rotation chain
created_at    timestamptz
```

`POST /api/auth/refresh`:

1. Verifies the refresh JWT signature/expiry.
2. Computes `sha256(token)` and looks up the matching **session row**.
3. **Rotation**: revokes the current row (`revoked_at = now()`), records the
   replacement hash, and issues a new access + refresh pair. If a token is
   replayed after rotation (stolen-token scenario), its session row is already
   revoked → `401` and the user re-authenticates.
4. Only the access token is re-issued if the refresh row is missing/revoked →
   `401` with a clear message.

## 401 vs 403 — never conflated

| Status | Meaning | Trigger |
| --- | --- | --- |
| `401 Unauthorized` | **Who are you?** — not authenticated | Missing/invalid/expired access token; bad refresh token; revoked session. |
| `403 Forbidden` | **You aren't allowed.** — authenticated but not permitted | Role below the `@Roles(...)` requirement; accessing another user's order/address; user `is_active = false`. |

`JwtAuthGuard` (global) throws `UnauthorizedException` when the token is
absent or invalid; `RolesGuard` and the domain services throw
`ForbiddenException`. The error envelope carries `error: "UNAUTHORIZED"` vs
`"FORBIDDEN"`.

## RBAC

Roles: `user` (default) → `manager` → `admin`.

```ts
@Roles(Role.ADMIN)                                  // only admin
@Roles(Role.ADMIN, Role.MANAGER)                    // staff endpoints
```

- `@Roles(...)` writes metadata; the global **`RolesGuard`** reflects over the
  handler/class metadata and compares the **JWT `role`** claim.
- Every route is authenticated by default (`APP_GUARD`); `@Public()` opts out.
- `PATCH /api/users/:id/role` is admin-only and is the only way to change a
  role; the actor and target cannot revoke the last admin.
- Guard order: `JwtAuthGuard` first (identity), then `RolesGuard` (permission)
  — a 401 never masquerades as a 403.

## Secure-by-default checklist

- `helmet()` sets CSP, X-Frame-Options, HSTS, nosniff headers.
- **CORS** restricted to `CORS_ORIGIN` (comma-separated allowlist),
  `credentials: true`.
- **Throttling** global (`THROTTLE_LIMIT` per `THROTTLE_TTL_MS`).
- **Body size limit** (`1mb`) rejects oversized payloads before they reach
  controllers.
- **Error filter** never leaks stack traces or driver internals; unexpected
  errors become generic `INTERNAL_SERVER_ERROR` with a `requestId` for log
  correlation.
- **DTOs**: `whitelist: true` + `forbidNonWhitelisted: true` — requests with
  unknown fields (`priceCents`, `role`, …) are rejected outright (covered by
  e2e tests).
- Secrets must pass Joi validation (`JWT_ACCESS_SECRET` ≥ 16 chars etc.) or
  the app refuses to boot — see `src/config/env.validation.ts`.

## For interview questions

- **Why argon2 over bcrypt?** Argons is the OWASP-recommended PHC winner:
  memory-hard by default (bcrypt is CPU-bound and vulnerable to GPU arrays),
  with tunable `m/t/p` parameters.
- **Why sessions on top of JWT refresh?** Refresh tokens are bearer secrets.
  Storing them (hashed) server-side enables **revocation** (logout, device
  kill), **rotation**, and audit — the stateless-JWT-vs-revocation trade-off
  is resolved by using stateless *access* tokens (cheap to verify) and
  stateful *refresh* sessions (revocable).
- **Why SHA-256 the stored refresh token?** Database leaks shouldn't expose
  usable credentials; the client holds the only copy of the raw token.