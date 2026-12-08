/**
 * The SPA origins allowed to call the API with credentials, from CORS_ORIGIN.
 *
 * One parser for every reader (HTTP CORS in main.ts, the Socket.IO gateway,
 * the Google sign-in redirect and Telegram links), so they cannot drift apart.
 * Comma-separated; whitespace, empty entries and trailing slashes are dropped,
 * because a browser's Origin header never has a trailing slash and an empty
 * entry would allow nothing at all. Unset or empty falls back to the Vite dev
 * server.
 */
export const CORS_ORIGIN = 'CORS_ORIGIN';

export const DEFAULT_CORS_ORIGIN = 'http://localhost:5173';

export function corsOrigins(raw: string | undefined | null): string[] {
  const origins = (raw ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return origins.length ? origins : [DEFAULT_CORS_ORIGIN];
}

/** Where the SPA lives: the first allowed origin. */
export function frontendOrigin(raw: string | undefined | null): string {
  return corsOrigins(raw)[0];
}
