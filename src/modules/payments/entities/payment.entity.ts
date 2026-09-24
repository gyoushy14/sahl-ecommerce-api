import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PaymentStatus } from '../../../common/types';
import { Order } from '../../orders/entities/order.entity';
import { User } from '../../users/entities/user.entity';
import { PaymentAttempt } from './payment-attempt.entity';

/**
 * A payment for one order.
 *
 * - `idempotencyKey`: the client-supplied Idempotency-Key. A partial unique
 *   index guarantees "same key → same payment" even under concurrent retries
 *   (see docs/payments.md).
 * - `providerPaymentId`: the payment provider's internal reference, discovered
 *   via createPayment(), status lookup or webhook. Used for reconciliation.
 */
@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_payments_order_id')
  @Column({ name: 'order_id', type: 'uuid' })
  orderId: string;

  @OneToOne(() => Order, (order) => order.payment, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'order_id' })
  order?: Order;

  @Index('idx_payments_user_id')
  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ name: 'amount_cents', type: 'integer' })
  amountCents: number;

  @Column({ type: 'varchar', length: 3, default: 'USD' })
  currency: string;

  @Column({ type: 'varchar', length: 20, default: PaymentStatus.PENDING })
  status: PaymentStatus;

  @Column({ type: 'varchar', length: 50, default: 'mock' })
  provider: string;

  /** External provider's payment id (e.g. "pay_123"). */
  @Index('idx_payments_provider_payment_id')
  @Column({ name: 'provider_payment_id', type: 'varchar', length: 255, nullable: true })
  providerPaymentId: string | null;

  @Index('idx_payments_external_reference')
  @Column({ name: 'external_reference', type: 'varchar', length: 255, nullable: true })
  externalReference: string | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 255, nullable: true })
  idempotencyKey: string | null;

  @Column({ name: 'error_code', type: 'varchar', length: 100, nullable: true })
  errorCode: string | null;

  @Column({ name: 'error_message', type: 'varchar', length: 500, nullable: true })
  errorMessage: string | null;

  @Column({ name: 'succeeded_at', type: 'timestamptz', nullable: true })
  succeededAt: Date | null;

  @Column({ name: 'reconciled_at', type: 'timestamptz', nullable: true })
  reconciledAt: Date | null;

  @OneToMany(() => PaymentAttempt, (attempt) => attempt.payment, { cascade: true })
  attempts?: PaymentAttempt[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}

/**
 * Partial unique index (PostgreSQL): multiple NULL idempotency keys are
 * allowed, but once set the key is globally unique. Created in migration.
 */
export const IDEMPOTENCY_UNIQUE_INDEX = 'uq_payments_idempotency_key';