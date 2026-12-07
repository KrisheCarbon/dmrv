import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { backendQuery } from "@/lib/backendApi";
import type { OnlineTrainingStats } from "@krishecarbon/shared";
import { requireOnlineTrainingManager } from "../access";
import StatsTable from "./StatsTable";

export default async function OnlineTrainingStatsPage() {
  await requireOnlineTrainingManager();
  const result = await backendQuery<OnlineTrainingStats>("/online-trainings/stats");
  const stats = result.data;
  const people = stats?.people ?? [];
  const finished = people.filter(
    (person) => person.videos_total > 0 && person.videos_completed === person.videos_total,
  ).length;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <Link href="/operations/online-trainings" className="text-sm Smedium text-brand-dark">
        Online trainings
      </Link>
      <PageHeader
        title="Training progress"
        description="Total progress counts every published video, recorded when someone watches in this portal. Open a person to see which modules are done."
      />

      {result.error ? (
        <p className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {result.error}
        </p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Summary label="Modules" value={String(stats?.modules_total ?? 0)} />
            <Summary label="Videos" value={String(stats?.videos_total ?? 0)} />
            <Summary
              label="Finished all videos"
              value={`${finished} of ${people.length}`}
            />
          </div>
          <StatsTable people={people} />
        </>
      )}
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <article className="rounded-2xl border border-[var(--border)] bg-white p-4">
      <p className="text-sm text-text-secondary">{label}</p>
      <p className="text-lg Smedium text-brand-dark">{value}</p>
    </article>
  );
}
