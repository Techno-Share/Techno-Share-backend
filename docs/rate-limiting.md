# Rate limiting

Every request is counted by a single global guard, `RateLimitGuard`. Routes name
a *tier*; the tier says how many requests, over how long, keyed by whom.

## Where the numbers live

`src/common/rate-limit/rate-limit.config.ts` — all of them, in one table. To
change a limit, edit that file and nothing else. Controllers never carry
numbers.

| Tier | Limit | Keyed by |
|---|---|---|
| `global` | 300 / minute | IP |
| `auth` | 5 / 15 min **and** 20 / 15 min | IP + email, and IP |
| `signup` | 3 / hour | IP |
| `refresh` | 60 / hour | user (from the refresh cookie) |
| `email-send` | 5 / 15 min **and** 3 / hour | IP, and IP + email |
| `email-code` | 10 / 15 min **and** 30 / 15 min | IP + email, and IP |
| `oauth` | 20 / 15 min | IP |
| `write` | 60 / minute | user |
| `upload` | 60 / 10 min | user |
| `search` | 60 / minute | user |
| `book-request` | 10 / hour | user |
| `telegram-link` | 5 / 10 min | user |
| `telegram-webhook` | 120 / minute | IP |

`auth` is the only tier with two counters. One attacker grinding a single
account and one spraying many accounts from one address look nothing alike, and
a single counter cannot catch both. Either counter tripping returns 429.

## Which tier a route gets

Nothing, usually. A route with no decorator is placed by its method:

- `POST` / `PATCH` / `PUT` / `DELETE` → `write`
- everything else → `global`

Only routes that genuinely differ carry `@RateLimitTier('…')`. There are 19 of
them out of 86.

```ts
@RateLimitTier('upload')
@Post('staged-files')
stage(...) { … }
```

A tier replaces the default; it does not stack with it.

## How the caller is identified

**Authenticated routes** key on the user id, so two students behind one campus
NAT do not share a budget.

The guard reads that id from the access token itself, not from `req.user`. A
global guard runs *before* the route's `JwtAuthGuard`, so `req.user` is still
empty — reading it would silently key every per-user limit by address instead.
The signature is verified, not just decoded: an unverified `sub` is
attacker-chosen, and would let one caller spend someone else's budget or mint a
fresh identity per request. A token that fails verification is not an error
here; the request is simply counted by address, and the route's real auth guard
answers it.

**`/auth/refresh`** keys on the `sub` inside the refresh cookie. It is the one
per-user route reached with no Authorization header — the access token it exists
to replace is expired, or, since the token is held in memory, was never there on
a cold page load. Keyed as an ordinary `user` route it would fall back to the
address and put a whole lecture hall on one 60/hour counter. The cookie is
verified against `JWT_REFRESH_SECRET` for the same reason the access token is,
and the cookie *value* is deliberately not the key: it rotates on every use, so
it would start a fresh counter each call and limit nothing.

**Unauthenticated routes** key on the client address Express resolves through
`trust proxy` (`req.ip`). See below.

**Auth routes** additionally key on the account being addressed. The email is
normalised (trimmed, lower-cased) and then SHA-256'd, so no readable address
ever enters a counter key or a log line.

## How the client IP is resolved

`RateLimitGuard.resolveIp` returns `req.ip`, with `::ffff:` stripped so an
IPv4-mapped address and the plain one are the same caller. It falls back to the
socket address, then to `unknown`. The developer alerts use the same function,
so an alert names the address the limiter counted.

`req.ip` is computed by Express from `trust proxy`, which `main.ts` sets from
`TRUST_PROXY_HOPS`. Express reads `X-Forwarded-For` from the right, skips that
many trusted hops, and returns the next address. Anything further left was
written by the caller and is ignored.

The value is read through `ConfigService` and checked at boot
(`src/config/trust-proxy.ts`): only a non-negative integer is accepted, so a
typo, a negative number or `true` stops the API from starting instead of
silently changing whose address is counted. The effective value is logged once
at startup (`trust proxy: 0 hop(s) (X-Forwarded-For ignored)`).

| `TRUST_PROXY_HOPS` | Means | Use when |
|---|---|---|
| unset or empty | 0 | (the default) |
| `0` | no proxy trusted; `req.ip` is the socket address | the API is reached directly, as in local development |
| `1`, `2`, … | trust that many proxies | only if a reverse proxy (or a chain of them) is put in front; the exact number of hops |

The hop count must be exact:

- **Too few:** `req.ip` is the proxy's address. Every user shares one
  counter, and the first busy minute locks out the whole campus.
- **Too many, or `true`:** `req.ip` is an entry the caller wrote. An attacker
  sends a fresh value per request and no limit ever trips. Never set
  `trust proxy` to `true`.

Any non-zero count also assumes every request comes through the proxy. While
the API is reachable directly, a caller writes the "trusted" hop themselves
and picks their own address, which is why the default is 0.

`rate-limit.guard.spec.ts` pins this through real HTTP requests: each hop
count, a spoofed left-hand entry, one bucket per client behind the same proxy,
and rotating spoofed values still hitting 429.

## Storage

**Redis when `REDIS_URL` is set; this process's memory when it is not.**

Both subsystems that count — the tiers here and the upload byte quota — share
one connection and the same rule. Set the variable and every replica spends from
one bucket. Leave it unset and each process counts alone, which is correct for
the single container that runs today and wrong the moment a second one starts:
each replica enforces every limit independently, so 5-per-15-minutes becomes
5 × N. `infrastructure/docker-compose.yml` runs a `redis` service, so the
shared-counter path is the one that gets exercised in development.

Redis is configured with no persistence (`--save "" --appendonly no`). Every key
here is a counter carrying its own TTL; losing them on restart costs one window,
and the alternative is fsync'ing values that expire in sixty seconds.

### Why a Lua script

Counting is read-modify-write: increment, decide whether the limit is passed,
block if it is. Split across round trips, two requests arriving together both
read the count before either writes, and a limit of 5 admits 6. Redis runs a
script to completion before serving anything else, which makes the whole
decision one indivisible step. The byte quota uses the same approach for the
same reason — `upload-quota.redis.spec.ts` fires six simultaneous 2 MB uploads
at a 10 MB budget and asserts that exactly five are admitted, and does the same
for the request counters. It needs a real server, so it runs only when
`REDIS_TEST_URL` is set (CI has no Redis and skips it):
`REDIS_TEST_URL=redis://127.0.0.1:6379 npx jest upload-quota.redis`.

### What happens when Redis is down

Counters fall back to this process. Not to no limit, and not to refusing every
request: the fallback is the limit this service enforced before Redis existed —
degraded, still bounded, and loud in the log. `RedisService` logs the transition
once at ERROR on the way down and once at LOG on the way back up, rather than
one line per request.

A known-bad socket is skipped rather than waited on. ioredis holds a command in
its offline queue until the next reconnect attempt resolves, and the reconnect
backoff grows toward five seconds — so without the status check in
`RedisService.client`, every request during an outage would stall behind it.
Measured: ~1s per request with the queue, 0ms with the check. `connecting` is
deliberately not treated as bad, because that is the few milliseconds at boot
before the socket opens, and queueing through it is what makes the first
requests count correctly.

### `ThrottlerModule` is not imported

Only the `ThrottlerStorage` *interface* is borrowed from `@nestjs/throttler`.
The module used to be imported for its default storage provider, and that did
not survive supplying our own: `ThrottlerModule` is `@Global()`, so its provider
for the token shadowed the one declared in `rate-limit.module.ts`. Every request
kept counting into the in-memory store while the Redis implementation sat
unused — nothing failed, nothing logged, and the limits still worked, on the
wrong store. `rate-limit.wiring.spec.ts` exists to assert which implementation
the token actually resolves to.

## The 429

```
HTTP/1.1 429 Too Many Requests
Retry-After: 3600
RateLimit-Limit: 3
RateLimit-Remaining: 0
RateLimit-Reset: 3600
```

```json
{ "success": false, "message": "Too many requests. Please try again later.", "statusCode": 429 }
```

The body names neither the rule that tripped, the limit, nor the caller — an
attacker would rather know all three. `RateLimit-*` headers are set on *every*
response, describing whichever counter is closest to its limit.

## Logging

One `WARN` per rejection, on the `RateLimit` context:

```
rate limit exceeded tier=signup rule=signup key=ip POST /auth/register retry_after=3600s
```

Metadata only. No key, no user id, no address, no email, no header, no body. The
kind of counter (`user` / `ip` / `ip-email`) is enough to tell which rule is
misconfigured.

## TODO

**Uploads are held in memory.** The byte quota is implemented
(`UploadQuotaService`, counted in Redis): by default one full batch per user per
hour (`MAX_BATCH_BYTES`, the file cap times the per-request cap), configurable
with `UPLOAD_MAX_BYTES_PER_WINDOW` and `UPLOAD_BYTE_WINDOW_SECONDS`. What is
still open is memory: uploads use multer `memoryStorage()`, so one accepted
request can hold a full batch (10 files × 50 MB) in RAM before anything checks
it. The fix is streaming uploads to storage, which is independent of rate
limiting and should not be mistaken for it.

**Both subsystems, one dependency.** Redis is now on the request path for every
route (the tiers) and every upload (the byte quota). It degrades rather than
fails, but it is a new thing that can be down, and the degraded mode is only
correct while one replica runs — two replicas with Redis unreachable are back to
multiplying every limit.

**`pending_registrations` is dead.** The table and its entity survive from an
abandoned OTP draft, keyed on a `student_id` column that has since been dropped
from `users`. Email verification was built as a link instead — see
`auth.service.ts` — so there is no code to guess and `attempts` protects
nothing. The table is safe to drop; nothing reads it.

**Emailed codes are rationed twice over.** Both flows — confirming an address
and resetting a password — now send a six-digit code rather than a link. A six-digit code has a million
possibilities, which is minutes of scripted guessing — so the defence is not the
size of the secret but the number of guesses allowed against it. Five wrong
answers burn the code in the database (`email_tokens.attempts`), and getting a
fresh one costs a `email-send` slot, of which there are three an hour per
address. The `email-code` tier sits on top to stop one address being worked on
from many angles at once, and one machine from working through many addresses.

**Sending mail is limited twice.** `email-send` bounds both the address being
targeted (3/hour) and the machine doing the asking (5/15min). The cost of a
loose limit here is not CPU — it is somebody else's inbox, and our sending
domain being the one reported for it. Redeeming a link is looser (`email-link`),
because the token is 32 bytes of CSPRNG and cannot be searched for.
