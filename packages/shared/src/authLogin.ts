export const KRISHECARBON_OTP_DOMAIN = "krishecarbon.com";

/**
 * Auth identities are email-based. A phone-only account gets an address on
 * this domain so sign-in can look the mobile number up. It is not an inbox.
 */
export const PHONE_LOGIN_EMAIL_DOMAIN = "phone.krishecarbon.invalid";

/** Digits in an email sign-in code. */
export const EMAIL_OTP_LENGTH = 6;

export const OTP_EMAIL_REQUIRED_ERROR =
  "This account has no email inbox. Sign in with your password.";

export const INVALID_LOGIN_IDENTIFIER_ERROR =
  "Enter a valid email address or 10-digit mobile number.";

export const PHONE_LOGIN_NOT_FOUND_ERROR =
  "No account found for that mobile number.";

/** Shown for unknown, disabled, and pending-signup accounts. */
export const SIGN_IN_NOT_ALLOWED_ERROR =
  "This account cannot sign in. Contact your admin.";

/** Only an active, registered account may receive a code or a session. */
export function canSignIn(status: string | null | undefined): boolean {
  return status === "active";
}

export type LoginIdentifier =
  | { kind: "email"; email: string }
  | { kind: "phone"; phone: string }
  | { kind: "invalid" };

/** Last 10 digits of an Indian mobile, stripping +91 / 91 / leading 0. */
export function toLocalIndianMobile(
  mobile: string | undefined | null,
): string {
  const digits = String(mobile || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function isIndianMobileLogin(mobile: string | undefined | null): boolean {
  return /^[6-9]\d{9}$/.test(toLocalIndianMobile(mobile));
}

export function phoneLoginEmail(localPhone: string): string {
  return `${toLocalIndianMobile(localPhone)}@${PHONE_LOGIN_EMAIL_DOMAIN}`;
}

export function isPhoneLoginEmail(email: string | undefined | null): boolean {
  return String(email || "")
    .trim()
    .toLowerCase()
    .endsWith(`@${PHONE_LOGIN_EMAIL_DOMAIN}`);
}

/** A real inbox, or null when the account signs in with a mobile number only. */
export function contactEmail(email: string | undefined | null): string | null {
  const value = String(email || "").trim();
  if (!value || isPhoneLoginEmail(value)) return null;
  return value;
}

export function isKrishecarbonEmail(email: string | undefined | null): boolean {
  const normalized = String(email || "").trim().toLowerCase();
  return normalized.endsWith(`@${KRISHECARBON_OTP_DOMAIN}`);
}

export function parseLoginIdentifier(raw: string | undefined | null): LoginIdentifier {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return { kind: "invalid" };

  if (trimmed.includes("@")) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return { kind: "email", email: trimmed.toLowerCase() };
    }
    return { kind: "invalid" };
  }

  const phone = toLocalIndianMobile(trimmed);
  if (/^[6-9]\d{9}$/.test(phone)) {
    return { kind: "phone", phone };
  }

  return { kind: "invalid" };
}

export function findLoginEmailForPhone(
  users: Array<{
    email?: string | null;
    phone?: string | null;
    status?: string | null;
  }>,
  phone: string,
): string | null {
  const local = toLocalIndianMobile(phone);
  if (!/^[6-9]\d{9}$/.test(local)) return null;

  const matches = users.filter(
    (user) =>
      canSignIn(user.status) &&
      user.phone &&
      user.email &&
      toLocalIndianMobile(user.phone) === local,
  );

  if (matches.length !== 1) return null;
  return matches[0].email ?? null;
}

/** Sign-in stays on the device for this long, and is cleared on logout. */
export const AUTH_SESSION_MS = 48 * 60 * 60 * 1000;

export const AUTH_SESSION_SECONDS = AUTH_SESSION_MS / 1000;

export function isAuthSessionCurrent(startedAt: number, now = Date.now()): boolean {
  return Number.isFinite(startedAt) && startedAt > 0 && now < startedAt + AUTH_SESSION_MS;
}

export function authSessionRemainingSeconds(startedAt: number, now = Date.now()): number {
  if (!isAuthSessionCurrent(startedAt, now)) return 0;
  return Math.floor((startedAt + AUTH_SESSION_MS - now) / 1000);
}
