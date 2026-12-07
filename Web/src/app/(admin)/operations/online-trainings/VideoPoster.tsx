"use client";

import { useState } from "react";
import { parseVideoLink } from "@krishecarbon/shared";

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" className="ml-1 h-6 w-6" fill="currentColor" aria-hidden>
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}

export default function VideoPoster({ url, heading }: { url: string; heading: string }) {
  const parsed = parseVideoLink(url);
  const [failed, setFailed] = useState(false);
  const thumb = !failed ? parsed.thumbnailUrl : null;

  return (
    <div className="relative aspect-video overflow-hidden bg-brand-dark">
      {thumb ? (
        // Video posters come from the link host (for example YouTube), which is not in the image allow-list.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={thumb}
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="absolute inset-0 flex items-end p-4">
          <p className="line-clamp-3 text-base Smedium text-white">{heading}</p>
        </div>
      )}
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-dark text-white">
          <PlayIcon />
        </span>
      </span>
    </div>
  );
}

export function ProgressMeter({
  completed,
  total,
  percent,
}: {
  completed: number;
  total: number;
  percent: number;
}) {
  const label = total === 0 ? "No videos yet" : `${completed} of ${total} complete`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm text-brand-dark">{label}</p>
        {total > 0 ? <p className="text-sm Smedium text-brand-dark">{percent}%</p> : null}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-brand-surface" aria-hidden>
        <div
          className="h-full bg-brand-dark"
          style={{ width: `${total === 0 ? 0 : percent}%` }}
        />
      </div>
    </div>
  );
}
