"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ONLINE_TRAINING_LANGUAGES, type OnlineTrainingModule } from "@krishecarbon/shared";
import VideoPoster, { ProgressMeter } from "./VideoPoster";

export default function WatchCatalog({ modules }: { modules: OnlineTrainingModule[] }) {
  const [language, setLanguage] = useState("all");
  const visible = useMemo(
    () => (language === "all" ? modules : modules.filter((item) => item.language === language)),
    [language, modules],
  );
  const languagesInUse = ONLINE_TRAINING_LANGUAGES.filter((item) =>
    modules.some((module) => module.language === item.code),
  );

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg Smedium text-brand-dark">Watch</h2>
        <p className="max-w-2xl text-sm text-text-secondary">
          Open a module, play each video, and mark it complete when you finish.
        </p>
      </div>

      {languagesInUse.length > 1 ? (
        <div className="flex flex-wrap gap-2.5">
          <LanguageChip
            label="All languages"
            selected={language === "all"}
            onClick={() => setLanguage("all")}
          />
          {languagesInUse.map((item) => (
            <LanguageChip
              key={item.code}
              label={item.label}
              selected={language === item.code}
              onClick={() => setLanguage(item.code)}
            />
          ))}
        </div>
      ) : null}

      {visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No modules in this language yet.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((module) => {
            const cover = module.videos[0];
            return (
              <li key={module.id}>
                <Link
                  href={`/operations/online-trainings/${module.id}`}
                  className="flex h-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-white hover:border-brand-dark"
                >
                  {cover ? (
                    <VideoPoster url={cover.url} heading={module.name} />
                  ) : (
                    <div className="flex aspect-video items-end bg-brand-dark p-4">
                      <p className="text-base Smedium text-white">{module.name}</p>
                    </div>
                  )}
                  <div className="flex flex-1 flex-col gap-3 p-4">
                    <div className="flex flex-col gap-1">
                      <p className="text-xs Smedium text-text-secondary">{module.language_label}</p>
                      <h3 className="text-base Smedium text-brand-dark">{module.name}</h3>
                      <p className="text-sm text-text-secondary">
                        {module.videos_total === 1 ? "1 video" : `${module.videos_total} videos`}
                      </p>
                    </div>
                    <ProgressMeter
                      completed={module.videos_completed}
                      total={module.videos_total}
                      percent={module.progress_percent}
                    />
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function LanguageChip({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={
        selected
          ? "min-h-12 rounded-full bg-brand-dark px-4 text-sm Smedium text-white"
          : "min-h-12 rounded-full border border-[var(--border)] bg-white px-4 text-sm Smedium text-brand-dark"
      }
    >
      {label}
    </button>
  );
}
