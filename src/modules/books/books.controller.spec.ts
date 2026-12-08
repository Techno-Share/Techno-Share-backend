import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { BooksController } from './books.controller';
import { BooksService } from './books.service';

/**
 * Route ids are validated before they reach the service.
 *
 * Without ParseUUIDPipe a malformed id went straight into a uuid column, and
 * Postgres's "invalid input syntax for type uuid" (22P02) surfaced as a 500
 * with an ERROR in the log. A bad id is the caller's mistake: it is a 400, and
 * the service is never called.
 */
describe('BooksController id validation', () => {
  let app: INestApplication<App>;
  const findOne = jest.fn().mockResolvedValue({ id: 'ok' });
  const getRequestDetail = jest.fn().mockResolvedValue({ id: 'ok' });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BooksController],
      providers: [
        { provide: BooksService, useValue: { findOne, getRequestDetail } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = { sub: 'user-1' };
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => jest.clearAllMocks());

  it('answers 400 for a malformed book id and never calls the service', async () => {
    await request(app.getHttpServer()).get('/books/not-a-uuid').expect(400);
    expect(findOne).not.toHaveBeenCalled();
  });

  it('answers 400 for a malformed request id', async () => {
    await request(app.getHttpServer())
      .get('/books/request/not-a-uuid')
      .expect(400);
    expect(getRequestDetail).not.toHaveBeenCalled();
  });

  it('passes a valid uuid through to the service', async () => {
    const id = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
    await request(app.getHttpServer()).get(`/books/${id}`).expect(200);
    expect(findOne).toHaveBeenCalledWith(id, 'user-1');
  });
});
