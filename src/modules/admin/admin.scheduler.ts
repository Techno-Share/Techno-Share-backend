import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { AdminService } from './admin.service';
import { REJECTED_FILE_RETENTION_DAYS } from '../../common/retention';

/**
 * Deletes the files of uploads rejected longer ago than the retention window.
 *
 * A separate class from AdminService, so the schedule lives next to nothing else:
 * the service holds the rule, this decides when it runs. Backend-driven because
 * nobody is watching a rejected upload — it is precisely the thing no page has
 * open, so a frontend timer would never fire for it.
 */
@Injectable()
export class AdminScheduler {
  private readonly logger = new Logger(AdminScheduler.name);

  constructor(
    private readonly admin: AdminService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Hourly. The window is measured in days, so the exact minute does not
   * matter, and an hourly sweep keeps each batch small. Safe on any number of
   * replicas: purgeRejectedUploads claims its rows before deleting anything.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async purgeRejectedUploads() {
    try {
      const { purged, files } = await this.admin.purgeRejectedUploads();
      if (purged > 0)
        this.logger.log(
          `Purged ${files} file(s) from ${purged} upload(s) rejected over ${REJECTED_FILE_RETENTION_DAYS} days ago`,
        );
    } catch (err) {
      // Never let a sweep failure take the process down. The claim was released
      // on the way out, so the next run retries the same uploads.
      this.logger.error('Failed to purge rejected upload files', err);
    }
  }

  /**
   * Daily, off-peak. Runs `purge_expired_data()`, the Postgres function the
   * migrations define (latest in EmailVerificationAndPasswordReset): expired
   * refresh tokens, expired email codes, and read notifications older than 90
   * days. The function existed with nothing calling it, so all three tables
   * only ever grew.
   *
   * Safe on any number of replicas: every statement is a plain DELETE of rows
   * already past their date, so a second run finds nothing left to delete.
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeExpiredData() {
    try {
      const rows: unknown = await this.dataSource.query(
        'select * from purge_expired_data()',
      );
      const counts = (Array.isArray(rows) ? rows[0] : undefined) as
        | { refresh_tokens_deleted?: string; notifications_deleted?: string }
        | undefined;
      this.logger.log(
        `Purged expired data: ${counts?.refresh_tokens_deleted ?? 0} refresh token(s), ` +
          `${counts?.notifications_deleted ?? 0} read notification(s)`,
      );
    } catch (err) {
      // Same rule as above: a failed sweep must not take the process down. The
      // next run deletes whatever this one missed.
      this.logger.error('Failed to purge expired data', err);
    }
  }
}
