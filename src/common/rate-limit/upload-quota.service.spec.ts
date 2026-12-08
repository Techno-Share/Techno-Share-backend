import { ConfigService } from '@nestjs/config';
import type { RedisService } from '../redis/redis.service';
import { UploadQuotaService } from './upload-quota.service';

/**
 * The per-user upload byte budget, on the in-process path and on the fallback.
 *
 * The Redis path runs against a real server in upload-quota.redis.spec.ts,
 * because the property that matters there (concurrent uploads cannot overspend)
 * is a property of the Lua script, which a fake would not exercise.
 */
const MB = 1024 * 1024;

function quota(client: unknown = null, max = 10 * MB) {
  const redis = {
    client,
    markHealthy: jest.fn(),
    markUnhealthy: jest.fn(),
  } as unknown as RedisService & { markUnhealthy: jest.Mock };
  const config = new ConfigService({
    UPLOAD_MAX_BYTES_PER_WINDOW: String(max),
    UPLOAD_BYTE_WINDOW_SECONDS: '3600',
  });
  return { service: new UploadQuotaService(config, redis), redis };
}

describe('UploadQuotaService (in-process)', () => {
  it('admits uploads until the budget is spent, then refuses with Retry-After', async () => {
    const { service } = quota();

    expect((await service.consume('u1', 6 * MB)).allowed).toBe(true);
    expect((await service.consume('u1', 4 * MB)).allowed).toBe(true);

    const refused = await service.consume('u1', 1);
    expect(refused.allowed).toBe(false);
    expect(refused.remaining).toBe(0);
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(3600);
  });

  it('keeps each user on their own budget', async () => {
    const { service } = quota();

    await service.consume('u1', 10 * MB);
    expect((await service.consume('u1', 1)).allowed).toBe(false);
    expect((await service.consume('u2', 10 * MB)).allowed).toBe(true);
  });

  it('refuses a single upload larger than the whole budget', async () => {
    const { service } = quota();

    expect((await service.consume('u1', 10 * MB + 1)).allowed).toBe(false);
  });

  it('gives bytes back on refund, never below zero', async () => {
    const { service } = quota();

    await service.consume('u1', 10 * MB);
    await service.refund('u1', 4 * MB);
    expect((await service.consume('u1', 4 * MB)).allowed).toBe(true);

    await service.refund('u1', 100 * MB);
    expect((await service.consume('u1', 10 * MB)).allowed).toBe(true);
  });

  it('defaults to one full batch when nothing is configured', () => {
    const service = new UploadQuotaService(new ConfigService({}), {
      client: null,
    } as unknown as RedisService);

    // MAX_BATCH_BYTES: the per-file cap times the per-request cap.
    expect(service.limitBytes).toBe(50 * MB * 10);
  });
});

describe('UploadQuotaService (Redis failing)', () => {
  it('falls back to counting in this process rather than admitting everything', async () => {
    const { service, redis } = quota({
      eval: jest.fn().mockRejectedValue(new Error('ECONNRESET')),
    });

    expect((await service.consume('u1', 10 * MB)).allowed).toBe(true);
    expect((await service.consume('u1', 1)).allowed).toBe(false);
    expect(redis.markUnhealthy).toHaveBeenCalledWith('ECONNRESET');
  });
});
