import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Timing-safe HMAC verification.
 *
 * `timingSafeEqual` compares buffers in constant time, so an attacker cannot
 * infer the valid signature byte-by-byte from response timing (side channel).
 */
export function verifyHmacSignature(secret: string, rawBody: Buffer, providedSignature: string): boolean {
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const providedBuffer = Buffer.from(providedSignature, 'utf8');

  if (expectedBuffer.length !== providedBuffer.length) return false;
  return timingSafeEqual(expectedBuffer, providedBuffer);
}

export function computeHmacSignature(secret: string, rawBody: string | Buffer): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}