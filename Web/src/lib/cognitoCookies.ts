import { authSessionRemainingSeconds, isAuthSessionCurrent } from "@krishecarbon/shared";
import { NextResponse } from "next/server";
import { COGNITO_ID_COOKIE } from "@/lib/cognitoSession";

export const COGNITO_REFRESH_COOKIE = "kc_refresh_token";
export const COGNITO_SESSION_COOKIE = "kc_session_at";

type CookieTarget = {
  cookies: {
    set: (
      name: string,
      value: string,
      options: {
        path: string;
        maxAge: number;
        sameSite: "lax";
        httpOnly?: boolean;
        secure?: boolean;
      },
    ) => void;
  };
};

function cookieBase(maxAge: number, httpOnly: boolean) {
  return {
    path: "/",
    maxAge,
    sameSite: "lax" as const,
    httpOnly,
    secure: process.env.NODE_ENV === "production",
  };
}

export function readSessionStartedAt(value: string | undefined): number | null {
  if (!value) return null;
  const startedAt = Number(value);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
  return startedAt;
}

export function sessionIsCurrent(startedAt: number | null): startedAt is number {
  return startedAt != null && isAuthSessionCurrent(startedAt);
}

/** Stores the ID token, refresh token, and the original sign-in time for 48 hours. */
export function writeAuthCookies(
  response: CookieTarget,
  input: { idToken: string; refreshToken: string; sessionStartedAt: number },
): void {
  const maxAge = authSessionRemainingSeconds(input.sessionStartedAt);
  response.cookies.set(COGNITO_ID_COOKIE, input.idToken, cookieBase(maxAge, false));
  response.cookies.set(
    COGNITO_REFRESH_COOKIE,
    input.refreshToken,
    cookieBase(maxAge, true),
  );
  response.cookies.set(
    COGNITO_SESSION_COOKIE,
    String(input.sessionStartedAt),
    cookieBase(maxAge, true),
  );
}

export function attachPortalSession(
  response: CookieTarget,
  auth: { idToken: string; refreshToken?: string | null; expiresIn: number },
): void {
  if (auth.refreshToken) {
    writeAuthCookies(response, {
      idToken: auth.idToken,
      refreshToken: auth.refreshToken,
      sessionStartedAt: Date.now(),
    });
    return;
  }
  response.cookies.set(
    COGNITO_ID_COOKIE,
    auth.idToken,
    cookieBase(auth.expiresIn, false),
  );
}

export function clearAuthCookies(response: CookieTarget): void {
  response.cookies.set(COGNITO_ID_COOKIE, "", cookieBase(0, false));
  response.cookies.set(COGNITO_REFRESH_COOKIE, "", cookieBase(0, true));
  response.cookies.set(COGNITO_SESSION_COOKIE, "", cookieBase(0, true));
}

export function loginRedirect(url: URL, clear: boolean): NextResponse {
  const redirect = NextResponse.redirect(url);
  if (clear) clearAuthCookies(redirect);
  return redirect;
}
