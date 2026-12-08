/**
 * Who may create an account, and what a new password must look like.
 *
 * Applied where an account or a password is CREATED: registration, password
 * reset, and a Google sign-in that would create a new account. Login is
 * deliberately untouched, so accounts that predate these rules (another email
 * domain, an older password) keep signing in until their owner resets.
 *
 * The frontend enforces the same two rules in `src/utils/auth-rules.ts` so the
 * form can say which part failed. Change both together: a form that accepts
 * what the API refuses only moves the error further from the user.
 */

/** Only Gmail addresses can register. Case-insensitive, nothing after `.com`. */
export const GMAIL_PATTERN = /^[^\s@]+@gmail\.com$/i;

export const GMAIL_MESSAGE = 'Only @gmail.com addresses can register';

export function isGmailAddress(email: string | null | undefined): boolean {
  return GMAIL_PATTERN.test((email ?? '').trim());
}

/**
 * The 8-4 rule: at least 8 characters, with all four kinds of character:
 * a lowercase letter, an uppercase letter, a digit, and a symbol (anything that
 * is not an ASCII letter or digit).
 */
export const PASSWORD_PATTERN =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

export const PASSWORD_MESSAGE =
  'Password must be at least 8 characters and include an uppercase letter, a lowercase letter, a number and a symbol';

export const PASSWORD_RULE_DESCRIPTION =
  'At least 8 characters, with an uppercase letter, a lowercase letter, a number and a symbol.';
