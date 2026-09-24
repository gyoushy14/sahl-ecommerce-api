import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Product } from './product.entity';

/**
 * Inventory is a separate 1:1 row per product.
 *
 * `quantity`      = physical stock on hand
 * `reservedQuantity` = stock locked by pending carts/order processing
 *
 * CHECK constraints keep the invariant "quantity >= 0" at the database level,
 * not just in application code.
 */
@Entity('inventory')
@Check('"quantity" >= 0')
@Check('"reserved_quantity" >= 0')
export class Inventory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_inventory_product_id', { unique: true })
  @Column({ name: 'product_id', type: 'uuid', unique: true })
  productId: string;

  @OneToOne(() => Product, (product) => product.inventory, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product?: Product;

  @Column({ type: 'integer', default: 0 })
  quantity: number;

  @Column({ name: 'reserved_quantity', type: 'integer', default: 0 })
  reservedQuantity: number;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}