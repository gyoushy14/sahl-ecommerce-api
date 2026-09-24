import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { envValidationSchema, buildConfig } from './config/env.validation';
import { buildTypeOrmOptions } from './database/typeorm.options';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { RequestLoggingMiddleware } from './common/middleware/request-logging.middleware';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { ResponseTransformInterceptor } from './common/interceptors/response-transform.interceptor';
import { UsersModule } from './modules/users/users.module';
import { AuthModule } from './modules/auth/auth.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { ProductsModule } from './modules/products/products.module';
import { CartModule } from './modules/cart/cart.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { AdminModule } from './modules/admin/admin.module';
import { HealthModule } from './modules/health/health.module';

/**
 * Root module.
 *
 * Request lifecycle (see docs/nestjs-architecture.md):
 *
 *   Request
 *     ↓  Middleware (CorrelationId → RequestLogging)     [Express-level]
 *     ↓  Guards      (Throttler → JwtAuth → Roles)       [authentication + RBAC]
 *     ↓  Pipes       (global ValidationPipe on DTOs)     [validation/transform]
 *     ↓  Interceptors(Logging → ResponseTransform)       [timing + envelope]
 *     ↓  Controller → Service → Repository → Database
 *     ↓  ExceptionFilter formats every error consistently
 *   Response
 *
 * All cross-cutting concerns are registered ONCE here, at the edge, so
 * individual modules stay focused on their own domain.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
      validationSchema: envValidationSchema,
      validationOptions: { abortEarly: false },
      // Load the same typed object every service reads via getOrThrow('payment')
      // / get('jwt.accessSecret'). It runs AFTER Joi validation, so process.env
      // is guaranteed complete.
      load: [() => buildConfig(process.env as NodeJS.ProcessEnv)],
    }),

    ThrottlerModule.forRootAsync({
      useFactory: () => {
        const throttle = buildConfig(process.env as NodeJS.ProcessEnv).throttle;
        return [{ ttl: throttle.ttlMs, limit: throttle.limit }];
      },
    }),

    TypeOrmModule.forRootAsync({
      useFactory: () => {
        const config = buildConfig(process.env as NodeJS.ProcessEnv);
        return buildTypeOrmOptions(config.databaseUrl);
      },
    }),

    HealthModule,
    UsersModule,
    AuthModule,
    CategoriesModule,
    ProductsModule,
    CartModule,
    OrdersModule,
    PaymentsModule,
    WebhooksModule,
    AdminModule,
  ],

  providers: [
    // Guards run in registration order: rate limit → authenticate → authorize.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // Interceptors run outside-in: Logging wraps the whole handling.
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseTransformInterceptor },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Native Express-style middleware wired through Nest's MiddlewareConsumer.
    consumer
      .apply(CorrelationIdMiddleware, RequestLoggingMiddleware)
      .forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}