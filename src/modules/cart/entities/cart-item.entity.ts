import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Cart } from './cart.entity';
import { Product } from '../../products/entities/product.entity';

/**
 * One line in the cart. The unit price is a server-side SNAPSHOT taken from the
 * product at add/update time — the client can never dictate prices
 * (see docs/architecture.md §"authoritative pricing").
 */
@Entity('cart_items')
@Unique('uq_cart_items_cart_product', ['cartId', 'productId'])
export class CartItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_cart_items_cart_id')
  @Column({ name: 'cart_id', type: 'uuid' })
  cartId: string;

  @ManyToOne(() => Cart, (cart) => cart.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'cart_id' })
  cart?: Cart;

  @Index('idx_cart_items_product_id')
  @Column({ name: 'product_id', type: 'uuid' })
  productId: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product?: Product;

  @Column({ type: 'integer' })
  quantity: number;

  /** Server-computed snapshot (cents). */
  @Column({ name: 'unit_price_cents', type: 'integer' })
  unitPriceCents: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  // decorative reference for constrained DTO/user lookups
  user?: User;
}