"use client";

import { useEffect, useState } from "react";
import { loadTeltonikaFeed, type TeltonikaFeed } from "./actions";
import TeltonikaView from "./TeltonikaView";

const POLL_MS = 5_000;

export default function TeltonikaTestingPage() {
  const [feed, setFeed] = useState<TeltonikaFeed | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    async function load() {
      let next: TeltonikaFeed | null = null;
      try {
        next = await loadTeltonikaFeed();
      } catch {
        next = { connected: true, age_seconds: null, readings: [], error: "Readings could not be loaded." };
      }
      if (cancelled) return;
      const latest = next;
      setFeed((current) =>
        latest.error && current?.readings.length ? { ...current, age_seconds: null, error: latest.error } : latest,
      );
      if (latest.connected) timer = window.setTimeout(() => void load(), POLL_MS);
    }

    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return <TeltonikaView feed={feed} />;
}
