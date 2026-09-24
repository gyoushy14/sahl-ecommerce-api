/**
 * E2E: catalog — public listing (offset + cursor pagination, filters),
 * admin CRUD, and RBAC separation (401 vs 403).
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import {
  authHeaders,
  closeTestApp,
  createProductFixture,
  createTestApp,
  createUserFixture,
  login,
  registerUser,
  truncateAll,
} from '../helpers';

describe('Catalog (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
  });

  describe('admin write → public read', () => {
    it('creates a category + product as admin, then reads them anonymously', async () => {
      const admin = await createUserFixture(dataSource, { email: 'boss@example.com', role: 'admin' });
      const adminTokens = await login(app, admin.email, admin.password);

      const categoryRes = await request(app.getHttpServer())
        .post('/api/admin/categories')
        .set(authHeaders(adminTokens))
        .send({ name: 'Electronics', description: 'Gadgets' })
        .expect(201);
      expect(categoryRes.body.data.slug).toBe('electronics');

      const productRes = await request(app.getHttpServer())
        .post('/api/admin/products')
        .set(authHeaders(adminTokens))
        .send({
          name: 'Wireless Mouse',
          description: 'Ergonomic',
          price: '29.99',
          categoryId: categoryRes.body.data.id,
          stockQuantity: 50,
        })
        .expect(201);
      expect(productRes.body.data.price).toBe('29.99');
      expect(productRes.body.data.category.slug).toBe('electronics');

      // anonymous read
      const listRes = await request(app.getHttpServer()).get('/api/products').expect(200);
      expect(listRes.body).toMatchObject({
        success: true,
        data: { items: expect.any(Array) },
      });
      expect(listRes.body.data.items).toHaveLength(1);
      expect(listRes.body.data.items[0].price).toBe('29.99');
      expect(listRes.body.data.items[0].inStock).toBe(true);
      expect(listRes.body.data.items[0].stockQuantity).toBe(50);
    });

    it('rejects malformed product prices and unknown DTO fields', async () => {
      const admin = await createUserFixture(dataSource, { role: 'admin' });
      const adminTokens = await login(app, admin.email, admin.password);

      await request(app.getHttpServer())
        .post('/api/admin/products')
        .set(authHeaders(adminTokens))
        .send({ name: 'Broken', price: 'not-a-number' })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/admin/products')
        .set(authHeaders(adminTokens))
        .send({ name: 'Hacker', price: '9.99', priceCents: 1 }) // server-side field
        .expect(400);
    });

    it('updates inventory/price through the admin API', async () => {
      const admin = await createUserFixture(dataSource, { role: 'admin' });
      const adminTokens = await login(app, admin.email, admin.password);
      const product = await createProductFixture(dataSource, { name: 'Keyboard', priceCents: 4000, stock: 3 });

      const updated = await request(app.getHttpServer())
        .patch(`/api/admin/products/${product.id}`)
        .set(authHeaders(adminTokens))
        .send({ price: '45.00', stockQuantity: 25 })
        .expect(200);

      expect(updated.body.data.price).toBe('45.00');
      expect(updated.body.data.stockQuantity).toBe(25);
    });

    it('hides inactive products from the public API but shows them to staff', async () => {
      const admin = await createUserFixture(dataSource, { role: 'admin' });
      const adminTokens = await login(app, admin.email, admin.password);
      const inactive = await createProductFixture(dataSource, {
        name: 'Ghost Product',
        isActive: false,
      });

      await request(app.getHttpServer()).get(`/api/products/${inactive.id}`).expect(404);

      const adminView = await request(app.getHttpServer())
        .patch(`/api/admin/products/${inactive.id}`)
        .set(authHeaders(adminTokens))
        .send({ isActive: true })
        .expect(200);
      expect(adminView.body.data.isActive).toBe(true);

      await request(app.getHttpServer()).get(`/api/products/${inactive.id}`).expect(200);
    });
  });

  describe('RBAC: 401 vs 403', () => {
    it('no token → 401; regular user → 403 on admin endpoints', async () => {
      const user = await registerUser(app, 'plain@example.com');

      await request(app.getHttpServer()).post('/api/admin/products').send({}).expect(401);

      const forbidden = await request(app.getHttpServer())
        .get('/api/admin/orders')
        .set(authHeaders(user.tokens))
        .expect(403);
      expect(forbidden.body.message).toMatch(/Insufficient permissions/);
    });

    it('manager can manage catalog but not user roles (granular RBAC)', async () => {
      const manager = await createUserFixture(dataSource, { role: 'manager' });
      const managerTokens = await login(app, manager.email, manager.password);

      // manager CAN create products
      await request(app.getHttpServer())
        .post('/api/admin/products')
        .set(authHeaders(managerTokens))
        .send({ name: 'Manager Gadget', price: '5.00' })
        .expect(201);

      // manager CANNOT change user roles (ADMIN-only endpoint)
      await request(app.getHttpServer())
        .patch('/api/admin/users/some-id/role')
        .set(authHeaders(managerTokens))
        .send({ role: 'admin' })
        .expect(403);
    });

    it('admin cannot demote the last remaining admin', async () => {
      const admin = await createUserFixture(dataSource, { role: 'admin' });
      const adminTokens = await login(app, admin.email, admin.password);

      // only one admin exists in the DB → demotion must be rejected
      const blocked = await request(app.getHttpServer())
        .patch(`/api/admin/users/${admin.id}/role`)
        .set(authHeaders(adminTokens))
        .send({ role: 'manager' })
        .expect(400);
      expect(blocked.body).toMatchObject({ success: false });
      expect(blocked.body.message).toMatch(/last admin/i);

      // with a second admin in place, demotion is allowed
      await createUserFixture(dataSource, { role: 'admin' });
      const allowed = await request(app.getHttpServer())
        .patch(`/api/admin/users/${admin.id}/role`)
        .set(authHeaders(adminTokens))
        .send({ role: 'manager' })
        .expect(200);
      expect(allowed.body.data.role).toBe('manager');
    });
  });

  describe('pagination + filters', () => {
    it('offset pagination returns stable meta and bounds-checked limits', async () => {
      for (let i = 0; i < 5; i++) {
        await createProductFixture(dataSource, { name: `Item ${i}`, priceCents: i * 100 });
      }

      const page1 = await request(app.getHttpServer())
        .get('/api/products?page=1&limit=2')
        .expect(200);
      expect(page1.body.data.items).toHaveLength(2);
      expect(page1.body.data.meta).toMatchObject({ page: 1, limit: 2, total: 5, totalPages: 3 });

      const page3 = await request(app.getHttpServer())
        .get('/api/products?page=3&limit=2')
        .expect(200);
      expect(page3.body.data.items).toHaveLength(1);
    });

    it('cursor pagination walks the whole catalog without duplicates or gaps', async () => {
    for (let i = 0; i < 7; i++) {
      await createProductFixture(dataSource, { name: `Cursor Item ${i}` });
    }

    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    while (pages < 10) {
      const url: string = cursor
        ? `/api/products?limit=3&cursor=${encodeURIComponent(cursor)}`
        : '/api/products?limit=3';
      const res = await request(app.getHttpServer()).get(url).expect(200);
      const page: { items: unknown[]; nextCursor: string | null } = {
        items: res.body.data.items,
        nextCursor: res.body.data.meta.nextCursor,
      };
      expect(page.items.length).toBeLessThanOrEqual(3);
      for (const item of page.items as Array<{ id: string }>) {
        expect(seen.has(item.id)).toBe(false); // never revisit a row
        seen.add(item.id);
      }
      cursor = page.nextCursor;
      pages++;
      if (cursor === null) break;
    }

    expect(seen.size).toBe(7); // visited every product exactly once
  });

    it('filters: category slug, price range, inStock, search', async () => {
      await createProductFixture(dataSource, { name: 'Laptop Pro', priceCents: 120000, categorySlug: 'computer' });
      await createProductFixture(dataSource, { name: 'Laptop Air', priceCents: 80000, categorySlug: 'computer' });
      await createProductFixture(dataSource, { name: 'Cheap Mug', priceCents: 500, categorySlug: 'kitchen' });
      await createProductFixture(dataSource, { name: 'Premium Mug', priceCents: 2500, categorySlug: 'kitchen', stock: 0 });

      const byCategory = await request(app.getHttpServer()).get('/api/products?category=computer').expect(200);
      expect(byCategory.body.data.items).toHaveLength(2);

      // Laptop Air costs $800 (80000 cents) — the only fixture in $500–$900.
      const byPrice = await request(app.getHttpServer()).get('/api/products?minPrice=500&maxPrice=900').expect(200);
      expect(byPrice.body.data.items.map((p: any) => p.name)).toContain('Laptop Air');
      expect(byPrice.body.data.items.map((p: any) => p.name)).not.toContain('Laptop Pro');

      // Premium Mug was seeded with stock 0 → excluded from inStock=true.
      const inStock = await request(app.getHttpServer()).get('/api/products?inStock=true').expect(200);
      expect(inStock.body.data.items.map((p: any) => p.name)).not.toContain('Premium Mug');
      expect(inStock.body.data.items.every((p: any) => p.inStock)).toBe(true);

      const search = await request(app.getHttpServer()).get('/api/products?search=mug').expect(200);
      expect(search.body.data.items).toHaveLength(2);
    });

    it('rejects combining cursor and page (conflicting pagination styles)', async () => {
      await createProductFixture(dataSource, { name: 'Only Item' });
      const res = await request(app.getHttpServer())
        .get('/api/products?page=1&cursor=abc')
        .expect(400);
      expect(res.body.success).toBe(false);
    });
  });
});