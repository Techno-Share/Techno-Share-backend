import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { isGmailAddress, PASSWORD_PATTERN } from './auth-rules';
import { ResetPasswordDto } from './email-flows.dto';
import { LoginDto } from './login.dto';
import { RegisterDto } from './register.dto';

/**
 * The sign-up rules as the API enforces them: Gmail only, and the 8-4 password
 * rule (8+ characters with a lowercase letter, an uppercase letter, a digit and
 * a symbol). Login is pinned too, because these rules must NOT reach it: an
 * account created before them has to keep signing in.
 */
async function errorsFor<T extends object>(
  cls: new () => T,
  body: object,
  field: string,
): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, body));
  return errors
    .filter((e) => e.property === field)
    .flatMap((e) => Object.values(e.constraints ?? {}));
}

const validRegister = {
  first_name: 'Sophea',
  last_name: 'Chan',
  email: 'sophea.chan@gmail.com',
  password: 'Correct-Horse-9',
};

describe('isGmailAddress', () => {
  it.each(['a@gmail.com', 'A.B+tag@Gmail.COM', ' a@gmail.com '])(
    'accepts %p',
    (email) => expect(isGmailAddress(email)).toBe(true),
  );

  it.each([
    'a@itc.edu.kh',
    'a@googlemail.com',
    'a@gmail.com.kh',
    'a@mail.gmail.com',
    'a@gmail.co',
    'gmail.com',
    '',
    null,
    undefined,
  ])('rejects %p', (email) => expect(isGmailAddress(email)).toBe(false));
});

describe('the 8-4 password rule', () => {
  it.each(['Correct-Horse-9', 'Abcdef1!', 'Pässw0rd ok'])('accepts %p', (pw) =>
    expect(PASSWORD_PATTERN.test(pw)).toBe(true),
  );

  it.each([
    ['too short', 'Ab1!xyz'],
    ['no uppercase', 'correct-horse-9'],
    ['no lowercase', 'CORRECT-HORSE-9'],
    ['no digit', 'Correct-Horse-X'],
    ['no symbol', 'CorrectHorse9'],
  ])('rejects a password with %s', (_why, pw) =>
    expect(PASSWORD_PATTERN.test(pw)).toBe(false),
  );
});

describe('RegisterDto', () => {
  it('accepts a Gmail address and a password that meets the rule', async () => {
    const errors = await validate(plainToInstance(RegisterDto, validRegister));
    expect(errors).toHaveLength(0);
  });

  it('accepts a sign-up with no password: it is set after verifying', async () => {
    const { password: _omit, ...withoutPassword } = validRegister;
    const errors = await validate(
      plainToInstance(RegisterDto, withoutPassword),
    );
    expect(errors).toHaveLength(0);
  });

  it('refuses an address outside Gmail', async () => {
    expect(
      await errorsFor(
        RegisterDto,
        { ...validRegister, email: 'sophea@itc.edu.kh' },
        'email',
      ),
    ).toContain('Only @gmail.com addresses can register');
  });

  it('refuses a password that breaks the 8-4 rule', async () => {
    const messages = await errorsFor(
      RegisterDto,
      { ...validRegister, password: 'correcthorse' },
      'password',
    );
    expect(messages.join(' ')).toMatch(/uppercase letter/);
  });
});

describe('ResetPasswordDto', () => {
  const reset = {
    email: 'admin@itc.edu.kh',
    code: '482190',
    password: 'Correct-Horse-9',
  };

  it('lets an existing account on another domain reset, with a strong password', async () => {
    const errors = await validate(plainToInstance(ResetPasswordDto, reset));
    expect(errors).toHaveLength(0);
  });

  it('refuses a new password that breaks the rule', async () => {
    const messages = await errorsFor(
      ResetPasswordDto,
      { ...reset, password: 'password1' },
      'password',
    );
    expect(messages.join(' ')).toMatch(/symbol/);
  });
});

describe('LoginDto', () => {
  it('still accepts an older account: another domain, an old-style password', async () => {
    const errors = await validate(
      plainToInstance(LoginDto, {
        email: 'admin@itc.edu.kh',
        password: 'pass-word-1',
      }),
    );
    expect(errors).toHaveLength(0);
  });
});
