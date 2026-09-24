/**
 * E2E helpers: app creation (same wiring as main.ts minus server listen),
 * auth fixtures, data cleanup, webhook signing.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { randomUUID } from 'crypto';
import * as argon2 from 'argon2';
import { AppModule } from '../src/app.module';
import { rawExpressRouter } from '../src/express/raw-express.router';
import { computeHmacSignature } from '../src/common/utils/crypto';
import { TEST_ENV } from './env';

export interface TestTokens {
  accessToken: string;
  refreshToken: string;
}

/**
 * Builds the app exactly like bootstrap() does (same pipes, prefix, express
 * router) but without listening on a port — supertest drives it in-process.
 */
export async function createTestApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.setGlobalPrefix('api', { exclude: ['health'] });

  // Mirror main.ts ordering: the raw-Express mount and Swagger must be
  // registered BEFORE app.init(), otherwise Nest's global 404 handler
  // (registered during init) shadows them.
  // Same explicit body parsers as main.ts, so /express/echo sees req.body.
  app.useBodyParser('json', { limit: '1mb' });
  const expressInstance = app.getHttpAdapter().getInstance();
  expressInstance.use('/express', rawExpressRouter);

  const { SwaggerModule, DocumentBuilder } = await import('@nestjs/swagger');
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('SAHL Ecommerce API')
      .setDescription('Interview-ready ecommerce backend (NestJS + TypeORM + PostgreSQL)')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup('docs', app, document);

  await app.init();
  return app;
}

export async function closeTestApp(app: INestApplication): Promise<void> {
  await app.close();
}

/** Wipe all tables while preserving the schema (test DB only!). */
export async function truncateAll(dataSource: DataSource): Promise<void> {
  const tables = [
    'webhook_events',
    'payment_attempts',
    'payments',
    'order_items',
    'orders',
    'addresses',
    'cart_items',
    'carts',
    'inventory',
    'products',
    'categories',
    'refresh_tokens',
    'users',
  ];
  await dataSource.query(`SET session_replication_role = replica`);
  for (const table of tables) {
    await dataSource.query(`TRUNCATE TABLE "${table}" CASCADE`);
  }
  await dataSource.query(`SET session_replication_role = DEFAULT`);
}

export async function registerUser(
  app: INestApplication,
  email = `user-${randomUUID().slice(0, 8)}@example.com`,
  password = 'StrongPass123',
): Promise<{ email: string; password: string; tokens: TestTokens }> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password, firstName: 'Test', lastName: 'User' })
    .expect(201);
  return { email, password, tokens: res.body.data };
}

export async function login(app: INestApplication, email: string, password: string): Promise<TestTokens> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);
  return res.body.data;
}

export function authHeaders(tokens: TestTokens): { Authorization: string } {
  return { Authorization: `Bearer ${tokens.accessToken}` };
}

/** HMAC-sign a webhook body the same way the (mock) provider would. */
export function signWebhookPayload(body: unknown): { body: Buffer; signature: string } {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  return { body: raw, signature: computeHmacSignature(TEST_ENV.PAYMENT_WEBHOOK_SECRET, raw) };
}

// ── DB-level fixtures (fast, bypass the API for setup) ─────────────────────

export interface DbUserFixture {
  id: string;
  email: string;
  password: string;
}

export async function createUserFixture(
  dataSource: DataSource,
  overrides: { email?: string; password?: string; role?: string } = {},
): Promise<DbUserFixture> {
  const email = overrides.email ?? `fixture-${randomUUID().slice(0, 8)}@example.com`;
  const password = overrides.password ?? 'StrongPass123';
  const id = randomUUID();
  const passwordHash = await argon2.hash(password);
  await dataSource.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, role, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, true)`,
    [id, email, passwordHash, 'Fixture', 'User', overrides.role ?? 'user'],
  );
  return { id, email, password };
}

export interface DbProductFixture {
  id: string;
  slug: string;
  priceCents: number;
}

export async function createProductFixture(
  dataSource: DataSource,
  overrides: {
    name?: string;
    priceCents?: number;
    categorySlug?: string;
    stock?: number;
    isActive?: boolean;
  } = {},
): Promise<DbProductFixture> {
  const name = overrides.name ?? `Product ${randomUUID().slice(0, 6)}`;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  const priceCents = overrides.priceCents ?? 999;

  let categoryId: string | null = null;
  if (overrides.categorySlug) {
    const rows = await dataSource.query(
      `INSERT INTO categories (id, name, slug, description)
       VALUES (gen_random_uuid(), $1, $1, NULL)
       ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug
       RETURNING id`,
      [overrides.categorySlug],
    );
    categoryId = rows[0].id;
  }

  const id = randomUUID();
  await dataSource.query(
    `INSERT INTO products (id, name, slug, description, price_cents, currency, category_id, is_active)
     VALUES ($1, $2, $3, NULL, $4, 'USD', $5, $6)`,
    [id, name, slug, priceCents, categoryId, overrides.isActive ?? true],
  );
  await dataSource.query(
    `INSERT INTO inventory (id, product_id, quantity, reserved_quantity)
     VALUES ($1, $2, $3, 0)`,
    [randomUUID(), id, overrides.stock ?? 10],
  );
  return { id, slug, priceCents };
}