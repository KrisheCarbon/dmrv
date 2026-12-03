import { getBackendUrl } from "@/lib/env";

/**
 * True when this email may start sign-in.
 * A 404 means the API has not picked up the pre-check yet; the token is
 * still checked against /auth/me before a session is stored.
 */
export async function accountCanSignIn(email: string): Promise<boolean> {
  try {
    const response = await fetch(`${getBackendUrl()}/auth/sign-in-allowed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
      cache: "no-store",
    });
    if (response.status === 404) return true;
    if (!response.ok) return false;
    const body = (await response.json().catch(() => null)) as { allowed?: boolean } | null;
    return body?.allowed === true;
  } catch {
    return false;
  }
}

/** The issued Cognito token belongs to a registered, active user. */
export async function sessionIsActive(idToken: string): Promise<boolean> {
  try {
    const response = await fetch(`${getBackendUrl()}/auth/me`, {
      headers: { Authorization: `Bearer ${idToken}` },
      cache: "no-store",
    });
    if (!response.ok) return false;
    const body = (await response.json().catch(() => null)) as { status?: string } | null;
    return body?.status === "active";
  } catch {
    return false;
  }
}
