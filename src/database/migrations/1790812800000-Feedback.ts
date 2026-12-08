import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Feedback sent from the feedback page: a bug, a feature idea, or anything
 * else. Each row is also announced in the developer Telegram chat.
 *
 * `user_id` is set null rather than cascaded when an account is deleted: a bug
 * report is still a bug after its sender leaves.
 */
export class Feedback1790812800000 implements MigrationInterface {
  name = 'Feedback1790812800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      create table if not exists feedback (
        id uuid primary key default gen_random_uuid(),
        user_id uuid references users(id) on delete set null,
        type text not null check (type in ('bug', 'feature', 'other')),
        message text not null check (char_length(message) between 10 and 2000),
        page_url text,
        created_at timestamptz not null default now()
      );
    `);
    // Newest first is how it will be read.
    await queryRunner.query(`
      create index if not exists idx_feedback_created_at
        on feedback (created_at desc);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`drop table if exists feedback;`);
  }
}
