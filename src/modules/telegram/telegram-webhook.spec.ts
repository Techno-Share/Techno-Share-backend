import { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import type { User } from '../users/entities/user.entity';
import type { TelegramLinkToken } from './entities/telegram-link-token.entity';
import { TelegramController } from './telegram.controller';
import { TelegramService } from './telegram.service';

/**
 * The Telegram webhook is public: Telegram cannot present a user token, so the
 * shared secret in `x-telegram-bot-api-secret-token` is the whole of its
 * authentication. An update without the right secret must never reach
 * handleUpdate, which can link a chat to an account.
 */
function service(secret?: string) {
  return new TelegramService(
    new ConfigService(
      secret === undefined ? {} : { TELEGRAM_WEBHOOK_SECRET: secret },
    ),
    {} as Repository<User>,
    {} as Repository<TelegramLinkToken>,
  );
}

describe('TelegramService.verifyWebhookSecret', () => {
  it('accepts only the exact configured secret', () => {
    const s = service('s3cret-value');

    expect(s.verifyWebhookSecret('s3cret-value')).toBe(true);
    expect(s.verifyWebhookSecret('s3cret-valuE')).toBe(false);
    expect(s.verifyWebhookSecret('s3cret')).toBe(false);
    expect(s.verifyWebhookSecret('s3cret-value-and-more')).toBe(false);
    expect(s.verifyWebhookSecret(undefined)).toBe(false);
    expect(s.verifyWebhookSecret('')).toBe(false);
  });

  it('accepts nothing when no secret is configured, not everything', () => {
    const s = service();

    expect(s.verifyWebhookSecret(undefined)).toBe(false);
    expect(s.verifyWebhookSecret('')).toBe(false);
    expect(s.verifyWebhookSecret('anything')).toBe(false);
  });
});

describe('TelegramController.webhook', () => {
  it('drops an update with the wrong secret without handling it, and still answers ok', async () => {
    const s = service('s3cret-value');
    const handleUpdate = jest.spyOn(s, 'handleUpdate').mockResolvedValue();
    const controller = new TelegramController(s);

    await expect(
      controller.webhook('wrong', { message: { text: '/start x' } }),
    ).resolves.toEqual({ ok: true });
    expect(handleUpdate).not.toHaveBeenCalled();
  });

  it('hands a correctly signed update to the service', async () => {
    const s = service('s3cret-value');
    const handleUpdate = jest.spyOn(s, 'handleUpdate').mockResolvedValue();
    const controller = new TelegramController(s);
    const update = { message: { text: '/start x' } };

    await controller.webhook('s3cret-value', update);
    expect(handleUpdate).toHaveBeenCalledWith(update);
  });
});
