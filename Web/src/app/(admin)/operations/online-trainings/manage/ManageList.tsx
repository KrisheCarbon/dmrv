"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { OnlineTrainingModule } from "@krishecarbon/shared";
import { deleteOnlineTraining } from "../actions";
import VideoPoster from "../VideoPoster";

export default function ManageList({ modules }: { modules: OnlineTrainingModule[] }) {
  const router = useRouter();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    setDeleting(true);
    setError(null);
    const result = await deleteOnlineTraining(id);
    setDeleting(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setConfirmId(null);
    router.refresh();
  }

  if (modules.length === 0) {
    return <p className="text-sm text-text-secondary">No modules yet.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <ul className="flex flex-col gap-3">
        {modules.map((module) => {
          const cover = module.videos[0];
          const confirming = confirmId === module.id;
          return (
            <li
              key={module.id}
              className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-white p-4 sm:flex-row"
            >
              <div className="w-full overflow-hidden rounded-xl sm:w-56 sm:flex-shrink-0">
                {cover ? (
                  <VideoPoster url={cover.url} heading={module.name} />
                ) : (
                  <div className="flex aspect-video items-end bg-brand-dark p-3">
                    <p className="text-sm Smedium text-white">{module.name}</p>
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <div>
                  <p className="text-xs Smedium text-text-secondary">{module.language_label}</p>
                  <h2 className="text-lg Smedium text-brand-dark">{module.name}</h2>
                  <p className="text-sm text-text-secondary">
                    {module.videos_total === 1 ? "1 video" : `${module.videos_total} videos`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  <Link
                    href={`/operations/online-trainings/${module.id}`}
                    className="inline-flex min-h-12 items-center rounded-xl border border-[var(--border)] bg-white px-4 text-sm Smedium text-brand-dark"
                  >
                    Open
                  </Link>
                  <Link
                    href={`/operations/online-trainings/manage/${module.id}`}
                    className="inline-flex min-h-12 items-center rounded-xl border border-[var(--border)] bg-white px-4 text-sm Smedium text-brand-dark"
                  >
                    Edit
                  </Link>
                  {confirming ? (
                    <>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void remove(module.id)}
                        className="min-h-12 rounded-xl bg-status-error px-4 text-sm Smedium text-white disabled:opacity-60"
                      >
                        {deleting ? "Deleting…" : "Delete this module"}
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => setConfirmId(null)}
                        className="min-h-12 rounded-xl px-3 text-sm Smedium text-brand-dark"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmId(module.id)}
                      className="min-h-12 rounded-xl px-3 text-sm Smedium text-status-error"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
