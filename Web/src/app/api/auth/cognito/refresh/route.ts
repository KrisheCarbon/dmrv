import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { CognitoRequestError, refreshIdToken } from "@/lib/cognitoApi";
import {
  COGNITO_REFRESH_COOKIE,
  COGNITO_SESSION_COOKIE,
  clearAuthCookies,
  readSessionStartedAt,
  sessionIsCurrent,
  writeAuthCookies,
} from "@/lib/cognitoCookies";
import { COGNITO_ID_COOKIE, isCognitoTokenCurrent } from "@/lib/cognitoSession";

export async function POST() {
  const jar = await cookies();
  const refreshToken = jar.get(COGNITO_REFRESH_COOKIE)?.value;
  const startedAt = readSessionStartedAt(jar.get(COGNITO_SESSION_COOKIE)?.value);
  const idToken = jar.get(COGNITO_ID_COOKIE)?.value;
  if (!refreshToken || !sessionIsCurrent(startedAt)) {
    if (isCognitoTokenCurrent(idToken)) {
      return NextResponse.json({ ok: true });
    }
    const response = NextResponse.json({ message: "Sign in again." }, { status: 401 });
    clearAuthCookies(response);
    return response;
  }

  try {
    const next = await refreshIdToken(refreshToken);
    const response = NextResponse.json({ ok: true });
    writeAuthCookies(response, {
      idToken: next.idToken,
      refreshToken: next.refreshToken,
      sessionStartedAt: startedAt,
    });
    return response;
  } catch (error) {
    const rejected = error instanceof CognitoRequestError && error.status === 401;
    const response = NextResponse.json(
      { message: rejected ? "Sign in again." : "Could not refresh the session." },
      { status: rejected ? 401 : 503 },
    );
    if (rejected) clearAuthCookies(response);
    return response;
  }
}
