"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ONLINE_TRAINING_LANGUAGES,
  ONLINE_TRAINING_VIDEO_LIMIT,
  type OnlineTrainingModule,
} from "@krishecarbon/shared";
import { deleteOnlineTraining, saveOnlineTraining } from "../actions";

interface DraftVideo {
  key: string;
  id?: string;
  heading: string;
  url: string;
}

const fieldClass =
  "min-h-12 w-full rounded-xl border border-[var(--border)] bg-white px-3 text-base text-brand-dark";

function draftFrom(module: OnlineTrainingModule | null): DraftVideo[] {
  if (!module || module.videos.length === 0) {
    return [{ key: "new-1", heading: "", url: "" }];
  }
  return module.videos.map((video) => ({
    key: video.id,
    id: video.id,
    heading: video.heading,
    url: video.url,
  }));
}

export default function ModuleEditor({ module }: { module: OnlineTrainingModule | null }) {
  const router = useRouter();
  const [language, setLanguage] = useState(module?.language ?? "en");
  const [name, setName] = useState(module?.name ?? "");
  const [videos, setVideos] = useState<DraftVideo[]>(() => draftFrom(module));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function updateVideo(key: string, patch: Partial<DraftVideo>) {
    setVideos((current) => current.map((video) => (video.key === key ? { ...video, ...patch } : video)));
  }

  function move(index: number, direction: -1 | 1) {
    const next = index + direction;
    if (next < 0 || next >= videos.length) return;
    setVideos((current) => {
      const copy = current.slice();
      const [item] = copy.splice(index, 1);
      copy.splice(next, 0, item);
      return copy;
    });
  }

  function addVideo() {
    if (videos.length >= ONLINE_TRAINING_VIDEO_LIMIT) return;
    setVideos((current) => [
      ...current,
      { key: `new-${Date.now()}`, heading: "", url: "" },
    ]);
  }

  function removeVideo(key: string) {
    setVideos((current) => {
      const next = current.filter((video) => video.key !== key);
      return next.length > 0 ? next : [{ key: "new-1", heading: "", url: "" }];
    });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const filled = videos.filter((video) => video.heading.trim() || video.url.trim());
    const incomplete = filled.find((video) => !video.heading.trim() || !video.url.trim());
    if (!name.trim()) {
      setError("Add a module name.");
      return;
    }
    if (incomplete) {
      setError(
        incomplete.heading.trim()
          ? "Add a link for every video that has a heading."
          : "Add a heading for every video that has a link.",
      );
      return;
    }
    setSaving(true);
    const result = await saveOnlineTraining({
      id: module?.id,
      language,
      name: name.trim(),
      videos: filled.map((video) => ({
        id: video.id,
        heading: video.heading.trim(),
        url: video.url.trim(),
      })),
    });
    setSaving(false);
    if (result.error || !result.module) {
      setError(result.error ?? "Could not save the module.");
      return;
    }
    router.push(`/operations/online-trainings/${result.module.id}`);
    router.refresh();
  }

  async function removeModule() {
    if (!module) return;
    setSaving(true);
    setError(null);
    const result = await deleteOnlineTraining(module.id);
    setSaving(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    router.push("/operations/online-trainings/manage");
    router.refresh();
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-6">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm Smedium text-brand-dark">Language</span>
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          className={fieldClass}
        >
          {ONLINE_TRAINING_LANGUAGES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-sm Smedium text-brand-dark">Module name</span>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={120}
          className={fieldClass}
          placeholder="Kiln safety"
        />
      </label>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm Smedium text-brand-dark">Videos</legend>
        <p className="text-sm text-text-secondary">
          Add a heading and a link for each video. YouTube links show the video photo and a player.
          Other links open from the module page.
        </p>
        {videos.map((video, index) => (
          <div
            key={video.key}
            className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-white p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm Smedium text-brand-dark">Video {index + 1}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label="Move video up"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  className="min-h-12 rounded-xl px-3 text-sm Smedium text-brand-dark disabled:opacity-40"
                >
                  Up
                </button>
                <button
                  type="button"
                  aria-label="Move video down"
                  disabled={index === videos.length - 1}
                  onClick={() => move(index, 1)}
                  className="min-h-12 rounded-xl px-3 text-sm Smedium text-brand-dark disabled:opacity-40"
                >
                  Down
                </button>
                <button
                  type="button"
                  onClick={() => removeVideo(video.key)}
                  className="min-h-12 rounded-xl px-3 text-sm Smedium text-status-error"
                >
                  Remove
                </button>
              </div>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm Smedium text-brand-dark">Heading</span>
              <input
                value={video.heading}
                onChange={(event) => updateVideo(video.key, { heading: event.target.value })}
                maxLength={160}
                className={fieldClass}
                placeholder="How to load the kiln"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm Smedium text-brand-dark">Link</span>
              <input
                value={video.url}
                onChange={(event) => updateVideo(video.key, { url: event.target.value })}
                inputMode="url"
                className={fieldClass}
                placeholder="https://"
              />
            </label>
          </div>
        ))}
        <button
          type="button"
          onClick={addVideo}
          disabled={videos.length >= ONLINE_TRAINING_VIDEO_LIMIT}
          className="min-h-12 self-start rounded-xl border border-[var(--border)] bg-white px-4 text-sm Smedium text-brand-dark disabled:opacity-60"
        >
          Add video
        </button>
      </fieldset>

      {error ? <p className="text-sm text-status-error">{error}</p> : null}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="min-h-14 rounded-xl bg-brand-dark px-6 text-base Smedium text-white disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save module"}
        </button>
        <Link
          href="/operations/online-trainings/manage"
          className="inline-flex min-h-12 items-center px-3 text-sm Smedium text-brand-dark"
        >
          Cancel
        </Link>
        {module && confirmDelete ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => void removeModule()}
            className="min-h-12 rounded-xl bg-status-error px-4 text-sm Smedium text-white disabled:opacity-60"
          >
            Delete this module
          </button>
        ) : null}
        {module && !confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="min-h-12 rounded-xl px-3 text-sm Smedium text-status-error"
          >
            Delete
          </button>
        ) : null}
      </div>
    </form>
  );
}
