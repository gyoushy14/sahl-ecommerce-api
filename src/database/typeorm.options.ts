/**
 * Single source of truth for TypeORM options (used by the app at runtime AND
 * by the CLI/data-source for migrations + seeds). No duplicated DB config.
 */
import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { User } from '../modules/users/entities/user.entity';
import { RefreshToken } from '../modules/users/entities/refresh-token.entity';
import { Category } from '../modules/categories/entities/category.entity';
import { Product } from '../modules/products/entities/product.entity';
import { Inventory } from '../modules/products/entities/inventory.entity';
import { Cart } from '../modules/cart/entities/cart.entity';
import { CartItem } from '../modules/cart/entities/cart-item.entity';
import { Address } from '../modules/orders/entities/address.entity';
import { Order } from '../modules/orders/entities/order.entity';
import { OrderItem } from '../modules/orders/entities/order-item.entity';
import { Payment } from '../modules/payments/entities/payment.entity';
import { PaymentAttempt } from '../modules/payments/entities/payment-attempt.entity';
import { WebhookEvent } from '../modules/webhooks/entities/webhook-event.entity';

export const entities = [
  User,
  RefreshToken,
  Category,
  Product,
  Inventory,
  Cart,
  CartItem,
  Address,
  Order,
  OrderItem,
  Payment,
  PaymentAttempt,
  WebhookEvent,
];

/**
 * Parse postgres://user:password@host:port/database into discrete options so
 * the rest of TypeORM (and pg) don't have to re-parse it.
 */
export function parseDatabaseUrl(url: string): {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
} {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parsed.port ? parseInt(parsed.port, 10) : 5432,
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.replace(/^\//, ''),
  };
}

/**
 * synchronize is FALSE in every environment:
 * schema changes happen ONLY through migrations (docs/database.md).
 */
export function buildTypeOrmOptions(databaseUrl: string): TypeOrmModuleOptions {
  const { host, port, username, password, database } = parseDatabaseUrl(databaseUrl);
  return {
    type: 'postgres',
    host,
    port,
    username,
    password,
    database,
    entities,
    synchronize: false,
    logging: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
    // Pessimistic locking (FOR UPDATE) is used by order creation (see docs/database.md).
    // advisoryLock: false,
  };
}