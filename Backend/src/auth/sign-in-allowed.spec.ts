import { canSignIn, findLoginEmailForPhone } from '@krishecarbon/shared';

describe('sign-in eligibility', () => {
  it('allows only an active account', () => {
    expect(canSignIn('active')).toBe(true);
    expect(canSignIn('pending_auth')).toBe(false);
    expect(canSignIn('disabled')).toBe(false);
    expect(canSignIn(null)).toBe(false);
    expect(canSignIn(undefined)).toBe(false);
  });

  it('resolves a mobile login only for the one active account', () => {
    const users = [
      { email: 'pending@krishecarbon.com', phone: '9876543210', status: 'pending_auth' },
      { email: 'disabled@krishecarbon.com', phone: '9123456789', status: 'disabled' },
      { email: 'active@krishecarbon.com', phone: '9988776655', status: 'active' },
    ];

    expect(findLoginEmailForPhone(users, '9876543210')).toBeNull();
    expect(findLoginEmailForPhone(users, '9123456789')).toBeNull();
    expect(findLoginEmailForPhone(users, '9000000000')).toBeNull();
    expect(findLoginEmailForPhone(users, '9988776655')).toBe('active@krishecarbon.com');
  });
});
