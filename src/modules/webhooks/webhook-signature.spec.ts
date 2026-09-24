import { UnauthorizedException } from '@nestjs/common';
import { computeHmacSignature } from '../../common/utils/crypto';
import { WebhookSignatureService } from './webhook-signature.service';

const SECRET = 'super-secret-webhook-key';

/** Instantiate with a stub ConfigService (only webhookSecret is read). */
function service(secret: string = SECRET): WebhookSignatureService {
  const configService = {
    getOrThrow: (key: string) => (key === 'payment.webhookSecret' ? secret : undefined),
  } as never;
  return new WebhookSignatureService(configService);
}

function rawBody(obj: unknown): Buffer {
  return Buffer.from(JSON.stringify(obj), 'utf8');
}

describe('WebhookSignatureService', () => {
  it('accepts a correctly signed payload', () => {
    const body = rawBody({ eventId: 'evt_1', type: 'payment.succeeded', data: {} });
    const signature = computeHmacSignature(SECRET, body);
    expect(() => service().verify(body, signature)).not.toThrow();
  });

  it('rejects a tampered payload (signature over different bytes)', () => {
    const body = rawBody({ eventId: 'evt_1', type: 'payment.succeeded', data: {} });
    const signature = computeHmacSignature(SECRET, body);
    const tampered = Buffer.from(JSON.stringify({ eventId: 'evt_1', type: 'payment.failed', data: {} }), 'utf8');
    expect(() => service().verify(tampered, signature)).toThrow(UnauthorizedException);
  });

  it('rejects a signature made with a different secret', () => {
    const body = rawBody({ eventId: 'evt_1' });
    const signature = computeHmacSignature('wrong-secret', body);
    expect(() => service().verify(body, signature)).toThrow(UnauthorizedException);
  });

  it('rejects missing signature header', () => {
    const body = rawBody({ eventId: 'evt_1' });
    expect(() => service().verify(body, undefined)).toThrow(UnauthorizedException);
  });

  it('rejects signatures of a different length before comparing', () => {
    const body = rawBody({ eventId: 'evt_1' });
    expect(() => service().verify(body, 'short')).toThrow(UnauthorizedException);
  });

  it('signs in the same format it verifies (round trip for the simulator)', () => {
    const svc = service();
    const body = rawBody({ eventId: 'evt_2' });
    const signature = svc.sign(body);
    expect(() => svc.verify(body, signature)).not.toThrow();
  });
});