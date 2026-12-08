import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Repository } from 'typeorm';
import { DevAlertService } from '../../common/alerts/dev-alert.service';
import { RATE_LIMIT_TIERS } from '../../common/rate-limit/rate-limit.config';
import type { User } from '../users/entities/user.entity';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import type { Feedback } from './entities/feedback.entity';
import { FeedbackService } from './feedback.service';

/**
 * The feedback page: what the API accepts, that the row is saved before the
 * alert, and that the alert lands in the feedback topic and nowhere else.
 */
async function messagesFor(body: object): Promise<string[]> {
  const errors = await validate(plainToInstance(CreateFeedbackDto, body));
  return errors.flatMap((e) => Object.values(e.constraints ?? {}));
}

describe('CreateFeedbackDto', () => {
  it.each(['bug', 'feature', 'other'])('accepts type %p', async (type) => {
    expect(
      await messagesFor({ type, message: 'The download button is broken.' }),
    ).toEqual([]);
  });

  it('refuses a type the form does not offer', async () => {
    expect(
      await messagesFor({ type: 'content', message: 'A long enough message' }),
    ).toContain('Choose bug, feature or other');
  });

  it('counts the message after trimming, so padding cannot pass', async () => {
    expect(
      await messagesFor({ type: 'bug', message: '   short           ' }),
    ).toContain('Feedback must be between 10 and 2000 characters');
  });

  it('refuses a message over 2000 characters', async () => {
    expect(
      await messagesFor({ type: 'other', message: 'x'.repeat(2001) }),
    ).toContain('Feedback must be between 10 and 2000 characters');
  });

  it('keeps the page URL short', async () => {
    const messages = await messagesFor({
      type: 'bug',
      message: 'Something broke here.',
      page_url: '/' + 'a'.repeat(600),
    });
    expect(messages.length).toBeGreaterThan(0);
  });
});

describe('feedback rate tier', () => {
  it('allows five per hour per account', () => {
    expect(RATE_LIMIT_TIERS.feedback).toEqual([
      { name: 'feedback', limit: 5, ttlMs: 60 * 60 * 1000, key: 'user' },
    ]);
  });
});

describe('FeedbackService', () => {
  it('saves the row, then sends the alert with the sender named', async () => {
    const order: string[] = [];
    const saved = {
      id: 'fb-1',
      user_id: 'u-1',
      type: 'bug',
      message: 'The download button does nothing.',
      page_url: '/books/1',
      created_at: new Date('2026-11-20T00:00:00Z'),
    } as Feedback;
    const feedbackRepo = {
      create: jest.fn((x: Partial<Feedback>) => x),
      save: jest.fn(() => {
        order.push('save');
        return Promise.resolve(saved);
      }),
    } as unknown as Repository<Feedback>;
    const usersRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'u-1',
        first_name: 'Sophea',
        last_name: 'Chan',
        email: 'sophea@gmail.com',
      }),
    } as unknown as Repository<User>;
    const feedbackAlert = jest.fn(() => order.push('alert'));
    const alerts = { feedback: feedbackAlert } as unknown as DevAlertService;

    const service = new FeedbackService(feedbackRepo, usersRepo, alerts);
    const result = await service.create('u-1', {
      type: 'bug',
      message: saved.message,
      page_url: '/books/1',
    });

    expect(result).toEqual({ id: 'fb-1', created_at: saved.created_at });
    expect(order).toEqual(['save', 'alert']);
    expect(feedbackAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'fb-1',
        type: 'bug',
        name: 'Sophea Chan',
        email: 'sophea@gmail.com',
        pageUrl: '/books/1',
      }),
      undefined,
    );
  });
});

describe('DevAlertService.feedback', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = realFetch;
  });

  function service(env: Record<string, string>) {
    const config = {
      get: (key: string) => env[key],
    } as unknown as ConfigService;
    return new DevAlertService(config);
  }

  function sentBody(): Record<string, unknown> {
    const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
    return JSON.parse(init.body) as Record<string, unknown>;
  }

  const base = {
    TELEGRAM_ALERT_BOT_TOKEN: 'token',
    TELEGRAM_DEVELOPER_CHAT_ID: '-1001',
  };

  const topics = {
    TELEGRAM_TOPIC_FEEDBACK_BUG: '11',
    TELEGRAM_TOPIC_FEEDBACK_FEATURE: '22',
    TELEGRAM_TOPIC_FEEDBACK_OTHER: '33',
  };

  it.each([
    ['bug', 11],
    ['feature', 22],
    ['other', 33],
  ] as const)('posts a %s report to its own topic', (type, thread) => {
    service({ ...base, ...topics }).feedback({
      id: `fb-${type}`,
      type,
      message: 'Something to tell you.',
    });
    expect(sentBody().message_thread_id).toBe(thread);
  });

  it('escapes the message', () => {
    service({ ...base, ...topics }).feedback({
      id: 'fb-1',
      type: 'feature',
      message: 'Add <dark> mode & more',
      name: 'Sophea Chan',
    });

    const body = sentBody();
    expect(body.text).toContain('Feature Idea');
    expect(body.text).toContain('Add &lt;dark&gt; mode &amp; more');
  });

  it('goes to General when no feedback topic is set', () => {
    service(base).feedback({
      id: 'fb-2',
      type: 'bug',
      message: 'Something is broken.',
    });
    expect(sentBody()).not.toHaveProperty('message_thread_id');
  });

  it('never folds two reports into one', () => {
    const alerts = service(base);
    alerts.feedback({ id: 'a', type: 'other', message: 'Same text here.' });
    alerts.feedback({ id: 'b', type: 'other', message: 'Same text here.' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
