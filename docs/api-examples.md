# API examples

Base URL: `http://localhost:3000/api` (Swagger UI at `http://localhost:3000/docs`).

Every authenticated request needs `Authorization: Bearer <accessToken>`. The
login response returns `{ success, data: { accessToken, refreshToken } }`.

Reusable shell helpers:

```bash
BASE=http://localhost:3000/api
TOKEN=...            # from login (data.accessToken)
AUTH="Authorization: Bearer $TOKEN"
```

---

## Auth

### Register

```bash
curl -s -X POST $BASE/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"buyer@example.com","password":"StrongPass123","firstName":"Ada","lastName":"Lovelace"}'
```

```json
{
  "success": true,
  "data": {
    "id": "d8ffc1a2-…", "email": "buyer@example.com", "role": "user",
    "accessToken": "eyJhbG…", "refreshToken": "eyJhbG…"
  }
}
```

### Login

```bash
curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"user@example.com","password":"User@12345"}'
```

### Refresh (rotates the refresh token; the old one is revoked)

```bash
curl -s -X POST $BASE/auth/refresh -H 'Content-Type: application/json' \
  -d '{"refreshToken":"<old refresh token>"}'
```

### Logout / revoke-all

```bash
curl -s -X POST $BASE/auth/logout -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"refreshToken":"<token to revoke>"}'
curl -s -X POST $BASE/auth/revoke-all -H "$AUTH"
```

---

## Users & addresses

```bash
curl -s $BASE/users/me -H "$AUTH"
curl -s -X PATCH $BASE/users/me -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"firstName":"Grace","lastName":"Hopper"}'

curl -s -X POST $BASE/users/me/addresses -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"label":"Home","street":"1 Main St","city":"Springfield","state":"IL","zip":"62701","country":"US"}'
curl -s $BASE/users/me/addresses -H "$AUTH"
curl -s -X PATCH $BASE/users/me/addresses/<addressId> -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"city":"Chicago"}'
curl -s -X DELETE $BASE/users/me/addresses/<addressId> -H "$AUTH"
```

---

## Catalog (public, no auth)

Default listing is **cursor pagination** (first page already has `nextCursor`):

```bash
curl -s "$BASE/products?limit=5"
curl -s "$BASE/products?limit=5&cursor=<nextCursor>"
```

```json
{
  "success": true,
  "data": {
    "items": [ { "id": "…", "name": "…", "price": "29.99", "inStock": true, "stockQuantity": 8 } ],
    "meta": { "limit": 5, "hasMore": true, "nextCursor": "eyJjcmVhdGVk…" }
  }
}
```

Offset mode (with totals) — `?page=1&limit=10` (combining `cursor` + `page` is a 400):

```bash
curl -s "$BASE/products?page=1&limit=10"
curl -s "$BASE/products?category=books&minPrice=10&maxPrice=50&inStock=true&search=programming"
curl -s "$BASE/products/<id>"
curl -s "$BASE/categories"
curl -s "$BASE/categories/<slug>"
```

---

## Cart

```bash
curl -s $BASE/cart -H "$AUTH"
curl -s -X POST $BASE/cart/items -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"productId":"<id>","quantity":2}'
curl -s -X PATCH $BASE/cart/items/<itemId> -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"quantity":3}'
curl -s -X DELETE $BASE/cart/items/<itemId> -H "$AUTH"
curl -s -X DELETE $BASE/cart -H "$AUTH"
```

Cart responses show server-computed prices (`unitPrice`, `lineTotal`) —
the client can send product ids/quantities but never prices.

---

## Orders

```bash
# place order from the current cart (optionally: {"addressId":"<uuid>"})
curl -s -X POST $BASE/orders -H "$AUTH" -H 'Content-Type: application/json' -d '{}'

curl -s $BASE/orders -H "$AUTH"                                   # my orders (newest first)
curl -s $BASE/orders/<id> -H "$AUTH"                              # single (staff can read any)
curl -s -X POST $BASE/orders/<id>/cancel -H "$AUTH"               # owner (pending) or staff
```

```json
{
  "success": true,
  "data": {
    "id": "3a66c1d9-…", "status": "pending",
    "subtotal": "38.97", "tax": "3.12", "shipping": "1.99", "total": "44.08",
    "currency": "USD",
    "items": [ { "id": "…", "productName": "…", "quantity": 3, "unitPrice": "12.99", "lineTotal": "38.97" } ],
    "paymentStatus": null, "placedAt": "2026-09-24T…", "createdAt": "2026-09-24T…"
  }
}
```

---

## Payments

Header `Idempotency-Key` is **required** — retry the same key to get the same
payment instead of a second charge.

```bash
curl -s -X POST $BASE/payments -H "$AUTH" -H 'Idempotency-Key: demo-9f31' \
  -H 'Content-Type: application/json' -d '{"orderId":"<order id>"}'

curl -s $BASE/payments/<id> -H "$AUTH"
curl -s -X POST $BASE/payments/<id>/reconcile -H "$AUTH" -H 'Content-Type: application/json' -d '{}'
```

Simulate provider failure behavior in non-production — header
`x-payment-scenario: timeout|network-error|declined`:

```bash
curl -s -X POST $BASE/payments -H "$AUTH" -H 'Idempotency-Key: demo-timeout' \
  -H 'x-payment-scenario: timeout' -H 'Content-Type: application/json' \
  -d '{"orderId":"<order id>"}'
# → status: "unknown", attempts show the timeout
```

Reconcile response (inside `data`):

```json
{
  "status": "succeeded",
  "reconciliation": { "before": "unknown", "after": "succeeded", "providerSays": "succeeded", "performed": true }
}
```

---

## Webhooks (simulated provider → us)

Run the simulator (computes the HMAC signature with the configured secret):

```bash
npm run webhook:simulate -- <paymentId> payment.succeeded
npm run webhook:simulate -- <paymentId> payment.refunded
```

Expected response: `{ "success": true }` (duplicate deliveries return
`{ "success": true, "duplicate": true }`). A delivery with a bad signature
returns 401.

---

## Admin (staff only)

```bash
# users
curl -s $BASE/admin/users -H "$AUTH"
curl -s $BASE/admin/users/<id> -H "$AUTH"
curl -s -X PATCH $BASE/admin/users/<id>/role -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"role":"manager"}'

# orders + stats
curl -s "$BASE/admin/orders?page=1&limit=20" -H "$AUTH"
curl -s $BASE/admin/stats -H "$AUTH"

# catalog management
curl -s -X POST $BASE/admin/categories -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"name":"Books","description":"Paper and code"}'

curl -s -X POST $BASE/admin/products -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"name":"Clean Code","price":"39.99","categoryId":"<category id>","stockQuantity":12}'

curl -s -X PATCH $BASE/admin/products/<id> -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"price":"44.00","stockQuantity":20}'
curl -s -X DELETE $BASE/admin/products/<id> -H "$AUTH"
curl -s -X PATCH $BASE/admin/categories/<id> -H "$AUTH" -H 'Content-Type: application/json' -d '{"name":"Engineering"}'
curl -s -X DELETE $BASE/admin/categories/<id> -H "$AUTH"
```

`PATCH /admin/products` accepts `price` (decimal string) and `stockQuantity`
only — server-side fields such as `priceCents` are rejected (400).

---

## Infra

```bash
curl -s http://localhost:3000/health                       # bare JSON, no envelope
curl -s http://localhost:3000/express/health               # raw Express router
curl -s -X POST http://localhost:3000/express/echo -H 'Content-Type: application/json' \
  -d '{"hello":"world"}'                                   # req.body via plain Express
curl -s http://localhost:3000/docs                         # Swagger UI
```

## Error envelope (any 4xx/5xx)

```json
{
  "success": false, "statusCode": 400,
  "message": "Insufficient stock for \"Widget\" (requested 5, available 2)",
  "error": "BAD_REQUEST", "details": null,
  "timestamp": "2026-09-24T12:00:00.000Z", "path": "/api/orders",
  "requestId": "0f8c0f2a-…"
}
```