import { ExecutionContext, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerStorageService } from '@nestjs/throttler';
import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { RateLimitGuard } from './rate-limit.guard';

/**
 * Which address the rate limiter counts, driven through a real HTTP round trip.
 *
 * `req.ip` is computed by Express from `trust proxy` and the socket, never
 * mocked here: what these tests pin is the interaction between the hop count
 * and resolveIp, and a hand-built request would only test the mock. Behind the
 * ALB the socket is always the load balancer, so getting this wrong either puts
 * the whole campus in one bucket or lets a caller pick their own.
 *
 * The guard runs the `signup` tier (3 per hour, keyed by IP) against the
 * in-memory store, so a 4th request from one client is the visible proof that
 * two requests landed in the same bucket.
 */

const SIGNUP_LIMIT = 3;

/** Every route in these tests is the signup tier. */
const reflector = {
  getAllAndOverride: () => 'signup',
} as unknown as Reflector;

function contextFor(req: Request, res: Response): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

/** `hops` is what main.ts passes from TRUST_PROXY_HOPS. */
function app(hops: number, storage: ThrottlerStorageService) {
  const guard = new RateLimitGuard(
    storage,
    reflector,
    new JwtService({}),
    new ConfigService({}),
  );

  const a = express();
  a.set('trust proxy', hops);

  a.get('/ip', (req, res) => {
    res.json({
      ip: RateLimitGuard.resolveIp(req),
      socket: req.socket.remoteAddress,
    });
  });

  a.post('/auth/register', async (req, res) => {
    try {
      await guard.canActivate(contextFor(req, res));
      res.status(201).json({ ok: true });
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      res.status(err.getStatus()).json(err.getResponse());
    }
  });

  return a;
}

type IpBody = { ip: string; socket: string };
const ipOf = (res: { body: unknown }) => (res.body as IpBody).ip;

describe('RateLimitGuard client address', () => {
  let storage: ThrottlerStorageService;

  beforeEach(() => {
    storage = new ThrottlerStorageService();
  });

  afterEach(() => {
    // Clears the store's expiry timers so Jest does not see open handles.
    storage.onApplicationShutdown();
  });

  describe('resolveIp', () => {
    it('hops=1 returns the client the load balancer forwarded', async () => {
      const res = await request(app(1, storage))
        .get('/ip')
        .set('X-Forwarded-For', '1.1.1.1');

      expect(ipOf(res)).toBe('1.1.1.1');
    });

    it('hops=1 ignores a spoofed left-hand X-Forwarded-For entry', async () => {
      const res = await request(app(1, storage))
        .get('/ip')
        .set('X-Forwarded-For', '6.6.6.6, 1.1.1.1');

      expect(ipOf(res)).toBe('1.1.1.1');
    });

    it('hops=2 takes the second entry from the right', async () => {
      // CloudFront in front of the ALB: the client, then CloudFront's edge.
      const res = await request(app(2, storage))
        .get('/ip')
        .set('X-Forwarded-For', '6.6.6.6, 2.2.2.2, 10.0.0.5');

      expect(ipOf(res)).toBe('2.2.2.2');
    });

    // The two below pin which address is chosen. Whether the loopback socket
    // arrives as ::ffff:127.0.0.1 depends on the host's network stack, so the
    // normalisation itself is pinned separately, with fixed inputs.
    it('hops=0 ignores X-Forwarded-For and uses the socket address', async () => {
      const res = await request(app(0, storage))
        .get('/ip')
        .set('X-Forwarded-For', '1.1.1.1');

      const { ip, socket } = res.body as IpBody;
      expect(ip).not.toBe('1.1.1.1');
      expect(ip).toBe(socket.replace(/^::ffff:/, ''));
    });

    it('with no X-Forwarded-For uses the socket address', async () => {
      const res = await request(app(1, storage)).get('/ip');

      const { ip, socket } = res.body as IpBody;
      expect(ip).toBe(socket.replace(/^::ffff:/, ''));
    });
  });

  describe('resolveIp normalisation', () => {
    const resolve = (req: object) =>
      RateLimitGuard.resolveIp(req as unknown as Request);

    it('strips ::ffff: from req.ip', () => {
      expect(resolve({ ip: '::ffff:1.2.3.4' })).toBe('1.2.3.4');
    });

    it('falls back to the socket address and strips ::ffff: from it', () => {
      expect(resolve({ socket: { remoteAddress: '::ffff:1.2.3.4' } })).toBe(
        '1.2.3.4',
      );
    });

    it('leaves a real IPv6 address alone', () => {
      expect(resolve({ ip: '2001:db8::1' })).toBe('2001:db8::1');
    });

    it('returns "unknown" when there is no address at all', () => {
      expect(resolve({})).toBe('unknown');
    });
  });

  describe('signup bucket behind one proxy', () => {
    const register = (a: express.Express, xff: string) =>
      request(a).post('/auth/register').set('X-Forwarded-For', xff);

    it('the same client shares one bucket, so the 4th request is refused', async () => {
      const a = app(1, storage);

      for (let i = 0; i < SIGNUP_LIMIT; i++) {
        expect((await register(a, '1.1.1.1')).status).toBe(201);
      }
      const fourth = await register(a, '1.1.1.1');

      expect(fourth.status).toBe(429);
      expect(fourth.headers['retry-after']).toBeDefined();
    });

    it('a different client behind the same proxy gets its own bucket', async () => {
      const a = app(1, storage);

      for (let i = 0; i <= SIGNUP_LIMIT; i++) await register(a, '1.1.1.1');
      expect((await register(a, '1.1.1.1')).status).toBe(429);

      expect((await register(a, '2.2.2.2')).status).toBe(201);
    });

    it('rotating spoofed left-hand values does not buy a fresh bucket', async () => {
      const a = app(1, storage);

      for (let i = 1; i <= SIGNUP_LIMIT; i++) {
        const res = await register(a, `6.6.6.${i}, 1.1.1.1`);
        expect(res.status).toBe(201);
      }
      const fourth = await register(a, '6.6.6.99, 1.1.1.1');

      expect(fourth.status).toBe(429);
    });
  });
});
