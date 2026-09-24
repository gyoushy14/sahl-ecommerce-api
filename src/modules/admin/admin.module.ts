import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from '../orders/entities/order.entity';
import { Product } from '../products/entities/product.entity';
import { CategoriesModule } from '../categories/categories.module';
import { ProductsModule } from '../products/products.module';
import { OrdersModule } from '../orders/orders.module';
import { UsersModule } from '../users/users.module';
import { AdminCatalogController } from './admin-catalog.controller';
import { AdminController } from './admin.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Order, Product]),
    UsersModule,
    OrdersModule,
    ProductsModule,
    CategoriesModule,
  ],
  controllers: [AdminController, AdminCatalogController],
})
export class AdminModule {}