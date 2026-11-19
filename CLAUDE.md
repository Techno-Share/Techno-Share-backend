# Techno Share backend

NestJS 11 API for Techno Share. TypeORM on PostgreSQL 16, S3-compatible storage
via `@aws-sdk/client-s3` (MinIO locally, S3 in production), Redis (ioredis),
Socket.IO with the Redis adapter. JWT access token plus a rotating refresh token
in an httpOnly cookie, with Google sign-in and email OTP. Node 20.

## Git

- This repository: `Techno-Share/Techno-Share-backend`. Branch from `develop`.
  `main` is the release branch; never commit to it directly.
- CI (`.github/workflows/ci.yml`) runs on pull requests and pushes to `develop`
  and `main`.
- Do not commit or push unless asked. Commit only the files your task changed.
- No commit message convention has been chosen yet. History mixes `fix:`,
  `add:` and unprefixed messages. Write a short, specific summary line.
- The working tree often holds uncommitted work that is not yours. Check
  `git status` first, never revert or reformat files outside your task, and
  never run `git checkout -- <file>`, `restore`, `reset`, `stash` or `clean`.

## Verify before reporting done

Run what CI runs and report the real output:

```bash
npm run lint:ci          # eslint, no autofix
npm run build            # nest build (type-checks)
npm test -- --ci         # jest unit tests
```

- Do not use `npm run lint` or `npm run format`. They autofix, which rewrites
  files outside your change.
- `npm run test:e2e` boots the whole `AppModule`, so it needs the local stack
  (`infrastructure/`) running. It is not part of CI.
- New or changed logic gets a `*.spec.ts` next to the code it tests.

## Layout

- `src/modules/<feature>/`: controller, service, module, `dto/`, `entities/`,
  sometimes `guards/`.
- `src/common/`: alerts, filters, interceptors, logging, rate limiting, Redis,
  security headers, Swagger, upload checks.
- `src/config/`: configuration, database options, env validation.
- `src/database/`: `migrations/`, `seeders/`, and `data-source.ts`, which exists
  only for the TypeORM CLI.
- `docs/`: file upload, rate limiting, security headers, developer alerts. Read
  the relevant one before changing that area.

## Security requirements

Do not weaken any of these. Ask before changing one.

- **The `documents` bucket is private.** Files are served only through
  presigned URLs minted after authorization. A public object makes a presigned
  link valid forever. `user-avatar`, `subject-cover`, `book-covers` and
  `department-logo` are public by design.
- **Uploads are not malware-scanned.** They are checked against magic bytes and
  container structure. Never describe a file as "scanned", "safe" or "clean".
  See `docs/file-upload.md`.
- **Authorization is opt-in.** There is no global auth guard. A route is public
  unless it uses `@UseGuards` (`JwtAuthGuard`, `AdminGuard`, `ReviewerGuard`).
  Every new route must make its access level explicit.
- **Input is whitelisted.** The global `ValidationPipe` uses `whitelist` and
  `forbidNonWhitelisted`. Every input goes through a class-validator DTO.
- **Proxy trust.** `trust proxy` comes from `TRUST_PROXY_HOPS` (exact hop
  count). Never set it to `true`. See `docs/rate-limiting.md`.
- **Rate limits and the upload byte quota** are counted in Redis when
  `REDIS_URL` is set, so they hold across replicas. `RateLimitGuard` is a global
  guard.
- **Logs are redacted** by `RedactingLogger`. Never log tokens, cookies,
  passwords, OTP codes or raw email addresses.
- **Secrets.** Never read, print or copy `.env` or `.env.prod`. `.env.prod`
  holds real production credentials. Required variables are listed in
  `src/config/validation.ts`.

## Conventions

- **Endpoints:** a guard (or a deliberate public decision), a DTO, Swagger
  decorators with a tag from `src/common/swagger/swagger.config.ts`, and Nest
  HTTP exceptions for errors (`AllExceptionsFilter` shapes the response). After
  changing a request or response shape, run `npm run openapi` and follow the
  cross-repository steps in the workspace `CLAUDE.md`.
- **Schema:** change it only with a new migration
  (`npm run migration:create -- src/database/migrations/DescribeTheChange`).
  Never edit an applied migration. Never enable `synchronize`. Migrations run
  at boot unless `MIGRATIONS_RUN=false`. With several replicas they must run
  once, as a separate step.
- **Config:** read values through `ConfigService`. Add new required variables
  to `src/config/validation.ts`.
- **Multiple replicas:** anything shared between requests goes through Redis.
  Emit real-time events through `NotificationsGateway`, which uses the Redis
  adapter. Jobs in `admin.scheduler.ts` run on every replica, so guard a job
  that must run once. Telegram polling (`TELEGRAM_USE_POLLING=true`) is for
  development only; production uses the webhook.
- **Comments:** the code carries long comments that explain *why*. Keep them,
  and update them when the behaviour they describe changes.

## Ask first

Before adding a dependency, writing a migration that drops or rewrites data,
changing auth, token handling, bucket policies or upload validation, or
changing any item under Security requirements.

## Known issue

`RateLimitGuard.resolveIp` keys on the socket address. Behind a load balancer,
every client then shares one bucket. It must use the proxy-derived address
(`req.ip`) before the AWS deployment goes live. See `docs/rate-limiting.md`.

## Local setup

Start the stack from `../infrastructure`. On a fresh database, run
`npm run seed` and promote the first admin with SQL. See `README.md`.
