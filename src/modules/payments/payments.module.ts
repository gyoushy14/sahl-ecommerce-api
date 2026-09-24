import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from '../orders/entities/order.entity';
import { PaymentsController } from './payments.controller';
import { PaymentAttempt } from './entities/payment-attempt.entity';
import { Payment } from './entities/payment.entity';
import { PaymentsService } from './payments.service';
import { PAYMENT_GATEWAY } from './gateway/payment-gateway.token';
import { MockPaymentGateway } from './gateway/mock-payment.gateway';

/**
 * The PaymentGateway dependency is provided here via a factory bound to the
 * PAYMENT_GATEWAY token. Swapping the mock for a real provider means changing
 * this one provider entry — PaymentsService and the order workflow never
 * change (OCP / DIP).
 */
@Module({
  imports: [TypeOrmModule.forFeature([Payment, PaymentAttempt, Order])],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    {
      provide: PAYMENT_GATEWAY,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const config = configService.getOrThrow('payment') as {
          mockMode: string;
        };
        // latencyMs = 0 → deterministic, fast demos/tests. The 'timeout'
        // scenario simulates "provider charged but response lost" instantly;
        // real latency simulation can be added by passing latencyMs here.
        return new MockPaymentGateway(
          config.mockMode as 'success' | 'timeout' | 'transient-failure' | 'permanent-failure',
          0,
        );
      },
    },
  ],
  exports: [PaymentsService, PAYMENT_GATEWAY],
})
export class PaymentsModule {}