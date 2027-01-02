import { redirect } from "next/navigation";
import { fetchPortalProfile } from "@/lib/portalRole";
import { canRecoverFieldDevices } from "@krishecarbon/shared";
import type { ReactNode } from "react";

export default async function FieldPhonesLayout({ children }: { children: ReactNode }) {
  const profile = await fetchPortalProfile();

  if (!profile || !canRecoverFieldDevices(profile.role)) {
    redirect("/");
  }

  return children;
}
