import {
  INVALID_LOGIN_IDENTIFIER_ERROR,
  PHONE_LOGIN_NOT_FOUND_ERROR,
  SIGN_IN_NOT_ALLOWED_ERROR,
  parseLoginIdentifier,
} from "@krishecarbon/shared";
import { backendFetch, backendPublicFetch } from "./backendApi";
import { readStoredUser, signOut, type StoredAuthUser } from "./cognitoSession";

export async function resolvePasswordLoginEmail(identifier: string): Promise<string> {
  const parsed = parseLoginIdentifier(identifier);
  if (parsed.kind === "email") return parsed.email;
  if (parsed.kind !== "phone") {
    throw new Error(INVALID_LOGIN_IDENTIFIER_ERROR);
  }

  const result = await backendPublicFetch<{ email: string | null }>(
    "/auth/login-email",
    {
      method: "POST",
      body: JSON.stringify({ phone: parsed.phone }),
    },
  );

  if (!result?.email) {
    throw new Error(PHONE_LOGIN_NOT_FOUND_ERROR);
  }

  return result.email;
}

/** Blocks unknown, disabled, and pending-signup accounts before Cognito is called. */
export async function assertCanSignIn(email: string): Promise<void> {
  try {
    const result = await backendPublicFetch<{ allowed?: boolean }>(
      "/auth/sign-in-allowed",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      },
    );
    if (!result?.allowed) {
      throw new Error(SIGN_IN_NOT_ALLOWED_ERROR);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("Cannot POST") || /\(404\)/.test(message)) return;
    if (err instanceof Error && err.message === SIGN_IN_NOT_ALLOWED_ERROR) throw err;
    throw new Error(SIGN_IN_NOT_ALLOWED_ERROR);
  }
}

/** Cached session user. Works offline after a Cognito sign-in. */
export async function getStoredAuthUser(): Promise<StoredAuthUser | null> {
  return readStoredUser();
}

export async function assertActiveAccount(userId: string): Promise<boolean> {
  try {
    const profile = await backendFetch<{ id: string; status?: string }>("/auth/me");
    if (profile?.id === userId && profile.status === "active") return true;
    await signOut();
    return false;
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    const rejected =
      message.includes("cannot sign in") ||
      message.includes("User profile not found") ||
      message.includes("Invalid or expired session") ||
      /Request failed \(401\)/.test(message);
    if (rejected) {
      await signOut();
      return false;
    }
    // Keep an existing session when the phone is offline.
    return true;
  }
}
