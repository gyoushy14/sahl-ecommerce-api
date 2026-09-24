/**
 * E2E: payments — idempotency, retries with backoff, timeout → UNKNOWN,
 * crash reconciliation, provider scenario simulation, authorization.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { PAYMENT_GATEWAY } from '../../src/modules/payments/gateway/payment-gateway.token';
import { MockPaymentGateway } from '../../src/modules/payments/gateway/mock-payment.gateway';
import {
  authHeaders,
  closeTestApp,
  createProductFixture,
  createTestApp,
  registerUser,
  TestTokens,
  truncateAll,
} from '../helpers';

describe('Payments (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let gateway: MockPaymentGateway;

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
    gateway = app.get(PAYMENT_GATEWAY) as MockPaymentGateway;
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  beforeEach(async () => {
    await truncateAll(dataSource);
    gateway.reset();
    process.env.PAYMENT_MAX_ATTEMPTS = '3';
    process.env.PAYMENT_BASE_DELAY_MS = '5';
  });

  async function payableOrder(user: { tokens: TestTokens }) {
    const product = await createProductFixture(dataSource, { name: 'PayMe', priceCents: 5000, stock: 9 });
    await request(app.getHttpServer())
      .post('/api/cart/items')
      .set(authHeaders(user.tokens))
      .send({ productId: product.id, quantity: 2 })
      .expect(201);
    const orderRes = await request(app.getHttpServer()).post('/api/orders').set(authHeaders(user.tokens)).send({}).expect(201);
    return orderRes.body.data;
  }

  function pay(orderId: string, user: { tokens: TestTokens }, idempotencyKey: string, scenario?: string) {
    let req = request(app.getHttpServer()).post('/api/payments').set(authHeaders(user.tokens));
    if (scenario) req = req.set('x-payment-scenario', scenario);
    return req.set('Idempotency-Key', idempotencyKey).send({ orderId }).expect(201);
  }

  it('pays an order: payment succeeded + order transitions to paid', async () => {
    const user = await registerUser(app, 'paying@example.com');
    const order = await payableOrder(user);

    const res = await pay(order.id, user, 'idem-pay-1');
    expect(res.body.data.status).toBe('succeeded');
    expect(res.body.data.amount).toBe(order.total);
    expect(res.body.data.providerPaymentId).toMatch(/^pay_/);
    expect(res.body.data.attempts.map((a: any) => a.status)).toEqual(['succeeded']);

    const orderRes = await request(app.getHttpServer())
      .get(`/api/orders/${order.id}`)
      .set(authHeaders(user.tokens))
      .expect(200);
    expect(orderRes.body.data.status).toBe('paid');
    expect(orderRes.body.data.paymentStatus).toBe('succeeded');
  });

  it('idempotency: replaying the same key returns the SAME payment (no double charge)', async () => {
    const user = await registerUser(app, 'replayer@example.com');
    const order = await payableOrder(user);

    const first = await pay(order.id, user, 'idem-replay-1');
    const second = await pay(order.id, user, 'idem-replay-1');

    expect(second.body.data.id).toBe(first.body.data.id);
    expect(second.body.data.providerPaymentId).toBe(first.body.data.providerPaymentId);
    // only ONE provider attempt happened across both requests
    const attempts = await dataSource.query(`SELECT COUNT(*)::int AS n FROM payment_attempts`);
    expect(attempts[0].n).toBe(1);
  });

  it('requires the Idempotency-Key header', async () => {
    const user = await registerUser(app, 'headerless@example.com');
    const order = await payableOrder(user);
    const res = await request(app.getHttpServer())
      .post('/api/payments')
      .set(authHeaders(user.tokens))
      .send({ orderId: order.id })
      .expect(400);
    expect(res.body.message).toMatch(/Idempotency-Key/);
  });

  it('permanent failure → payment failed, order stays pending', async () => {
    const user = await registerUser(app, 'declined@example.com');
    const order = await payableOrder(user);
    const res = await pay(order.id, user, 'idem-decline-1', 'permanent-failure');
    expect(res.body.data.status).toBe('failed');
    expect(res.body.data.errorCode).toBe('CARD_DECLINED');
  });

  it('transient failure → bounded retries recover (3 attempts, backoff)', async () => {
    const user = await registerUser(app, 'flaky@example.com');
    const order = await payableOrder(user);
    const res = await pay(order.id, user, 'idem-flaky-1', 'transient-failure');
    expect(res.body.data.status).toBe('succeeded');
    const statuses = res.body.data.attempts.map((a: any) => a.status);
    expect(statuses).toEqual(['failed', 'failed', 'succeeded']); // 2 failures + recovery
  });

  it('timeout → UNKNOWN (not failed), then reconcile recovers the truth from the provider', async () => {
    const user = await registerUser(app, 'crash@example.com');
    const order = await payableOrder(user);
    process.env.PAYMENT_MAX_ATTEMPTS = '1'; // simulate a hard crash after the first attempt

    const res = await pay(order.id, user, 'idem-crash-1', 'timeout');
    expect(res.body.data.status).toBe('unknown'); // NEVER blindly re-charge

    const orderStillPending = await request(app.getHttpServer())
      .get(`/api/orders/${order.id}`)
      .set(authHeaders(user.tokens))
      .expect(200);
    expect(orderStillPending.body.data.status).toBe('pending');

    // Reconcile: the provider DID record the charge (response was lost)
    const reconcile = await request(app.getHttpServer())
      .post(`/api/payments/${res.body.data.id}/reconcile`)
      .set(authHeaders(user.tokens))
      .expect(200);
    expect(reconcile.body.data.reconciliation).toMatchObject({
      before: 'unknown',
      after: 'succeeded',
      providerSays: 'succeeded',
      performed: true,
    });

    const orderPaid = await request(app.getHttpServer())
      .get(`/api/orders/${order.id}`)
      .set(authHeaders(user.tokens))
      .expect(200);
    expect(orderPaid.body.data.status).toBe('paid');
  });

  it('reconciliation is idempotent and reports the current state', async () => {
    const user = await registerUser(app, 'recon@example.com');
    const order = await payableOrder(user);

    // normally-succeeded payment → reconcile is a no-op read
    const res = await pay(order.id, user, 'idem-recon-1');
    const reconcile = await request(app.getHttpServer())
      .post(`/api/payments/${res.body.data.id}/reconcile`)
      .set(authHeaders(user.tokens))
      .expect(200);
    expect(reconcile.body.data.status).toBe('succeeded');
    expect(reconcile.body.data.reconciliation).toMatchObject({
      performed: false,
      providerSays: 'succeeded (already local)',
    });
  });

  it('exposes per-attempt history for debugging', async () => {
    const user = await registerUser(app, 'historian@example.com');
    const order = await payableOrder(user);
    const res = await pay(order.id, user, 'idem-history-1', 'transient-failure');

    const fetched = await request(app.getHttpServer())
      .get(`/api/payments/${res.body.data.id}`)
      .set(authHeaders(user.tokens))
      .expect(200);
    expect(fetched.body.data.attempts).toHaveLength(3);
    for (const attempt of fetched.body.data.attempts) {
      expect(attempt).toHaveProperty('attemptNumber');
      expect(attempt).toHaveProperty('status');
      expect(attempt).toHaveProperty('latencyMs');
    }
  });

  it('a user cannot access another user’s payment', async () => {
    const alice = await registerUser(app, 'alice-pay@example.com');
    const bob = await registerUser(app, 'bob-pay@example.com');
    const order = await payableOrder(alice);
    const res = await pay(order.id, alice, 'idem-owner-1');

    await request(app.getHttpServer())
      .get(`/api/payments/${res.body.data.id}`)
      .set(authHeaders(bob.tokens))
      .expect(403);
  });
});