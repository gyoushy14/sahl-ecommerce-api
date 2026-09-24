/**
 * E2E: orders — transactional placement, price snapshots, stock decrement,
 * cancellation with stock restore, authorization.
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
  TestTokens,
  truncateAll,
} from '../helpers';

describe('Orders (e2e)', () => {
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

  async function cartAndOrder(user: { tokens: TestTokens }, productId: string, qty: number) {
    await request(app.getHttpServer())
      .post('/api/cart/items')
      .set(authHeaders(user.tokens))
      .send({ productId, quantity: qty })
      .expect(201);
    return request(app.getHttpServer()).post('/api/orders').set(authHeaders(user.tokens)).send({}).expect(201);
  }

  it('places an order from the cart with server-computed totals and decrements stock', async () => {
    const user = await registerUser(app, 'buyer@example.com');
    // 3 × $12.99 + $1.99 shipping + 8% tax = 39.97? (see math below)
    const product = await createProductFixture(dataSource, { name: 'Widget', priceCents: 1299, stock: 10 });

    const orderRes = await cartAndOrder(user, product.id, 3);
    const { data: order } = orderRes.body;
    expect(order.status).toBe('pending');
    expect(order.subtotal).toBe('38.97'); // 1299 * 3 = 3897 cents
    expect(order.shipping).toBe('4.99');
    expect(order.tax).toBe((0.08 * 38.97).toFixed(2)); // 311.76 → 3.12
    expect(order.total).toBe((38.97 + 4.99 + 3.12).toFixed(2));
    expect(order.items).toHaveLength(1);
    expect(order.items[0].productName).toBe('Widget');
    expect(order.items[0].quantity).toBe(3);
    expect(order.items[0].unitPrice).toBe('12.99');

    // stock decremented + cart cleared atomically
    const rows = await dataSource.query(`SELECT quantity FROM inventory WHERE product_id = $1`, [product.id]);
    expect(rows[0].quantity).toBe(7);
    const cart = await request(app.getHttpServer()).get('/api/cart').set(authHeaders(user.tokens)).expect(200);
    expect(cart.body.data.items).toHaveLength(0);
  });

  it('rejects ordering with an empty cart', async () => {
    const user = await registerUser(app, 'empty@example.com');
    const res = await request(app.getHttpServer()).post('/api/orders').set(authHeaders(user.tokens)).send({}).expect(400);
    expect(res.body.message).toMatch(/Cart is empty/);
  });

  it('rejects ordering more than the available stock (order-level guard)', async () => {
    const user = await registerUser(app, 'greedy@example.com');
    const userId = (await dataSource.query(`SELECT id FROM users WHERE email = $1`, [user.email]))[0].id;
    const product = await createProductFixture(dataSource, { name: 'Rare', stock: 2 });

    // Back-door a cart row (bypassing cart-add validation) so the ORDER
    // transaction itself must reject the impossible quantity.
    await dataSource.query(`INSERT INTO carts (id, user_id) VALUES (gen_random_uuid(), $1)`, [userId]);
    await dataSource.query(
      `INSERT INTO cart_items (id, cart_id, product_id, quantity, unit_price_cents)
       VALUES (gen_random_uuid(), (SELECT id FROM carts WHERE user_id = $1), $2, 5, 100)`,
      [userId, product.id],
    );

    const res = await request(app.getHttpServer()).post('/api/orders').set(authHeaders(user.tokens)).send({}).expect(400);
    expect(res.body.message).toMatch(/Insufficient stock/);
  });

  it('a user cannot read or cancel another user’s order', async () => {
    const alice = await registerUser(app, 'alice@example.com');
    const bob = await registerUser(app, 'bob@example.com');
    const product = await createProductFixture(dataSource, { name: 'Shared', stock: 5 });

    const orderRes = await cartAndOrder(alice, product.id, 1);
    const orderId = orderRes.body.data.id;

    await request(app.getHttpServer()).get(`/api/orders/${orderId}`).set(authHeaders(bob.tokens)).expect(403);
    await request(app.getHttpServer()).post(`/api/orders/${orderId}/cancel`).set(authHeaders(bob.tokens)).expect(403);
  });

  it('cancelling a pending order restores the stock', async () => {
    const user = await registerUser(app, 'canceller@example.com');
    const product = await createProductFixture(dataSource, { name: 'Rotty', stock: 4 });
    const orderRes = await cartAndOrder(user, product.id, 2);
    const orderId = orderRes.body.data.id;

    await request(app.getHttpServer()).post(`/api/orders/${orderId}/cancel`).set(authHeaders(user.tokens)).expect(200);

    const rows = await dataSource.query(`SELECT quantity FROM inventory WHERE product_id = $1`, [product.id]);
    expect(rows[0].quantity).toBe(4);
  });

  it('cannot cancel a paid/advanced order as the owner (staff-only refund flow)', async () => {
    const user = await registerUser(app, 'paid@example.com');
    const admin = await createUserFixture(dataSource, { role: 'admin' });
    const adminTokens = await login(app, admin.email, admin.password);
    const product = await createProductFixture(dataSource, { name: 'Paid', stock: 3 });

    const orderRes = await cartAndOrder(user, product.id, 1);
    const orderId = orderRes.body.data.id;

    // mark the order paid (payment flow is covered in payments.e2e-spec)
    await dataSource.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [orderId]);

    // owner cannot cancel a paid order
    await request(app.getHttpServer()).post(`/api/orders/${orderId}/cancel`).set(authHeaders(user.tokens)).expect(403);

    // admin can
    await request(app.getHttpServer())
      .post(`/api/orders/${orderId}/cancel`)
      .set(authHeaders(adminTokens))
      .expect(200);
  });

  it('order line items are a snapshot — later price changes do not rewrite history', async () => {
    const admin = await createUserFixture(dataSource, { role: 'admin' });
    const adminTokens = await login(app, admin.email, admin.password);
    const user = await registerUser(app, 'snap@example.com');
    const product = await createProductFixture(dataSource, { name: 'Volatile', priceCents: 1000, stock: 9 });

    const orderRes = await cartAndOrder(user, product.id, 2);
    expect(orderRes.body.data.items[0].unitPrice).toBe('10.00');

    // product price changes AFTER the order
    await request(app.getHttpServer())
      .patch(`/api/admin/products/${product.id}`)
      .set(authHeaders(adminTokens))
      .send({ price: '9999.99' })
      .expect(200);

    const fetched = await request(app.getHttpServer())
      .get(`/api/orders/${orderRes.body.data.id}`)
      .set(authHeaders(user.tokens))
      .expect(200);
    expect(fetched.body.data.items[0].unitPrice).toBe('10.00'); // unchanged
    expect(fetched.body.data.total).toBe(orderRes.body.data.total);
  });
});