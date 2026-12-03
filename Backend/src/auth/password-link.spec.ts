import { assertPasswordStrength, readPasswordLink, signPasswordLink } from './password-link';

const secret = 'test-secret';

describe('password links', () => {
  it('round-trips a setup link', () => {
    const token = signPasswordLink(
      {
        sub: 'user-1',
        email: 'person@example.com',
        purpose: 'setup',
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      secret,
    );

    expect(readPasswordLink(token, secret)).toMatchObject({
      sub: 'user-1',
      email: 'person@example.com',
      purpose: 'setup',
    });
  });

  it('rejects a tampered link and an expired link', () => {
    const token = signPasswordLink(
      {
        sub: 'user-1',
        email: 'person@example.com',
        purpose: 'reset',
        exp: Math.floor(Date.now() / 1000) + 60,
      },
      secret,
    );
    expect(() => readPasswordLink(`${token}x`, secret)).toThrow(/invalid or has expired/);

    const expired = signPasswordLink(
      {
        sub: 'user-1',
        email: 'person@example.com',
        purpose: 'setup',
        exp: Math.floor(Date.now() / 1000) - 10,
      },
      secret,
    );
    expect(() => readPasswordLink(expired, secret)).toThrow(/has expired/);
  });

  it('requires a mixed password', () => {
    expect(() => assertPasswordStrength('short')).toThrow(/at least 8/);
    expect(() => assertPasswordStrength('alllowercase1!')).toThrow(/at least 8/);
    expect(assertPasswordStrength('ValidPass1!')).toBeUndefined();
  });
});
