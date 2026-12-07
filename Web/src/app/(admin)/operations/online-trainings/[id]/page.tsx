import { notFound } from "next/navigation";
import { backendQuery } from "@/lib/backendApi";
import { canManageOnlineTrainings, isDmrvViewer } from "@/lib/roles";
import { fetchPortalProfile } from "@/lib/portalRole";
import type { OnlineTrainingModule } from "@krishecarbon/shared";
import ModuleWatch from "./ModuleWatch";

export default async function OnlineTrainingModulePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await fetchPortalProfile();
  const result = await backendQuery<OnlineTrainingModule>(`/online-trainings/${id}`);

  if (result.error && /not found/i.test(result.error)) notFound();

  if (result.error || !result.data) {
    return (
      <p className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
        {result.error ?? "Could not open this module."}
      </p>
    );
  }

  return (
    <ModuleWatch
      key={result.data.id}
      module={result.data}
      canManage={profile ? canManageOnlineTrainings(profile.role) : false}
      canRecord={profile ? !isDmrvViewer(profile.role) : false}
    />
  );
}
