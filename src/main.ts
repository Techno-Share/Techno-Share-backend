import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseTrustProxyHops, TRUST_PROXY_HOPS } from './config/trust-proxy';
import cookieParser from 'cookie-parser';
import { securityHeaders } from './common/security/helmet.config';
import { RedactingLogger } from './common/logging/redacting.logger';
import { setupSwagger } from './common/swagger/swagger.config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  /**
   * Every log line is scrubbed on its way out, not at the ~50 places that write
   * one. See RedactingLogger: a line is redacted because it is a line, rather
   * than because its author remembered to.
   */
  app.useLogger(new RedactingLogger());

  /**
   * How many proxies sit in front, counted from this process outwards.
   *
   * 0 unless TRUST_PROXY_HOPS says otherwise: the API is reached directly, so
   * `req.ip` is the socket address and X-Forwarded-For is ignored. Validated
   * at boot (validateEnv) as a non-negative integer; see config/trust-proxy.ts.
   *
   * If a reverse proxy is ever put in front, set the exact number of hops. One
   * too few attributes every request to the proxy and collapses all IP-keyed
   * limits into one bucket; one too many trusts an address the caller
   * supplied, and with the API reachable directly any hop at all does.
   *
   * Never `true`, even though it "works". `true` trusts the entire
   * X-Forwarded-For chain, so a caller can prepend a fresh address to every
   * request and give themselves an unlimited number of rate-limit buckets. See
   * docs/rate-limiting.md.
   */
  const trustProxyHops = parseTrustProxyHops(
    app.get(ConfigService).get<string>(TRUST_PROXY_HOPS),
  );
  app.set('trust proxy', trustProxyHops);
  new Logger('Bootstrap').log(
    `trust proxy: ${trustProxyHops} hop(s)` +
      (trustProxyHops === 0 ? ' (X-Forwarded-For ignored)' : ''),
  );

  /**
   * First in the chain, so the headers are on every response — including CORS
   * preflights and anything a guard rejects before a controller is reached.
   * See common/security/helmet.config.ts for what each one is for.
   */
  app.use(securityHeaders());

  app.use(cookieParser());
  app.enableCors({
    origin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(','),
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  /**
   * After the global ValidationPipe, so the documented schemas come from the
   * same DTO classes the pipe enforces.
   *
   * Served in every environment on purpose: this API is reachable only through
   * the tunnel and the load balancer, the document exposes no secrets, and a
   * reference that is absent in production is one nobody trusts. Set
   * SWAGGER_ENABLED=false to withhold it.
   */
  if (process.env.SWAGGER_ENABLED !== 'false') setupSwagger(app);

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
