/**
 * Simulate a provider webhook delivery (HMAC-signed) against a running app.
 *
 *   npm run webhook:simulate -- <paymentId> [payment.succeeded|payment.failed|payment.refunded]
 *
 * Example:
 *   node dist/database/seed.js                 # ensure a user + products exist
 *   # place an order through the API, get a payment id, then:
 *   npm run webhook:simulate -- a3f2c1e0-... payment.succeeded
 */
import 'dotenv/config';
import { computeHmacSignature } from '../src/common/utils/crypto';

const [paymentId, type = 'payment.succeeded'] = process.argv.slice(2);
if (!paymentId) {
  console.error('Usage: npm run webhook:simulate -- <paymentId> [event type]');
  process.exit(1);
}

const baseUrl = process.env.API_URL ?? 'http://localhost:3000';
const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? '';

const payload = {
  eventId: `evt_sim_${Date.now()}`,
  type,
  occurredAt: new Date().toISOString(),
  data: {
    paymentReference: paymentId,
    providerPaymentId: `pay_sim_${paymentId.slice(0, 8)}`,
    amountCents: 1999,
    currency: 'USD',
  },
};

const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
const signature = computeHmacSignature(secret, rawBody);

async function main(): Promise<void> {
  console.log(`POST ${baseUrl}/api/webhooks/payments`);
  console.log(`  x-webhook-signature: ${signature.slice(0, 16)}…`);
  console.log(`  ${type} for payment ${paymentId}`);

  const response = await fetch(`${baseUrl}/api/webhooks/payments`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-webhook-signature': signature,
    },
    body: rawBody,
  });

  const body: unknown = await response.json();
  console.log(`HTTP ${response.status}:`, JSON.stringify(body, null, 2));
}

void main();