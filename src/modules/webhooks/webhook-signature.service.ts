import { ConfigService } from '@nestjs/config';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { computeHmacSignature, verifyHmacSignature } from '../../common/utils/crypto';

/**
 * Webhook signature verification.
 *
 * The provider signs the RAW body bytes (HMAC-SHA256 with a shared secret):
 *
 *   signature = hex( HMAC-SHA256( secret, rawBodyBytes ) )
 *
 * Verification MUST use the raw bytes exactly as received — if we re-serialize
 * the parsed JSON the bytes may differ (whitespace, key order) and valid
 * webhooks would be rejected. Nest's `rawBody: true` option gives us
 * `req.rawBody`.
 *
 * Comparison is timing-safe (constant time) to avoid side channels, and the
 * result is binary (no signature details are ever included in error
 * responses). The secret never leaves the environment config.
 */
@Injectable()
export class WebhookSignatureService {
  private readonly secret: string;

  constructor(configService: ConfigService) {
    this.secret = configService.getOrThrow<string>('payment.webhookSecret');
  }

  verify(rawBody: Buffer, signature: string | undefined): void {
    if (!signature) {
      throw new UnauthorizedException('Missing webhook signature');
    }
    const valid = verifyHmacSignature(this.secret, rawBody, signature);
    if (!valid) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
  }

  sign(rawBody: string | Buffer): string {
    return computeHmacSignature(this.secret, rawBody);
  }
}