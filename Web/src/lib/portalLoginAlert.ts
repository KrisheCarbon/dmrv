import { canAccessWebPortal, contactEmail, formatRoleLabel } from "@krishecarbon/shared";
import { sendPortalLoginAlertEmail } from "@/lib/setupEmail";
import { loadActivePortalProfile } from "@/lib/signInGate";

export type PortalSignInMethod = "Password" | "Email code";

function displayName(profile: {
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}): string {
  const full = profile.full_name?.trim();
  if (full) return full;
  const joined = [profile.first_name, profile.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  return joined || "Unknown user";
}

function requestIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  return request.headers.get("x-real-ip")?.trim() || null;
}

/**
 * Emails the alert inbox after a successful web portal sign-in.
 * A failed email must never block the person from signing in.
 */
export async function notifyPortalLogin(
  idToken: string,
  input: { method: PortalSignInMethod; request: Request },
): Promise<void> {
  try {
    const profile = await loadActivePortalProfile(idToken);
    if (!profile?.role || !canAccessWebPortal(profile.role)) return;

    await sendPortalLoginAlertEmail({
      name: displayName(profile),
      email: contactEmail(profile.email),
      phone: profile.phone?.trim() || null,
      roleLabel: formatRoleLabel(profile.role),
      status: profile.status === "active" ? "Active" : profile.status || "Unknown",
      userId: profile.id?.trim() || null,
      method: input.method,
      ipAddress: requestIp(input.request),
      userAgent: input.request.headers.get("user-agent")?.trim() || null,
      signedInAt: new Date(),
    });
  } catch (error) {
    console.error(
      "Could not send the portal login email.",
      error instanceof Error ? error.message : error,
    );
  }
}
