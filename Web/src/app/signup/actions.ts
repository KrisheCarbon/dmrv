"use server";

import { getBackendUrl } from "@/lib/env";

function passwordError(password: string, confirm: string): string | null {
  if (password !== confirm) return "Those passwords don't match.";
  if (
    password.length < 8 ||
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    return "Use at least 8 characters, with upper and lower case, a number, and a symbol.";
  }
  return null;
}

/** Saves the password from a setup or reset link. The link is the only credential. */
export async function finishPasswordSetup(
  token: string,
  password: string,
  confirm: string,
): Promise<{ error?: string }> {
  const invalid = passwordError(password, confirm);
  if (invalid) return { error: invalid };
  if (!token.trim()) {
    return { error: "This link is invalid or has expired. Ask your admin to send a new one." };
  }

  let response: Response;
  try {
    response = await fetch(`${getBackendUrl()}/auth/password-setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
      cache: "no-store",
    });
  } catch {
    return { error: "Could not reach the server. Try again in a moment." };
  }

  if (response.ok) return {};

  const body = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
  const message = body?.message;
  return {
    error: Array.isArray(message)
      ? message.join(", ")
      : message || "Could not save the password.",
  };
}
