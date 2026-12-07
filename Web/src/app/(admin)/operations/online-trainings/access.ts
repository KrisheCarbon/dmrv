import { redirect } from "next/navigation";
import { canManageOnlineTrainings } from "@/lib/roles";
import { fetchPortalProfile } from "@/lib/portalRole";

export async function requireOnlineTrainingManager() {
  const profile = await fetchPortalProfile();
  if (!profile || !canManageOnlineTrainings(profile.role)) {
    redirect("/operations/online-trainings");
  }
  return profile;
}
