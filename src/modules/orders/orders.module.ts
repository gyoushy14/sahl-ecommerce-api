import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Cart } from '../cart/entities/cart.entity';
import { CartItem } from '../cart/entities/cart-item.entity';
import { Address } from './entities/address.entity';
import { Inventory } from '../products/entities/inventory.entity';
import { Order } from './entities/order.entity';
import { OrderItem } from './entities/order-item.entity';
import { Payment } from '../payments/entities/payment.entity';
import { PaymentAttempt } from '../payments/entities/payment-attempt.entity';
import { PaymentsModule } from '../payments/payments.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

/**
 * OrdersModule imports PaymentsModule only for the PAYMENT_GATEWAY token
 * (refunds on cancellation). PaymentsService itself stays independent of
 * orders (it talks to the order table through its own repositories), so there
 * is no circular dependency.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Cart, CartItem, Order, OrderItem, Inventory, Address, Payment, PaymentAttempt]),
    PaymentsModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}