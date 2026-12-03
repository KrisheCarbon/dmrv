import { createHmac, timingSafeEqual } from 'node:crypto';

export type PasswordLinkPurpose = 'setup' | 'reset';

export interface PasswordLinkPayload {
  sub: string;
  email: string;
  purpose: PasswordLinkPurpose;
  exp: number;
}

export class PasswordLinkError extends Error {
  constructor(message: string) {
    super(message);
  }
}

const INVALID = 'This link is invalid or has expired. Ask your admin to send a new one.';
const EXPIRED = 'This link has expired. Ask your admin to send a new one.';

export function assertPasswordStrength(password: string): void {
  if (
    password.length < 8 ||
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    throw new Error(
      'Password must be at least 8 characters and include upper and lower case, a number, and a symbol.',
    );
  }
}

export function signPasswordLink(payload: PasswordLinkPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function readPasswordLink(token: string, secret: string): PasswordLinkPayload {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra) throw new PasswordLinkError(INVALID);

  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const actualBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new PasswordLinkError(INVALID);
  }

  let payload: PasswordLinkPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as PasswordLinkPayload;
  } catch {
    throw new PasswordLinkError(INVALID);
  }

  if (
    !payload ||
    typeof payload.sub !== 'string' ||
    typeof payload.email !== 'string' ||
    (payload.purpose !== 'setup' && payload.purpose !== 'reset') ||
    typeof payload.exp !== 'number'
  ) {
    throw new PasswordLinkError(INVALID);
  }

  if (payload.exp * 1000 <= Date.now()) throw new PasswordLinkError(EXPIRED);
  return payload;
}
