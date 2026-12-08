import {
  BadRequestException,
  ConsoleLogger,
  Controller,
  Get,
  INestApplication,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DevAlertService } from '../alerts/dev-alert.service';
import { RedactingLogger } from '../logging/redacting.logger';
import { AllExceptionsFilter } from './all-exceptions.filter';

/**
 * What a client sees when something breaks, and what the log keeps.
 *
 * An unexpected error is a generic 500: its message can carry a SQL fragment,
 * a file path or a credential, and none of that belongs in a response. The
 * detail goes to the log, redacted, and to the developer alert. A deliberate
 * HttpException keeps its own status and message, logged at WARN.
 *
 * The app logger is RedactingLogger, as in main.ts, and the assertions read
 * what reaches the console underneath it. That covers both lines a 500
 * produces: the filter's own, and the one Nest's BaseExceptionFilter writes
 * under "ExceptionsHandler" with the raw message.
 */
@Controller('boom')
class BoomController {
  @Get('crash')
  crash() {
    throw new Error(
      'insert into users failed: password=hunter2 at /app/src/x.ts',
    );
  }

  @Get('bad')
  bad() {
    throw new BadRequestException('Unknown staged file');
  }
}

describe('AllExceptionsFilter', () => {
  let app: INestApplication<App>;
  const serverError = jest.fn();
  let error: jest.SpyInstance;
  let warn: jest.SpyInstance;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BoomController],
      providers: [
        { provide: DevAlertService, useValue: { serverError } },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: new RedactingLogger() });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    serverError.mockClear();
    error = jest
      .spyOn(ConsoleLogger.prototype, 'error')
      .mockImplementation(() => {});
    warn = jest
      .spyOn(ConsoleLogger.prototype, 'warn')
      .mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('answers an unexpected error with a generic 500 and no internals', async () => {
    const res = await request(app.getHttpServer())
      .get('/boom/crash')
      .expect(500);

    const body = JSON.stringify(res.body);
    expect(res.body).toMatchObject({ statusCode: 500 });
    expect(body).not.toContain('hunter2');
    expect(body).not.toContain('insert into users');
    expect(body).not.toContain('/app/src');
  });

  it('logs the 500 redacted and raises a developer alert', async () => {
    await request(app.getHttpServer()).get('/boom/crash').expect(500);

    expect(error).toHaveBeenCalled();
    const logged = (error.mock.calls as unknown[][])
      .flat()
      .map((v) => (v instanceof Error ? `${v.message} ${v.stack}` : String(v)))
      .join(' ');
    expect(logged).toContain('GET /boom/crash → 500');
    expect(logged).not.toContain('hunter2');
    expect(serverError).toHaveBeenCalledWith(
      'GET',
      '/boom/crash',
      500,
      expect.any(String),
      undefined,
      expect.anything(),
    );
  });

  it('keeps a deliberate HttpException as it is, logged at WARN with no alert', async () => {
    const res = await request(app.getHttpServer()).get('/boom/bad').expect(400);

    expect(res.body).toMatchObject({ message: 'Unknown staged file' });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('GET /boom/bad → 400'),
      'HTTP',
    );
    expect(serverError).not.toHaveBeenCalled();
  });
});
