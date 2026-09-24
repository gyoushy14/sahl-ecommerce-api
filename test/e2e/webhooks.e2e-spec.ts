/**
 * E2E: webhooks — HMAC verification, event_id dedup, provider → local state
 * transitions (succeeded → order paid, refunded). Idempotent processing.
 */
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { randomUUID } from 'crypto';
import {
  authHeaders,
  closeTestApp,
  createProductFixture,
  createTestApp,
  registerUser,
  signWebhookPayload,
  truncateAll,
} from '../helpers';

describe('Webhooks (e2e)', () => {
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

  /** Create user → order (2 × $50 + $4.99 ship + 8% tax = $112.99) → pending payment row. */
  async function pendingPayment() {
    const user = await registerUser(app, `wh-${Math.random().toString(36).slice(2, 8)}@example.com`);
    const product = await createProductFixture(dataSource, { name: 'Webhook Widget', priceCents: 5000, stock: 5 });
    await request(app.getHttpServer())
      .post('/api/cart/items')
      .set(authHeaders(user.tokens))
      .send({ productId: product.id, quantity: 2 })
      .expect(201);
    const order = (await request(app.getHttpServer()).post('/api/orders').set(authHeaders(user.tokens)).send({}).expect(201))
      .body.data;

    const paymentId = randomUUID();
    const userRow = await dataSource.query(`SELECT id FROM users WHERE email = $1`, [user.email]);
    await dataSource.query(
      `INSERT INTO payments (id, order_id, user_id, amount_cents)
       VALUES ($1, $2, $3, $4)`,
      [paymentId, order.id, userRow[0].id, 11299],
    );
    return { user, order, paymentId };
  }

  function webhookBody(paymentId: string, type: string, eventId: string) {
    return {
      eventId,
      type,
      occurredAt: new Date().toISOString(),
      data: {
        paymentReference: paymentId,
        providerPaymentId: 'pay_webhook_1',
        amountCents: 11299,
        currency: 'USD',
      },
    };
  }

  it('verifies the HMAC before touching anything (bad signature → 401)', async () => {
    const { paymentId } = await pendingPayment();
    const body = webhookBody(paymentId, 'payment.succeeded', 'evt_bad_sig');
    const res = await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', 'deadbeef')
      .send(body)
      .expect(401);
    expect(res.body.success).toBe(false);
  });

  it('payment.succeeded marks the payment succeeded and the order PAID', async () => {
    const { user, order, paymentId } = await pendingPayment();
    const { body, signature } = signWebhookPayload(webhookBody(paymentId, 'payment.succeeded', 'evt_1'));

    const res = await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', signature)
      .send(JSON.parse(body.toString('utf8')))
      .expect(200);
    expect(res.body).toEqual({ success: true });

    const payment = await dataSource.query(`SELECT status, provider_payment_id FROM payments WHERE id = $1`, [paymentId]);
    expect(payment[0]).toMatchObject({ status: 'succeeded', provider_payment_id: 'pay_webhook_1' });

    const orderRow = await dataSource.query(`SELECT status FROM orders WHERE id = $1`, [order.id]);
    expect(orderRow[0].status).toBe('paid');
    void user;
  });

  it('duplicate event_id deliveries are ignored (200 + duplicate:true, no double side effects)', async () => {
    const { order, paymentId } = await pendingPayment();
    const body = webhookBody(paymentId, 'payment.succeeded', 'evt_dup');
    const { signature } = signWebhookPayload(body);

    await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', signature)
      .send(body)
      .expect(200);

    const second = await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', signature)
      .send(body)
      .expect(200);
    expect(second.body).toEqual({ success: true, duplicate: true });

    // exactly ONE webhook_event row
    const count = await dataSource.query(`SELECT COUNT(*)::int AS n FROM webhook_events WHERE event_id = 'evt_dup'`);
    expect(count[0].n).toBe(1);
    // order still paid exactly once
    const orderRow = await dataSource.query(`SELECT status FROM orders WHERE id = $1`, [order.id]);
    expect(orderRow[0].status).toBe('paid');
  });

  it('an event referencing an unknown payment is consumed without error (at-least-once safety)', async () => {
    const body = webhookBody('00000000-0000-4000-8000-000000000000', 'payment.succeeded', 'evt_ghost');
    const { signature } = signWebhookPayload(body);
    await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', signature)
      .send(body)
      .expect(200);
  });

  it('payment.refunded transitions a succeeded payment to refunded', async () => {
    const { paymentId } = await pendingPayment();
    const succeeded = webhookBody(paymentId, 'payment.succeeded', 'evt_refund_a');
    const { signature } = signWebhookPayload(succeeded);
    await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', signature)
      .send(succeeded)
      .expect(200);

    const refundedBody = webhookBody(paymentId, 'payment.refunded', 'evt_refund_b');
    const refundedSig = signWebhookPayload(refundedBody);
    await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', refundedSig.signature)
      .send(refundedBody)
      .expect(200);

    const row = await dataSource.query(`SELECT status FROM payments WHERE id = $1`, [paymentId]);
    expect(row[0].status).toBe('refunded');
  });

  it('malformed payloads → 400 (validation), even with a valid signature', async () => {
    const bad = { eventId: '', type: 'payment.succeeded', occurredAt: 'nope', data: { paymentReference: 'not-a-uuid' } };
    const { signature } = signWebhookPayload(bad);
    const res = await request(app.getHttpServer())
      .post('/api/webhooks/payments')
      .set('x-webhook-signature', signature)
      .send(bad)
      .expect(400);
    expect(res.body.details).toBeDefined();
  });
});