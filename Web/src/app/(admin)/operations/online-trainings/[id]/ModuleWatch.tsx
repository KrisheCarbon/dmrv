"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { parseVideoLink, videoStatusLabel, type OnlineTrainingModule, type OnlineTrainingVideo } from "@krishecarbon/shared";
import {
  markOnlineTrainingComplete,
  markOnlineTrainingIncomplete,
  markOnlineTrainingSeen,
} from "../actions";
import VideoPoster, { ProgressMeter } from "../VideoPoster";

export default function ModuleWatch({
  module,
  canManage,
  canRecord,
}: {
  module: OnlineTrainingModule;
  canManage: boolean;
  canRecord: boolean;
}) {
  const [videos, setVideos] = useState(module.videos);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const active = videos.find((video) => video.id === activeId) ?? null;

  useEffect(() => {
    if (!activeId) return;
    playerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [activeId]);
  const completed = videos.filter((video) => video.completed_at).length;
  const percent = videos.length === 0 ? 0 : Math.round((completed / videos.length) * 100);

  function apply(videoId: string, seenAt: string | null, completedAt: string | null) {
    setVideos((current) =>
      current.map((video) =>
        video.id === videoId ? { ...video, seen_at: seenAt, completed_at: completedAt } : video,
      ),
    );
  }

  async function openVideo(video: OnlineTrainingVideo) {
    setActiveId(video.id);
    setError(null);
    if (!canRecord || video.seen_at || video.completed_at) return;
    setBusy(true);
    const result = await markOnlineTrainingSeen(video.id);
    setBusy(false);
    if (result.error || !result.mark) {
      setError(result.error ?? "Could not record that you opened this video.");
      return;
    }
    apply(video.id, result.mark.seen_at, result.mark.completed_at);
  }

  async function complete(video: OnlineTrainingVideo, done: boolean) {
    setError(null);
    setBusy(true);
    const result = done
      ? await markOnlineTrainingComplete(video.id)
      : await markOnlineTrainingIncomplete(video.id);
    setBusy(false);
    if (result.error || !result.mark) {
      setError(result.error ?? "Could not update this video.");
      return;
    }
    apply(video.id, result.mark.seen_at, result.mark.completed_at);
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <Link href="/operations/online-trainings" className="text-sm Smedium text-brand-dark">
        All online trainings
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex max-w-2xl flex-col gap-1">
          <p className="text-xs Smedium text-text-secondary">{module.language_label}</p>
          <h1 className="text-2xl font-bold tracking-tight text-brand-dark">{module.name}</h1>
        </div>
        {canManage ? (
          <Link
            href={`/operations/online-trainings/manage/${module.id}`}
            className="inline-flex min-h-12 items-center rounded-xl border border-[var(--border)] bg-white px-4 text-sm Smedium text-brand-dark"
          >
            Edit module
          </Link>
        ) : null}
      </header>

      <ProgressMeter completed={completed} total={videos.length} percent={percent} />

      {videos.length === 0 ? (
        <p className="text-sm text-text-secondary">This module has no videos yet.</p>
      ) : null}

      {active ? (
        <div ref={playerRef}>
          <Player video={active} canRecord={canRecord} busy={busy} onComplete={complete} />
        </div>
      ) : null}
      {error ? <p className="text-sm text-status-error">{error}</p> : null}

      <ul className="grid gap-4 sm:grid-cols-2">
        {videos.map((video, index) => {
          const selected = video.id === activeId;
          const status = videoStatusLabel(Boolean(video.seen_at || video.completed_at), Boolean(video.completed_at));
          return (
            <li key={video.id}>
              <button
                type="button"
                onClick={() => void openVideo(video)}
                aria-pressed={selected}
                className={
                  selected
                    ? "flex h-full w-full flex-col overflow-hidden rounded-2xl border border-brand-dark bg-white text-left"
                    : "flex h-full w-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-white text-left"
                }
              >
                <VideoPoster url={video.url} heading={video.heading} />
                <span className="flex flex-col gap-1 p-4">
                  <span className="text-xs text-text-secondary">Video {index + 1}</span>
                  <span className="text-base Smedium text-brand-dark">{video.heading}</span>
                  <span className="text-sm text-brand-dark">{status}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Player({
  video,
  canRecord,
  busy,
  onComplete,
}: {
  video: OnlineTrainingVideo;
  canRecord: boolean;
  busy: boolean;
  onComplete: (video: OnlineTrainingVideo, done: boolean) => void;
}) {
  const parsed = parseVideoLink(video.url);
  const completed = Boolean(video.completed_at);

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-white p-4">
      <h2 className="text-lg Smedium text-brand-dark">{video.heading}</h2>
      {parsed.embedUrl ? (
        <iframe
          key={parsed.embedUrl}
          title={video.heading}
          src={parsed.embedUrl}
          className="aspect-video w-full rounded-xl bg-brand-dark"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
        />
      ) : parsed.kind === "file" ? (
        <video key={video.url} className="aspect-video w-full rounded-xl bg-brand-dark" controls src={video.url} />
      ) : (
        <VideoPoster url={video.url} heading={video.heading} />
      )}

      <div className="flex flex-wrap items-center gap-3">
        {!parsed.embedUrl ? (
          <a
            href={video.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-12 items-center rounded-xl border border-[var(--border)] bg-white px-4 text-sm Smedium text-brand-dark"
          >
            Open video link
          </a>
        ) : null}
        {canRecord && !completed ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onComplete(video, true)}
            className="min-h-14 rounded-xl bg-brand-dark px-6 text-base Smedium text-white disabled:opacity-60"
          >
            {busy ? "Saving…" : "Mark as complete"}
          </button>
        ) : null}
        {completed ? <p className="text-sm Smedium text-status-success">Completed</p> : null}
        {canRecord && completed ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onComplete(video, false)}
            className="min-h-12 rounded-xl px-3 text-sm Smedium text-brand-dark disabled:opacity-60"
          >
            Mark as not complete
          </button>
        ) : null}
        {!completed && (video.seen_at || video.completed_at) ? (
          <p className="text-sm text-text-secondary">Seen</p>
        ) : null}
      </div>
    </section>
  );
}
