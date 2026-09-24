import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { buildConfig } from './config/env.validation';
import { rawExpressRouter } from './express/raw-express.router';

/**
 * Bootstrap.
 *
 * Architecture (one process, one HTTP server):
 *
 *   NestJS (modules/guards/pipes/interceptors)
 *     ↓  @nestjs/platform-express adapter
 *   Express (the actual HTTP engine under the hood)
 *     ↓
 *   HTTP Request
 *
 * Below you can see BOTH layers in action:
 *  - Nest APIs configure the app (guards, pipes, swagger, context prefix);
 *  - the raw Express router is mounted straight onto the Express app
 *    (`app.getHttpAdapter().getInstance()`) — proof that the platform is
 *    always reachable when a problem is simpler solved with plain Express.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Keeps the RAW request body buffer → HMAC webhook verification
    // computes the signature over the exact bytes received.
    rawBody: true,
  });

  const config = buildConfig(process.env as NodeJS.ProcessEnv);
  const logger = new Logger('Bootstrap');

  // ── Security / transport hardening ─────────────────────────────────────
  app.use(helmet()); // sets safe HTTP headers (CSP, X-Frame-Options, HSTS, …)
  app.enableCors({
    origin: config.corsOrigin.split(',').map((origin) => origin.trim()),
    credentials: true,
  });
  // Body size limit — reject oversized payloads before they reach controllers.
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '1mb' });

  // ── Global validation: whitelist strips unknown props, forbidNonWhitelisted
  //    rejects them, transform enables @Type() conversions in DTOs. ─────────
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );

  // /api/* prefix for Nest routes; /health stays bare for load balancers.
  app.setGlobalPrefix(config.apiPrefix, { exclude: ['health'] });

  // ── Mount the RAW EXPRESS router directly on the Express instance ───────
  // This is the documented "escape hatch" (see src/express/raw-express.router.ts).
  const expressInstance = app.getHttpAdapter().getInstance();
  expressInstance.use('/express', rawExpressRouter);
  logger.log('Mounted raw Express router at /express');

  // ── Swagger / OpenAPI at /docs ──────────────────────────────────────────
  const swaggerConfig = new DocumentBuilder()
    .setTitle('SAHL Ecommerce API')
    .setDescription(
      [
        'Interview-ready ecommerce backend (NestJS + Express + TypeORM + PostgreSQL).',
        'Authentication: JWT access + rotating refresh tokens. RBAC: user / manager / admin.',
        'Demonstrates: ACID transactions, deadlock-aware locking, N+1 prevention,',
        'keyset pagination, idempotent payments, bounded retries, HMAC webhooks.',
      ].join(' '),
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .addTag('Auth', 'Registration, login, refresh, logout')
    .addTag('Users', 'Profile + address book')
    .addTag('Categories', 'Public catalog categories')
    .addTag('Products', 'Public catalog + filters/pagination')
    .addTag('Cart', 'Server-authoritative shopping cart')
    .addTag('Orders', 'Transactional order placement')
    .addTag('Payments', 'Idempotent payments + reconciliation')
    .addTag('Webhooks', 'Signed, idempotent provider webhooks')
    .addTag('Admin', 'RBAC-protected management')
    .addTag('Health', 'Liveness/readiness')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document, {
    swaggerOptions: { persistAuthorization: true, docExpansion: 'none' },
  });

  await app.listen(config.port);
  logger.log(`API listening on http://localhost:${config.port}/${config.apiPrefix}`);
  logger.log(`Swagger UI:  http://localhost:${config.port}/docs`);
  logger.log(`Raw Express: http://localhost:${config.port}/express/health`);
  logger.log(`Health:      http://localhost:${config.port}/health`);
}

void bootstrap().catch((err) => {
  console.error('FATAL: application failed to start', err);
  process.exit(1);
});