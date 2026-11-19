import { parseTrustProxyHops } from './trust-proxy';
import { validateEnv } from './validation';

/**
 * TRUST_PROXY_HOPS decides whose address the rate limiter counts. A value that
 * Express would quietly accept but that means something other than intended
 * (NaN, a negative, `true`) must stop the boot instead.
 */
describe('parseTrustProxyHops', () => {
  it('defaults to 0 when unset or empty: no proxy trusted', () => {
    expect(parseTrustProxyHops(undefined)).toBe(0);
    expect(parseTrustProxyHops(null)).toBe(0);
    expect(parseTrustProxyHops('')).toBe(0);
    expect(parseTrustProxyHops('  ')).toBe(0);
  });

  it('accepts a non-negative integer', () => {
    expect(parseTrustProxyHops('0')).toBe(0);
    expect(parseTrustProxyHops('1')).toBe(1);
    expect(parseTrustProxyHops(' 2 ')).toBe(2);
  });

  it.each(['abc', 'NaN', '-1', '1.5', '1e1', 'true', 'false', '0x1', '1,2'])(
    'rejects %p',
    (value) => {
      expect(() => parseTrustProxyHops(value)).toThrow(
        /TRUST_PROXY_HOPS must be a non-negative integer/,
      );
    },
  );
});

describe('validateEnv and TRUST_PROXY_HOPS', () => {
  const required = {
    DATABASE_URL: 'postgresql://x',
    JWT_SECRET: 'x',
    JWT_SECRET_EXPIRATION_IN: '15m',
    JWT_REFRESH_SECRET: 'x',
    JWT_REFRESH_SECRET_EXPIRATION_IN: '7d',
    S3_ENDPOINT: 'http://localhost:9000',
    S3_PUBLIC_URL: 'http://localhost:9000',
    S3_ACCESS_KEY: 'x',
    S3_SECRET_KEY: 'x',
  };

  it('boots without it', () => {
    expect(() => validateEnv({ ...required })).not.toThrow();
  });

  it('boots with a valid hop count', () => {
    expect(() =>
      validateEnv({ ...required, TRUST_PROXY_HOPS: '1' }),
    ).not.toThrow();
  });

  it('refuses to boot with a malformed one', () => {
    expect(() => validateEnv({ ...required, TRUST_PROXY_HOPS: '-1' })).toThrow(
      /TRUST_PROXY_HOPS/,
    );
  });
});
