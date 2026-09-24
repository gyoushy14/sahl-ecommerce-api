import { MockPaymentGateway } from './mock-payment.gateway';
import { PaymentTimeoutError, PermanentPaymentError, RetryablePaymentError } from './payment-gateway.errors';
import type { CreatePaymentInput } from './payment-gateway.interface';

function input(overrides: Partial<CreatePaymentInput> = {}): CreatePaymentInput {
  return {
    reference: 'payment-1',
    orderId: 'order-1',
    amountCents: 4999,
    currency: 'USD',
    idempotencyKey: 'idem-1',
    ...overrides,
  };
}

describe('MockPaymentGateway', () => {
  afterEach(() => {
    // fresh provider per test (in-memory, like a real provider's side)
    jest.restoreAllMocks();
  });

  it('succeeds and records provider-side truth', async () => {
    const gateway = new MockPaymentGateway('success');
    const result = await gateway.createPayment(input());
    expect(result.status).toBe('succeeded');
    expect(result.providerPaymentId).toMatch(/^pay_/);
    expect(result.providerRequestId).toMatch(/^req_/);
  });

  it('is idempotent: replaying the same key never double-charges', async () => {
    const gateway = new MockPaymentGateway('success');
    const first = await gateway.createPayment(input());
    const second = await gateway.createPayment(input());
    expect(second.providerPaymentId).toBe(first.providerPaymentId);
    expect(second.providerRequestId).toBe(first.providerRequestId);
  });

  it('records the charge on timeout, then replays it as success', async () => {
    const gateway = new MockPaymentGateway('timeout');
    await expect(gateway.createPayment(input())).rejects.toBeInstanceOf(PaymentTimeoutError);

    // The charge went through provider-side (response was lost) — retry with
    // the SAME key must return the ORIGINAL charge without charging again.
    const result = await gateway.createPayment(input());
    expect(result.status).toBe('succeeded');
    expect(result.providerPaymentId).toMatch(/^pay_/);
  });

  it('fails transiently twice, then succeeds', async () => {
    const gateway = new MockPaymentGateway('transient-failure');
    await expect(gateway.createPayment(input())).rejects.toBeInstanceOf(RetryablePaymentError);
    await expect(gateway.createPayment(input())).rejects.toBeInstanceOf(RetryablePaymentError);
    const result = await gateway.createPayment(input());
    expect(result.status).toBe('succeeded');
  });

  it('fails permanently (card declined)', async () => {
    const gateway = new MockPaymentGateway('permanent-failure');
    await expect(gateway.createPayment(input())).rejects.toBeInstanceOf(PermanentPaymentError);
  });

  it('reports provider-side status by our reference (reconciliation path)', async () => {
    const gateway = new MockPaymentGateway('timeout');
    await gateway.createPayment(input()).catch(() => undefined); // charge recorded, response lost

    const status = await gateway.getPaymentStatus('payment-1');
    expect(status.status).toBe('succeeded');
    expect(status.providerPaymentId).toMatch(/^pay_/);
  });

  it('returns unknown for a reference the provider never saw', async () => {
    const gateway = new MockPaymentGateway('success');
    const status = await gateway.getPaymentStatus('does-not-exist');
    expect(status.status).toBe('unknown');
  });

  it('resets in-memory state', async () => {
    const gateway = new MockPaymentGateway('timeout');
    await gateway.createPayment(input()).catch(() => undefined);
    gateway.reset();
    const status = await gateway.getPaymentStatus('payment-1');
    expect(status.status).toBe('unknown');
  });
});