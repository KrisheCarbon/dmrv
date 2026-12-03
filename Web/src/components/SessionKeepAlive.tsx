"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ensureCognitoIdToken } from "@/lib/cognitoSession";

const REFRESH_EARLY_MS = 10 * 60 * 1000;

/** Replaces the ID token before it expires, using the stored 48-hour sign-in. */
export default function SessionKeepAlive() {
  const router = useRouter();

  useEffect(() => {
    let stopped = false;

    async function tick() {
      const token = await ensureCognitoIdToken(REFRESH_EARLY_MS);
      if (!stopped && !token) router.replace("/auth");
    }

    const id = window.setInterval(() => void tick(), 60_000);
    function onVisible() {
      if (document.visibilityState === "visible") void tick();
    }
    document.addEventListener("visibilitychange", onVisible);
    void tick();

    return () => {
      stopped = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router]);

  return null;
}
