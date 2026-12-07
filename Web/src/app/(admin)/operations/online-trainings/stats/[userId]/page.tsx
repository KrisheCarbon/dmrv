import Link from "next/link";
import { notFound } from "next/navigation";
import { backendQuery } from "@/lib/backendApi";
import type { OnlineTrainingPersonDetail } from "@krishecarbon/shared";
import { requireOnlineTrainingManager } from "../../access";
import { ProgressMeter } from "../../VideoPoster";

export default async function OnlineTrainingPersonPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  await requireOnlineTrainingManager();
  const { userId } = await params;
  const result = await backendQuery<OnlineTrainingPersonDetail>(
    `/online-trainings/stats/${userId}`,
  );
  if (result.error && /not found/i.test(result.error)) notFound();
  if (result.error || !result.data) {
    return (
      <p className="text-sm text-status-error">{result.error ?? "Could not open this person."}</p>
    );
  }

  const person = result.data;
  const detail = [person.role_label, person.email].filter(Boolean).join(" · ");

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <Link href="/operations/online-trainings/stats" className="text-sm Smedium text-brand-dark">
        All progress
      </Link>
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-brand-dark">{person.full_name}</h1>
        {detail ? <p className="text-sm text-text-secondary">{detail}</p> : null}
      </header>

      <section className="flex flex-col gap-2 rounded-2xl border border-[var(--border)] bg-white p-4">
        <h2 className="text-lg Smedium text-brand-dark">Total progress</h2>
        <p className="text-sm text-brand-dark">
          {person.modules_total === 0
            ? "No videos have been published yet."
            : `${person.modules_completed} of ${person.modules_total} modules done · ${person.videos_seen} seen`}
        </p>
        <ProgressMeter
          completed={person.videos_completed}
          total={person.videos_total}
          percent={person.progress_percent}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg Smedium text-brand-dark">Each module</h2>
        {person.modules.length === 0 ? (
          <p className="text-sm text-text-secondary">No modules yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {person.modules.map((module) => (
              <li
                key={module.id}
                className="rounded-2xl border border-[var(--border)] bg-white p-4"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="text-xs Smedium text-text-secondary">{module.language_label}</p>
                    <h3 className="text-base Smedium text-brand-dark">{module.name}</h3>
                  </div>
                  <p className="text-sm Smedium text-brand-dark">{module.status_label}</p>
                </div>
                {module.videos.length === 0 ? null : (
                  <ul className="mt-3 flex flex-col">
                    {module.videos.map((video) => (
                      <li
                        key={video.id}
                        className="flex items-baseline justify-between gap-4 border-t border-[var(--border)] py-2.5"
                      >
                        <span className="text-sm text-brand-dark">{video.heading}</span>
                        <span className="flex-shrink-0 text-sm text-text-secondary">
                          {video.status_label}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
