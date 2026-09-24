import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { WebhookEventStatus } from '../../../common/types';

/**
 * Inbound webhook event, deduplicated by the PROVIDER'S `event_id`
 * (e.g. "evt_123").
 *
 * Because webhook delivery is at-least-once, we persist the event_id with a
 * UNIQUE index: the second delivery of `evt_123` hits the constraint and is
 * swallowed without re-running side effects (see docs/payments.md).
 */
@Entity('webhook_events')
export class WebhookEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Provider event id, e.g. "evt_123". Unique → dedup at the DB level. */
  @Index('idx_webhook_events_event_id', { unique: true })
  @Column({ name: 'event_id', type: 'varchar', length: 255, unique: true })
  eventId: string;

  @Column({ type: 'varchar', length: 100 })
  type: string;

  /** Raw JSON payload as received (jsonb in Postgres). */
  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ type: 'varchar', length: 20, default: WebhookEventStatus.RECEIVED })
  status: WebhookEventStatus;

  @Index('idx_webhook_events_status')
  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}