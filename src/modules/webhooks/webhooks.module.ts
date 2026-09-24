import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from '../orders/entities/order.entity';
import { Payment } from '../payments/entities/payment.entity';
import { WebhookEvent } from './entities/webhook-event.entity';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';
import { WebhookSignatureService } from './webhook-signature.service';

@Module({
  imports: [TypeOrmModule.forFeature([WebhookEvent, Payment, Order])],
  controllers: [WebhooksController],
  providers: [WebhooksService, WebhookSignatureService],
})
export class WebhooksModule {}