import { Body, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { BareResponse } from '../../common/decorators/bare-response.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PaymentWebhookDto } from './dto/payment-webhook.dto';
import { WebhooksService } from './webhooks.service';

/**
 * Provider-facing webhook endpoint.
 *
 * Comes in OUTSIDE the usual auth flow (@Public) but is protected by HMAC
 * signature verification, which runs before any payload is trusted.
 */
@ApiTags('Webhooks')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Post('payments')
  @Public()
  @BareResponse()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Receive a payment webhook (HMAC-signed, idempotent)',
    description:
      'Header x-webhook-signature = hex(HMAC-SHA256(secret, rawBody)).\n' +
      'event_id is unique → duplicate deliveries are detected and ignored.',
  })
  handlePaymentWebhook(
    @Headers('x-webhook-signature') signature: string | undefined,
    @Body() dto: PaymentWebhookDto,
    @Req() req: Request,
  ) {
    // Signature is computed over the RAW request bytes — never re-serialize.
    const rawBody: Buffer =
      (req.rawBody as Buffer | undefined) ?? Buffer.from(JSON.stringify(dto), 'utf8');
    return this.webhooksService.handlePaymentWebhook(signature, rawBody, dto);
  }
}