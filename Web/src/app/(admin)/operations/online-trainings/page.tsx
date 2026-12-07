import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { backendQuery } from "@/lib/backendApi";
import { canManageOnlineTrainings, isDmrvViewer } from "@/lib/roles";
import { fetchPortalProfile } from "@/lib/portalRole";
import type { OnlineTrainingModule } from "@krishecarbon/shared";
import WatchCatalog from "./WatchCatalog";

export default async function OnlineTrainingsPage() {
  const profile = await fetchPortalProfile();
  const canManage = profile ? canManageOnlineTrainings(profile.role) : false;
  const readOnly = profile ? isDmrvViewer(profile.role) : false;
  const result = await backendQuery<OnlineTrainingModule[]>("/online-trainings");
  const modules = result.data ?? [];

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8">
      <PageHeader
        title="Online trainings"
        description="A module has a language and a name. Inside it, each video is a heading and a link. Watch them here, then mark each one complete."
      />

      {canManage ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <OptionCard
            href="/operations/online-trainings/manage"
            kicker="Manage"
            title="Modules and videos"
            body="Create a module, choose its language, and add or edit the video links."
          />
          <OptionCard
            href="/operations/online-trainings/stats"
            kicker="Stats"
            title="Who has finished"
            body="See every person, their total progress, and what is done in each module."
          />
        </div>
      ) : null}

      {result.error ? (
        <p className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {result.error}
        </p>
      ) : null}

      {!result.error && modules.length === 0 ? (
        <p className="text-sm text-text-secondary">
          {canManage
            ? "No modules yet. Start from Manage, choose a language, and add the video links."
            : "No modules have been published yet."}
        </p>
      ) : null}

      {!result.error && modules.length > 0 ? (
        <>
          {readOnly ? (
            <p className="text-sm text-text-secondary">
              You can watch these videos. Completion is recorded for people taking the training.
            </p>
          ) : null}
          <WatchCatalog modules={modules} />
        </>
      ) : null}
    </div>
  );
}

function OptionCard({
  href,
  kicker,
  title,
  body,
}: {
  href: string;
  kicker: string;
  title: string;
  body: string;
}) {
  return (
    <Link
      href={href}
      className="flex min-h-28 flex-col gap-1 rounded-2xl border border-[var(--border)] bg-white p-5 hover:border-brand-dark"
    >
      <p className="text-xs Smedium text-text-secondary">{kicker}</p>
      <p className="text-lg Smedium text-brand-dark">{title}</p>
      <p className="text-sm text-text-secondary">{body}</p>
    </Link>
  );
}
