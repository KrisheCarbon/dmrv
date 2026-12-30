import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { canAccessWebPortal } from "@krishecarbon/shared";
import { fetchPortalProfile } from "@/lib/portalRole";
import { getPortalAccessToken } from "@/lib/portalToken";

import AdminShell from "@/components/AdminShell";
import SessionKeepAlive from "@/components/SessionKeepAlive";
import DmrvViewerGate from "@/components/DmrvViewerGate";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const token = await getPortalAccessToken();
  if (!token) redirect("/auth");

  const profile = await fetchPortalProfile();

  if (!profile || !canAccessWebPortal(profile.role)) {
    redirect("/auth");
  }

  const displayName = [profile.first_name, profile.last_name]
    .filter(Boolean)
    .join(" ");

  const initials =
    (profile.first_name?.[0] ?? "") + (profile.last_name?.[0] ?? "") ||
    profile.email?.[0]?.toUpperCase() ||
    "U";

  return (
    <>
      <SessionKeepAlive />
      <AdminShell
        role={profile.role}
        initials={initials.toUpperCase()}
        displayName={displayName}
      >
        <DmrvViewerGate role={profile.role} userId={profile.id}>
          {children}
        </DmrvViewerGate>
      </AdminShell>
    </>
  );
}
