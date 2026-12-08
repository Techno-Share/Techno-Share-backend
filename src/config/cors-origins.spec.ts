import { corsOrigins, frontendOrigin } from './cors-origins';

describe('corsOrigins', () => {
  it('falls back to the Vite dev server when unset or empty', () => {
    expect(corsOrigins(undefined)).toEqual(['http://localhost:5173']);
    expect(corsOrigins('')).toEqual(['http://localhost:5173']);
    expect(corsOrigins(' , ')).toEqual(['http://localhost:5173']);
  });

  it('splits a list and trims whitespace and trailing slashes', () => {
    expect(
      corsOrigins(' http://localhost:5173/ , http://127.0.0.1:5173 '),
    ).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173']);
  });

  it('uses the first origin as the frontend', () => {
    expect(frontendOrigin('http://a.test,http://b.test')).toBe('http://a.test');
    expect(frontendOrigin(undefined)).toBe('http://localhost:5173');
  });
});
