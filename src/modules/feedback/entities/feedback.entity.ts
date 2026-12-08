import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** The kinds of feedback the form offers. Content reports are not one of them yet. */
export const FEEDBACK_TYPES = ['bug', 'feature', 'other'] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

/**
 * One message sent from the feedback page.
 *
 * Stored before anything is sent to Telegram: the row is the record, the
 * Telegram message only tells someone it arrived. If the alert is throttled or
 * Telegram is down, the feedback is still here.
 */
@Entity('feedback')
export class Feedback {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Null once the account is deleted; the feedback outlives its sender. */
  @Column({ type: 'uuid', nullable: true })
  user_id: string | null;

  @Column({ type: 'text' })
  type: FeedbackType;

  @Column({ type: 'text' })
  message: string;

  /** The page the sender came from, if the form knew it. */
  @Column({ type: 'text', nullable: true })
  page_url: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}
