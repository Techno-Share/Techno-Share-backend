import { ConfigService } from '@nestjs/config';
import { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';
import { UploadQuotaService } from './upload-quota.service';

/**
 * The two Lua scripts, against a real Redis.
 *
 * Counting is read-modify-write. Split across round trips, requests arriving
 * together all read the count before any of them writes, and a budget is
 * overspent. Each script runs to completion before Redis serves anything else,
 * which is the whole guarantee, so it can only be tested against a server.
 *
 * Runs only when REDIS_TEST_URL is set (CI has no Redis). Locally:
 *   REDIS_TEST_URL=redis://127.0.0.1:6379 npx jest upload-quota.redis
 * Keys are namespaced by a random run id and deleted afterwards.
 */
const url = process.env.REDIS_TEST_URL;
const describeRedis = url ? describe : describe.skip;

const MB = 1024 * 1024;

describeRedis('rate-limit scripts against a real Redis', () => {
  const run = `spec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let redis: RedisService;

  beforeAll(async () => {
    redis = new RedisService(new ConfigService({ REDIS_URL: url }));
    redis.onModuleInit();
    // Wait for the socket, so the first command is not queued behind connect.
    for (let i = 0; i < 50 && !redis.client; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
  });

  afterAll(async () => {
    const client = redis.client;
    if (client) {
      const keys = await client.keys(`*${run}*`);
      if (keys.length) await client.del(...keys);
    }
    await redis.onApplicationShutdown();
  });

  it('admits exactly five of six simultaneous 2 MB uploads against a 10 MB budget', async () => {
    const quota = new UploadQuotaService(
      new ConfigService({
        UPLOAD_MAX_BYTES_PER_WINDOW: String(10 * MB),
        UPLOAD_BYTE_WINDOW_SECONDS: '60',
      }),
      redis,
    );

    const decisions = await Promise.all(
      Array.from({ length: 6 }, () => quota.consume(run, 2 * MB)),
    );

    expect(decisions.filter((d) => d.allowed)).toHaveLength(5);
  });

  it('admits exactly the limit of simultaneous requests, then blocks', async () => {
    const storage = new RedisThrottlerStorage(redis);
    const key = `ip:${run}`;

    const records = await Promise.all(
      Array.from({ length: 8 }, () =>
        storage.increment(key, 60_000, 5, 60_000, 'spec'),
      ),
    );

    expect(records.filter((r) => !r.isBlocked)).toHaveLength(5);
    storage.onApplicationShutdown();
  });
});
