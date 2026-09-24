import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { PaymentAttemptStatus } from '../../../common/types';
import { Payment } from './payment.entity';

/**
 * One attempt against the payment provider per Payment.
 *
 * Every retry creates a new row -> we get an auditable history:
 *   attempt 1: TIMEOUT
 *   attempt 2: SUCCESS (idempotency-key replay, no double charge)
 * This is what makes "the provider succeeded but our DB says pending"
 * scenarios diagnosable.
 */
@Entity('payment_attempts')
@Unique('uq_payment_attempts_payment_attempt', ['paymentId', 'attemptNumber'])
export class PaymentAttempt {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_payment_attempts_payment_id')
  @Column({ name: 'payment_id', type: 'uuid' })
  paymentId: string;

  @ManyToOne(() => Payment, (payment) => payment.attempts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payment_id' })
  payment?: Payment;

  @Column({ name: 'attempt_number', type: 'integer' })
  attemptNumber: number;

  @Column({ type: 'varchar', length: 20, default: PaymentAttemptStatus.STARTED })
  status: PaymentAttemptStatus;

  @Column({ name: 'provider_request_id', type: 'varchar', length: 255, nullable: true })
  providerRequestId: string | null;

  @Column({ name: 'provider_payment_id', type: 'varchar', length: 255, nullable: true })
  providerPaymentId: string | null;

  @Column({ name: 'error_code', type: 'varchar', length: 100, nullable: true })
  errorCode: string | null;

  @Column({ name: 'error_message', type: 'varchar', length: 500, nullable: true })
  errorMessage: string | null;

  @Column({ name: 'latency_ms', type: 'integer', nullable: true })
  latencyMs: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}