/**
 * How many reverse proxies sit in front of this process, from TRUST_PROXY_HOPS.
 *
 * Unset (or empty) means 0: no proxy is trusted, and `req.ip` is the socket
 * address. That is the right answer whenever the API is reached directly, as
 * it is from the local stack. Trusting a hop that is not there makes
 * X-Forwarded-For caller-controlled, so a caller picks their own rate-limit
 * bucket.
 *
 * Only a non-negative integer is accepted. `Number()` alone would turn "abc"
 * into NaN and "-1" into -1, and Express treats neither as an error, so a typo
 * would silently change who the rate limiter thinks is calling. "true" is
 * refused for the same reason it must never be passed to `trust proxy`: it
 * trusts the whole X-Forwarded-For chain, including entries the caller wrote.
 */
export const TRUST_PROXY_HOPS = 'TRUST_PROXY_HOPS';

export function parseTrustProxyHops(raw: unknown): number {
  if (raw === undefined || raw === null) return 0;

  const text =
    typeof raw === 'string' || typeof raw === 'number'
      ? String(raw).trim()
      : JSON.stringify(raw);
  if (text === '') return 0;

  if (!/^\d+$/.test(text)) {
    throw new Error(
      `${TRUST_PROXY_HOPS} must be a non-negative integer (the exact number of ` +
        `proxies in front of the API), got "${text}". Leave it unset for none.`,
    );
  }
  return Number(text);
}
