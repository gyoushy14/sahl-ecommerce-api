/**
 * Development seeder — run AFTER migrations:
 *
 *   npm run seed
 *
 * Creates:
 *  - admin user            admin@example.com / Admin@12345   (role: admin)
 *  - manager user          manager@example.com / Manager@12345 (role: manager)
 *  - demo user             user@example.com / User@12345     (role: user)
 *  - categories, products, inventory
 *
 * Idempotent: safe to run repeatedly (existing emails/slugs are skipped).
 *
 * IMPORTANT: these are DEVELOPMENT-ONLY credentials. Never use them in
 * production, and never hardcode production secrets.
 */
import { randomUUID } from 'crypto';
import * as argon2 from 'argon2';
import dataSource from './data-source';
import { Role } from '../common/types';
import { slugify } from '../common/utils/slugify';
import { toCents } from '../common/utils/money';
import { Category } from '../modules/categories/entities/category.entity';
import { Inventory } from '../modules/products/entities/inventory.entity';
import { Product } from '../modules/products/entities/product.entity';
import { User } from '../modules/users/entities/user.entity';

async function ensureUser(
  email: string,
  password: string,
  firstName: string,
  lastName: string,
  role: Role,
): Promise<User> {
  const existing = await dataSource.getRepository(User).findOne({ where: { email } });
  if (existing) {
    console.log(`  user exists (skipped): ${email}`);
    return existing;
  }
  const user = await dataSource.getRepository(User).save({
    id: randomUUID(),
    email,
    passwordHash: await argon2.hash(password),
    firstName,
    lastName,
    role,
    isActive: true,
  });
  console.log(`  created user: ${email} [${role}]`);
  return user;
}

async function ensureCategory(name: string, description: string): Promise<Category> {
  const repo = dataSource.getRepository(Category);
  const slug = slugify(name);
  const existing = await repo.findOne({ where: { slug } });
  if (existing) {
    console.log(`  category exists (skipped): ${name}`);
    return existing;
  }
  return repo.save({ id: randomUUID(), name, slug, description });
}

async function ensureProduct(
  name: string,
  description: string,
  price: string,
  category: Category | null,
  stock: number,
): Promise<void> {
  const products = dataSource.getRepository(Product);
  const inventories = dataSource.getRepository(Inventory);
  const slug = slugify(name);
  const existing = await products.findOne({ where: { slug } });
  if (existing) {
    console.log(`  product exists (skipped): ${name}`);
    return;
  }
  const product = await products.save({
    id: randomUUID(),
    name,
    slug,
    description,
    priceCents: toCents(price),
    currency: 'USD',
    categoryId: category?.id ?? null,
    isActive: true,
  });
  await inventories.save({ id: randomUUID(), productId: product.id, quantity: stock, reservedQuantity: 0 });
  console.log(`  created product: ${name} ($${price}, stock ${stock})`);
}

async function seed(): Promise<void> {
  await dataSource.initialize();
  console.log('Seeding database...');

  await ensureUser('admin@example.com', 'Admin@12345', 'Ada', 'Admin', Role.ADMIN);
  await ensureUser('manager@example.com', 'Manager@12345', 'Mia', 'Manager', Role.MANAGER);
  await ensureUser('user@example.com', 'User@12345', 'Uma', 'User', Role.USER);

  const electronics = await ensureCategory('Electronics', 'Gadgets, audio and accessories');
  const books = await ensureCategory('Books', 'Books and reading');
  const home = await ensureCategory('Home & Kitchen', 'Home goods and kitchenware');
  const sports = await ensureCategory('Sports', 'Sports gear and fitness');

  await ensureProduct('Wireless Headphones', 'Over-ear, noise cancelling, 30h battery', '129.99', electronics, 42);
  await ensureProduct('Mechanical Keyboard', 'Hot-swappable, RGB, 75% layout', '89.5', electronics, 15);
  await ensureProduct('USB-C Hub', '7-in-1, 4K HDMI, 100W PD', '39.99', electronics, 120);
  await ensureProduct('The Pragmatic Programmer', 'Classic engineering book', '29.99', books, 8);
  await ensureProduct('Designing Data-Intensive Applications', 'DDIA — distributed systems bible', '44.0', books, 5);
  await ensureProduct('Cast Iron Skillet', '10-inch pre-seasoned pan', '34.99', home, 60);
  await ensureProduct('Coffee Grinder', 'Burr grinder, 15 settings', '79.99', home, 23);
  await ensureProduct('Yoga Mat', '6mm non-slip, carry strap', '24.99', sports, 90);
  await ensureProduct('Running Shoes', 'Lightweight, breathable, size 42', '99.99', sports, 30);
  await ensureProduct('Dumbbell Set', 'Adjustable 2-24 kg pair', '249.99', sports, 7);

  console.log('Seeding complete.');
  await dataSource.destroy();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});