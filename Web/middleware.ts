import { NextResponse, type NextRequest } from "next/server";
import { canAccessWebPortal } from "@krishecarbon/shared";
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
import { getBackendUrl } from "@/lib/env";

const PUBLIC_PREFIXES = [
  "/auth",
  "/onboarding",
  "/signup",
  "/forgot-password",
  "/reset-password",
];

type PortalSession = {
  idToken: string;
  refreshToken: string;
  sessionStartedAt: number;
  refreshed: boolean;
};

function isPublicRoute(pathname: string): boolean {
  return PUBLIC_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isAuthApi(pathname: string): boolean {
  return pathname === "/api/auth/cognito" || pathname.startsWith("/api/auth/cognito/");
}

export async function middleware(req: NextRequest) {
  const pathname = req.nextUrl.pathname;
  if (isPublicRoute(pathname) || isAuthApi(pathname)) {
    return NextResponse.next({ request: req });
  }

  const session = await resolveSession(req);
  if (session.status === "continue") {
    return cognitoGate(req, session.session);
  }

  const redirect = NextResponse.redirect(new URL("/auth", req.url));
  if (session.clear) clearAuthCookies(redirect);
  return redirect;
}

async function resolveSession(
  req: NextRequest,
): Promise<{ status: "continue"; session: PortalSession } | { status: "login"; clear: boolean }> {
  const idToken = req.cookies.get(COGNITO_ID_COOKIE)?.value;
  const refreshToken = req.cookies.get(COGNITO_REFRESH_COOKIE)?.value;
  const startedAt = readSessionStartedAt(req.cookies.get(COGNITO_SESSION_COOKIE)?.value);
  const tokenCurrent = isCognitoTokenCurrent(idToken);

  if (refreshToken && startedAt != null && !sessionIsCurrent(startedAt)) {
    return { status: "login", clear: true };
  }

  if (tokenCurrent && idToken && sessionIsCurrent(startedAt) && refreshToken) {
    return {
      status: "continue",
      session: {
        idToken,
        refreshToken,
        sessionStartedAt: startedAt,
        refreshed: false,
      },
    };
  }

  if (tokenCurrent && idToken && !refreshToken) {
    return {
      status: "continue",
      session: {
        idToken,
        refreshToken: "",
        sessionStartedAt: startedAt ?? Date.now(),
        refreshed: false,
      },
    };
  }

  if (!refreshToken || !sessionIsCurrent(startedAt)) {
    return { status: "login", clear: true };
  }

  try {
    const next = await refreshIdToken(refreshToken);
    return {
      status: "continue",
      session: {
        idToken: next.idToken,
        refreshToken: next.refreshToken,
        sessionStartedAt: startedAt,
        refreshed: true,
      },
    };
  } catch (error) {
    const rejected = error instanceof CognitoRequestError && error.status === 401;
    if (!rejected && tokenCurrent && idToken) {
      return {
        status: "continue",
        session: {
          idToken,
          refreshToken,
          sessionStartedAt: startedAt,
          refreshed: false,
        },
      };
    }
    return { status: "login", clear: rejected };
  }
}

function forwardSession(req: NextRequest, session: PortalSession): NextResponse {
  if (session.refreshed) {
    req.cookies.set(COGNITO_ID_COOKIE, session.idToken);
    req.cookies.set(COGNITO_REFRESH_COOKIE, session.refreshToken);
    req.cookies.set(COGNITO_SESSION_COOKIE, String(session.sessionStartedAt));
  }
  const response = NextResponse.next({ request: req });
  if (session.refreshed) writeAuthCookies(response, session);
  return response;
}

async function cognitoGate(req: NextRequest, session: PortalSession): Promise<NextResponse> {
  const response = forwardSession(req, session);
  const profile = await loadAccountWithToken(session.idToken);

  if (profile.kind === "unavailable") return response;

  if (profile.kind === "unauthorized") {
    const redirect = NextResponse.redirect(new URL("/auth", req.url));
    clearAuthCookies(redirect);
    return redirect;
  }

  if (profile.status === "pending_auth") {
    const redirect = NextResponse.redirect(new URL("/signup", req.url));
    if (session.refreshed) writeAuthCookies(redirect, session);
    return redirect;
  }

  if (profile.status === "disabled" || !canAccessWebPortal(profile.role)) {
    const url = new URL("/auth", req.url);
    if (profile.status !== "disabled") {
      url.searchParams.set("error", "unauthorized_role");
      url.searchParams.set("role", profile.role);
    }
    const redirect = NextResponse.redirect(url);
    clearAuthCookies(redirect);
    return redirect;
  }

  return response;
}

async function loadAccountWithToken(
  token: string,
): Promise<
  | { kind: "ok"; status: string; role: string }
  | { kind: "unauthorized" }
  | { kind: "unavailable" }
> {
  try {
    const response = await fetch(`${getBackendUrl()}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) return { kind: "unauthorized" };
    if (!response.ok) return { kind: "unavailable" };
    const body = (await response.json()) as { status?: string; role?: string };
    if (!body.status || !body.role) return { kind: "unauthorized" };
    return { kind: "ok", status: body.status, role: body.role };
  } catch {
    return { kind: "unavailable" };
  }
}

export const config = {
  matcher: ["/((?!_next|favicon.ico|icons|images|public).*)"],
};
