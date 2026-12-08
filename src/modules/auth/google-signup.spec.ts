import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthService, GOOGLE_GMAIL_ONLY_MESSAGE } from './auth.service';
import type { User } from '../users/entities/user.entity';

/**
 * Google sign-in and the Gmail-only sign-up rule.
 *
 * A Google account may CREATE an account only if it is @gmail.com, the same
 * rule as register(). An account that already exists (linked by google_id, or
 * matching by email) keeps signing in whatever its domain: the rule is for new
 * sign-ups, not a lock-out.
 *
 * google-auth-library is replaced so no request leaves the process; the
 * payload each test wants is set in `idPayload`.
 */
let idPayload: Record<string, unknown> = {};

jest.mock('google-auth-library', () => ({
  OAuth2Client: class {
    getToken() {
      return Promise.resolve({ tokens: { id_token: 'id-token' } });
    }
    verifyIdToken() {
      return Promise.resolve({ getPayload: () => idPayload });
    }
  },
}));

const SECRET = 'secret-for-google-specs';

class FakeUsers {
  rows: User[] = [];
  private seq = 0;

  create(partial: Partial<User>): User {
    return { id: `user-${++this.seq}`, ...partial } as User;
  }
  save(row: User): Promise<User> {
    if (!this.rows.includes(row)) this.rows.push(row);
    return Promise.resolve(row);
  }
  findOne(options: { where: Partial<User> }): Promise<User | null> {
    const [[k, v]] = Object.entries(options.where);
    return Promise.resolve(
      this.rows.find(
        (r) => (r as unknown as Record<string, unknown>)[k] === v,
      ) ?? null,
    );
  }
  createQueryBuilder() {
    let email = '';
    const qb = {
      where: (_sql: string, params: { email: string }) => {
        email = params.email;
        return qb;
      },
      getOne: () =>
        Promise.resolve(
          this.rows.find((r) => r.email.toLowerCase() === email) ?? null,
        ),
    };
    return qb;
  }
}

describe('Google sign-in: Gmail-only sign-up', () => {
  let users: FakeUsers;
  let service: AuthService;

  beforeEach(() => {
    users = new FakeUsers();
    const config = {
      get: (key: string) =>
        key.startsWith('GOOGLE_') ? `test-${key}` : undefined,
      getOrThrow: (key: string) =>
        key.endsWith('_EXPIRATION_IN')
          ? '7d'
          : key.startsWith('GOOGLE_')
            ? `test-${key}`
            : SECRET,
    } as unknown as ConfigService;

    service = new AuthService(
      users as unknown as never,
      {
        create: (p: object) => p,
        save: (r: object) => Promise.resolve(r),
      } as never,
      {} as never,
      new JwtService({ secret: SECRET }),
      config,
      {} as never,
      {
        loginSucceeded: () => undefined,
        loginFailed: () => undefined,
      } as never,
      { activeBan: () => Promise.resolve(null) } as never,
    );
  });

  const google = (email: string, sub = 'google-sub-1') => {
    idPayload = {
      sub,
      email,
      email_verified: true,
      given_name: 'Sok',
      family_name: 'Dara',
    };
  };

  it('creates an account for a new @gmail.com Google account', async () => {
    google('Dara.Sok@Gmail.com');

    const { refreshToken } = await service.completeGoogleLogin('code');

    expect(refreshToken).toBeTruthy();
    expect(users.rows).toHaveLength(1);
    expect(users.rows[0]).toMatchObject({
      email: 'dara.sok@gmail.com',
      google_id: 'google-sub-1',
    });
  });

  it('refuses to create an account for a Google account outside Gmail', async () => {
    google('dara@itc.edu.kh');

    const attempt = service.completeGoogleLogin('code');

    await expect(attempt).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(attempt).rejects.toThrow(GOOGLE_GMAIL_ONLY_MESSAGE);
    expect(users.rows).toHaveLength(0);
  });

  it('still signs in an existing account outside Gmail that is already linked', async () => {
    users.rows.push(
      users.create({ email: 'dara@itc.edu.kh', google_id: 'google-sub-1' }),
    );
    google('dara@itc.edu.kh');

    await expect(service.completeGoogleLogin('code')).resolves.toHaveProperty(
      'refreshToken',
    );
    expect(users.rows).toHaveLength(1);
  });

  it('still links and signs in an existing password account outside Gmail', async () => {
    users.rows.push(users.create({ email: 'admin@itc.edu.kh' }));
    google('admin@itc.edu.kh', 'google-sub-2');

    await service.completeGoogleLogin('code');

    expect(users.rows).toHaveLength(1);
    expect(users.rows[0].google_id).toBe('google-sub-2');
  });
});
