# Performance notes

Performance here means: **the hot paths are bounded queries, and the failure
paths are bounded retries.** This page documents each decision so it can be
defended in an interview.

## 1. No N+1 queries

The two most queried aggregates load their children in a **constant number of
SQL statements**, regardless of page size:

- **Product listing** — `TypeOrmProductsRepository.baseQuery()` builds one
  statement:
  ```
  SELECT p.*, category.*, inv.quantity AS stock_quantity
  FROM products p
  LEFT JOIN categories category ON ...
  LEFT JOIN inventory inv ON inv.product_id = p.id
  WHERE <filters>
  ORDER BY ...
  LIMIT ...
  ```
  Stock quantity comes from the same query (`getRawAndEntities`) — no
  per-product inventory query.

- **Order detail** (`OrdersService.getForUser`) — one query for the order,
  then a single `WHERE order_id = $1` for the line items; the product relation
  is a LEFT JOIN inside that query. Never one query per line.

Rule enforced by code review: **a repository method that returns a collection
must not execute per-row queries.** The `ProductsRepository`/`UsersRepository`
boundaries make this easy to review.

## 2. Pagination: cursor (keyset) is the default, offset is opt-in

`GET /api/products` defaults to **cursor pagination** — the first page
(no cursor) already returns `meta.nextCursor`:

```
?cursor=<opaque>      → next page
meta: { limit, hasMore, nextCursor }
```

- **Why:** offset pagination (`OFFSET :n`) re-scans and discards rows every
  page, and **duplicates/skips rows when new records are inserted between
  page requests**. Keyset uses a `WHERE (created_at, id) < (cursor)` predicate
  that is stable under concurrent inserts and runs on a composite index
  (`idx_products_created_at_id`), so the database never scans-and-discards.
- **Trade-off:** no `total` count (counting is expensive on big tables).
  Clients that genuinely need totals (admin screens) opt into offset mode with
  `?page=N&limit=M` (`meta: {page, limit, total, totalPages}`).
- **Conflict guard:** `?cursor=` + `?page=` together → `400`.
- **Bound safety:** `limit` is capped at `MAX_LIMIT` by DTO validation.
- **Precision caveat:** the cursor stores `created_at` at millisecond
  precision (JS `Date.toISOString()`); with fixtures spaced in time this is
  exact, and under heavy writes within a single millisecond the `id`
  tie-break keeps ordering correct. Row-wise `(created_at, id)` comparison is
  the documented pattern for migration to microsecond-precision cursors if
  ever needed.

## 3. Deterministic lock ordering + bounded deadlock retry

Concurrent checkouts lock inventory rows with `FOR UPDATE`. To avoid
deadlocks, rows are locked in **sorted product-id order**, so two transactions
can never acquire the same two rows in opposite sequences. Unavoidable
serialization failures (`40001`) or lock deadlocks (`40P01`) are retried up to
3 times with a short backoff — never looped endlessly.

`src/common/retry/retry.ts`:

- **Bounded attempts** (configurable via `PAYMENT_MAX_ATTEMPTS`, default 3).
- **Exponential backoff + full jitter** (`base * 2^attempt * rand(0..1)`) so
  retrying clients don't synchronize into a thundering herd.
- **Transient-error classification by code/status**, not by message text:
  `ECONNRESET`, `ETIMEDOUT`, `ECONNREFUSED`, `EAI_AGAIN`, `EPIPE`,
  serialization `40001`, deadlock `40P01`, HTTP `429`/`5xx` are retried;
  duplicate-key `23505`, validation `4xx` are not.

## 4. Provider-call discipline

- Payment gateway calls are retried with the backoff above, but a **timeout
  never fabricates a failure** — the payment is marked `UNKNOWN` and
  reconciliation decides. Retrying a *charge* on an unknown outcome risks
  double-charging; retrying an idempotent intention is safe because the
  provider key is the same.
- Database transactions never wrap provider calls (a DB connection must not be
  held open across a network round-trip).

## 5. Rate limiting

Global `ThrottlerGuard` (default `THROTTLE_LIMIT=100` requests per
`THROTTLE_TTL_MS=60000` per IP) — e2e tests lift the limit so they don't
self-throttle.

## 6. Indexes that keep filters fast

Filter columns (`category_id`, `status`, `user_id`) each have an index or are
the leading column of one; search uses `ILIKE '%term%'` which is
intentionally a sequential scan for a demo catalog — the docs note that at
scale you'd move to full-text (`tsvector`/`pg_trgm`) — see
[database.md](database.md) for the full index table.

## 7. Serialization cost

Responses are serialized once in dedicated **serializer functions**
(`toOrderResponse`, `toProductResponse`, …) — entities never leak into HTTP
payloads, so a schema change doesn't ripple into the API contract, and
serializers skip fields bots don't need (no lazy `select *` at the edge).