import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { AdminScheduler } from './admin.scheduler';
import type { AdminService } from './admin.service';

// @nestjs/schedule ships as ESM, which this ts-jest setup cannot load. The
// tests call the methods directly, so the decorator only has to exist.
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: { EVERY_HOUR: '0 * * * *', EVERY_DAY_AT_3AM: '0 3 * * *' },
}));

/**
 * The daily retention sweep.
 *
 * `purge_expired_data()` lived in the database for a long time with nothing
 * calling it. These tests pin that the scheduler calls exactly that function,
 * and that a database failure is logged rather than thrown into the scheduler.
 */
describe('AdminScheduler.purgeExpiredData', () => {
  const admin = {} as AdminService;
  let log: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('runs purge_expired_data() and logs what it deleted', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { refresh_tokens_deleted: '4', notifications_deleted: '7' },
      ]);
    const scheduler = new AdminScheduler(admin, {
      query,
    } as unknown as DataSource);

    await scheduler.purgeExpiredData();

    expect(query).toHaveBeenCalledWith('select * from purge_expired_data()');
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('4 refresh token(s), 7 read notification(s)'),
    );
  });

  it('logs a database failure instead of throwing', async () => {
    const query = jest.fn().mockRejectedValue(new Error('connection lost'));
    const scheduler = new AdminScheduler(admin, {
      query,
    } as unknown as DataSource);

    await expect(scheduler.purgeExpiredData()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'Failed to purge expired data',
      expect.any(Error),
    );
  });
});
