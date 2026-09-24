import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial schema.
 *
 * Indexes are deliberate — see docs/database.md for the reasoning behind each:
 *  - users.email / categories.slug / products.slug / webhook_events.event_id
 *    → unique, created by the UNIQUE constraints themselves.
 *  - products.category_id / orders.user_id / orders.status / payments.order_id
 *    → FK lookup + status filter columns (high selectivity, written rarely).
 *  - products(created_at, id) → keyset (cursor) pagination.
 *  - payments.idempotency_key → PARTIAL unique index (idempotency, see docs/payments.md).
 *  - payments.provider_payment_id → reconciliation lookups keyed by provider id.
 */
export class InitialSchema1740000000000 implements MigrationInterface {
  name = 'InitialSchema1740000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ── users ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "users" (
        "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "email"         varchar(320) NOT NULL,
        "password_hash" varchar(255) NOT NULL,
        "first_name"    varchar(100) NOT NULL,
        "last_name"     varchar(100) NOT NULL,
        "role"          varchar(20) NOT NULL DEFAULT 'user',
        "is_active"     boolean NOT NULL DEFAULT true,
        "created_at"    timestamptz NOT NULL DEFAULT now(),
        "updated_at"    timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_users_email" UNIQUE ("email"),
        CONSTRAINT "ck_users_role" CHECK ("role" IN ('user','admin','manager'))
      )
    `);

    // ── refresh_tokens ───────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "refresh_tokens" (
        "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id"               uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "token_hash"            varchar(64) NOT NULL,
        "expires_at"            timestamptz NOT NULL,
        "revoked_at"            timestamptz NULL,
        "replaced_by_token_id"  uuid NULL,
        "user_agent"            varchar(300) NULL,
        "ip"                    varchar(45) NULL,
        "created_at"            timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_refresh_tokens_token_hash" UNIQUE ("token_hash")
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_refresh_tokens_user_id" ON "refresh_tokens" ("user_id")`);

    // ── categories ────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "categories" (
        "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name"        varchar(120) NOT NULL,
        "slug"        varchar(140) NOT NULL,
        "description" text NULL,
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "updated_at"  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_categories_slug" UNIQUE ("slug")
      )
    `);

    // ── products ──────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "products" (
        "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name"        varchar(200) NOT NULL,
        "slug"        varchar(220) NOT NULL,
        "description" text NULL,
        "price_cents" integer NOT NULL,
        "currency"    varchar(3) NOT NULL DEFAULT 'USD',
        "category_id" uuid NULL REFERENCES "categories"("id") ON DELETE SET NULL,
        "is_active"   boolean NOT NULL DEFAULT true,
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "updated_at"  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_products_slug" UNIQUE ("slug"),
        CONSTRAINT "ck_products_price" CHECK ("price_cents" >= 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_products_category_id" ON "products" ("category_id")`);
    // Keyset pagination: ORDER BY created_at DESC, id DESC
    await queryRunner.query(
      `CREATE INDEX "idx_products_created_at_id" ON "products" ("created_at" DESC, "id" DESC)`,
    );

    // ── inventory ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "inventory" (
        "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "product_id"        uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
        "quantity"          integer NOT NULL DEFAULT 0,
        "reserved_quantity" integer NOT NULL DEFAULT 0,
        "updated_at"        timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_inventory_product_id" UNIQUE ("product_id"),
        CONSTRAINT "ck_inventory_quantity" CHECK ("quantity" >= 0),
        CONSTRAINT "ck_inventory_reserved" CHECK ("reserved_quantity" >= 0)
      )
    `);

    // ── carts ─────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "carts" (
        "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id"    uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_carts_user_id" UNIQUE ("user_id")
      )
    `);

    // ── cart_items ────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "cart_items" (
        "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "cart_id"          uuid NOT NULL REFERENCES "carts"("id") ON DELETE CASCADE,
        "product_id"       uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
        "quantity"         integer NOT NULL,
        "unit_price_cents" integer NOT NULL,
        "created_at"       timestamptz NOT NULL DEFAULT now(),
        "updated_at"       timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_cart_items_cart_product" UNIQUE ("cart_id", "product_id"),
        CONSTRAINT "ck_cart_items_quantity" CHECK ("quantity" > 0),
        CONSTRAINT "ck_cart_items_price" CHECK ("unit_price_cents" >= 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_cart_items_cart_id" ON "cart_items" ("cart_id")`);
    await queryRunner.query(`CREATE INDEX "idx_cart_items_product_id" ON "cart_items" ("product_id")`);

    // ── addresses ─────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "addresses" (
        "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id"     uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "label"       varchar(50) NULL,
        "street"      varchar(200) NOT NULL,
        "city"        varchar(120) NOT NULL,
        "state"       varchar(120) NULL,
        "postal_code" varchar(20) NULL,
        "country"     varchar(2) NOT NULL DEFAULT 'US',
        "is_default"  boolean NOT NULL DEFAULT false,
        "created_at"  timestamptz NOT NULL DEFAULT now(),
        "updated_at"  timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_addresses_user_id" ON "addresses" ("user_id")`);

    // ── orders ────────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "orders" (
        "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id"             uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "status"              varchar(20) NOT NULL DEFAULT 'pending',
        "subtotal_cents"      integer NOT NULL,
        "tax_cents"           integer NOT NULL DEFAULT 0,
        "shipping_cents"      integer NOT NULL DEFAULT 0,
        "total_cents"         integer NOT NULL,
        "currency"            varchar(3) NOT NULL DEFAULT 'USD',
        "shipping_address_id" uuid NULL REFERENCES "addresses"("id") ON DELETE SET NULL,
        "placed_at"           timestamptz NOT NULL DEFAULT now(),
        "cancelled_at"        timestamptz NULL,
        "created_at"          timestamptz NOT NULL DEFAULT now(),
        "updated_at"          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_orders_status" CHECK (
          "status" IN ('pending','confirmed','paid','processing','shipped','delivered','cancelled')
        ),
        CONSTRAINT "ck_orders_total" CHECK ("total_cents" >= 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_orders_user_id" ON "orders" ("user_id")`);
    await queryRunner.query(`CREATE INDEX "idx_orders_status" ON "orders" ("status")`);
    await queryRunner.query(
      `CREATE INDEX "idx_orders_created_at_id" ON "orders" ("created_at" DESC, "id" DESC)`,
    );

    // ── order_items (immutable price snapshots) ───────────────────────────
    await queryRunner.query(`
      CREATE TABLE "order_items" (
        "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "order_id"         uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
        "product_id"       uuid NULL REFERENCES "products"("id") ON DELETE SET NULL,
        "product_name"     varchar(200) NOT NULL,
        "unit_price_cents" integer NOT NULL,
        "quantity"         integer NOT NULL,
        "line_total_cents" integer NOT NULL,
        "created_at"       timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_order_items_quantity" CHECK ("quantity" > 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_order_items_order_id" ON "order_items" ("order_id")`);

    // ── payments ──────────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "payments" (
        "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "order_id"            uuid NOT NULL REFERENCES "orders"("id") ON DELETE RESTRICT,
        "user_id"             uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "amount_cents"        integer NOT NULL,
        "currency"            varchar(3) NOT NULL DEFAULT 'USD',
        "status"              varchar(20) NOT NULL DEFAULT 'pending',
        "provider"            varchar(50) NOT NULL DEFAULT 'mock',
        "provider_payment_id" varchar(255) NULL,
        "external_reference"  varchar(255) NULL,
        "idempotency_key"     varchar(255) NULL,
        "error_code"          varchar(100) NULL,
        "error_message"       varchar(500) NULL,
        "succeeded_at"        timestamptz NULL,
        "reconciled_at"       timestamptz NULL,
        "created_at"          timestamptz NOT NULL DEFAULT now(),
        "updated_at"          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_payments_order_id" UNIQUE ("order_id"),
        CONSTRAINT "ck_payments_status" CHECK (
          "status" IN ('pending','processing','succeeded','failed','refunded','unknown')
        )
      )
    `);
    // PARTIAL unique index → idempotency: exactly one payment per key, NULLs allowed.
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_payments_idempotency_key"
        ON "payments" ("idempotency_key") WHERE "idempotency_key" IS NOT NULL
    `);
    await queryRunner.query(`CREATE INDEX "idx_payments_user_id" ON "payments" ("user_id")`);
    await queryRunner.query(`CREATE INDEX "idx_payments_provider_payment_id" ON "payments" ("provider_payment_id")`);
    await queryRunner.query(`CREATE INDEX "idx_payments_external_reference" ON "payments" ("external_reference")`);

    // ── payment_attempts ──────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "payment_attempts" (
        "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "payment_id"          uuid NOT NULL REFERENCES "payments"("id") ON DELETE CASCADE,
        "attempt_number"      integer NOT NULL,
        "status"              varchar(20) NOT NULL DEFAULT 'started',
        "provider_request_id" varchar(255) NULL,
        "provider_payment_id" varchar(255) NULL,
        "error_code"          varchar(100) NULL,
        "error_message"       varchar(500) NULL,
        "latency_ms"          integer NULL,
        "created_at"          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_payment_attempts_payment_attempt" UNIQUE ("payment_id", "attempt_number")
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_payment_attempts_payment_id" ON "payment_attempts" ("payment_id")`);

    // ── webhook_events ────────────────────────────────────────────────────
    await queryRunner.query(`
      CREATE TABLE "webhook_events" (
        "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "event_id"     varchar(255) NOT NULL,
        "type"         varchar(100) NOT NULL,
        "payload"      jsonb NOT NULL,
        "status"       varchar(20) NOT NULL DEFAULT 'received',
        "processed_at" timestamptz NULL,
        "error"        text NULL,
        "created_at"   timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_webhook_events_event_id" UNIQUE ("event_id"),
        CONSTRAINT "ck_webhook_events_status" CHECK ("status" IN ('received','processed','failed'))
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_webhook_events_status" ON "webhook_events" ("status")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "webhook_events"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_attempts"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "payments"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "order_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "orders"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "addresses"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "cart_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "carts"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "inventory"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "products"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "categories"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "refresh_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
  }
}