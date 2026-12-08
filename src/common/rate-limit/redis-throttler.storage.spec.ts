import type { RedisService } from '../redis/redis.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';

/**
 * Where the rate-limit counters live, and what happens when Redis is not there.
 *
 * The rule is "degraded, never unlimited": with no client, or a client that
 * throws, counting falls back to this process instead of letting requests
 * through uncounted. The Redis path is covered here only as far as mapping the
 * script's reply; the script itself runs against a real server in
 * upload-quota.redis.spec.ts.
 */
function redisWith(client: unknown) {
  return {
    client,
    markHealthy: jest.fn(),
    markUnhealthy: jest.fn(),
  } as unknown as RedisService & {
    markHealthy: jest.Mock;
    markUnhealthy: jest.Mock;
  };
}

const TTL_MS = 60_000;
const LIMIT = 3;

describe('RedisThrottlerStorage', () => {
  let storage: RedisThrottlerStorage | undefined;

  afterEach(() => {
    storage?.onApplicationShutdown();
    storage = undefined;
  });

  it('counts in this process when Redis is not configured, and still blocks', async () => {
    storage = new RedisThrottlerStorage(redisWith(null));

    const results: Awaited<ReturnType<RedisThrottlerStorage['increment']>>[] =
      [];
    for (let i = 0; i < LIMIT + 1; i++) {
      results.push(
        await storage.increment('ip:1.1.1.1', TTL_MS, LIMIT, TTL_MS, 'signup'),
      );
    }

    expect(results.map((r) => r.totalHits)).toEqual([1, 2, 3, 4]);
    expect(results[LIMIT - 1].isBlocked).toBe(false);
    expect(results[LIMIT].isBlocked).toBe(true);
  });

  it('falls back to this process when the Redis call throws, and says so once', async () => {
    const redis = redisWith({
      eval: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    });
    storage = new RedisThrottlerStorage(redis);

    const first = await storage.increment('k', TTL_MS, LIMIT, TTL_MS, 'n');
    const second = await storage.increment('k', TTL_MS, LIMIT, TTL_MS, 'n');

    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
    expect(redis.markUnhealthy).toHaveBeenCalledWith('ECONNREFUSED');
  });

  it("maps the script's millisecond reply to the seconds the guard expects", async () => {
    const evalFn = jest.fn().mockResolvedValue([4, 59_001, 1, 3_600_000]);
    const redis = redisWith({ eval: evalFn });
    storage = new RedisThrottlerStorage(redis);

    const record = await storage.increment(
      'ip:1.1.1.1',
      TTL_MS,
      LIMIT,
      3_600_000,
      'signup',
    );

    expect(record).toEqual({
      totalHits: 4,
      timeToExpire: 60,
      isBlocked: true,
      timeToBlockExpire: 3600,
    });
    expect(redis.markHealthy).toHaveBeenCalled();
    // The hits key and the block key are namespaced apart.
    expect(evalFn).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'throttle:ip:1.1.1.1',
      'throttle:ip:1.1.1.1:blocked',
      String(TTL_MS),
      String(LIMIT),
      '3600000',
    );
  });
});
