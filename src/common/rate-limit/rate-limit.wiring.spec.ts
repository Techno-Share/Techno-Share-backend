import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { RedisService } from '../redis/redis.service';
import { RateLimitModule } from './rate-limit.module';
import { RedisThrottlerStorage } from './redis-throttler.storage';

/**
 * Which implementation the ThrottlerStorage token actually resolves to.
 *
 * The failure this guards against is silent. ThrottlerModule is @Global() and
 * provides the same token, so importing it anywhere shadows the provider in
 * RateLimitModule: every request keeps counting, in this process's memory,
 * while the Redis store sits unused. Nothing fails and nothing logs. See the
 * comment in rate-limit.module.ts and docs/rate-limiting.md.
 */
@Global()
@Module({
  providers: [{ provide: RedisService, useValue: { client: null } }],
  exports: [RedisService],
})
class FakeRedisModule {}

describe('rate-limit wiring', () => {
  it('resolves ThrottlerStorage to the Redis-backed store', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        FakeRedisModule,
        RateLimitModule,
      ],
    }).compile();

    const storage: unknown = moduleRef.get(ThrottlerStorage);
    expect(storage).toBeInstanceOf(RedisThrottlerStorage);

    await moduleRef.close();
  });
});
