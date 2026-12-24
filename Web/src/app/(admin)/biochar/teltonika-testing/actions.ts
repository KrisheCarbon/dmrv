"use server";

import { isDmrvViewer } from "@/lib/roles";
import { getPortalRole } from "@/lib/portalRole";

export interface TeltonikaReading {
  received_at: string;
  channels: (number | null)[];
  latitude: number | null;
  longitude: number | null;
  altitude_m: number | null;
  satellites: number | null;
  speed_kmh: number | null;
  gps_time: string | null;
}

export interface TeltonikaFeed {
  /** False until the bench server is linked with TELTONIKA_TEST_URL. */
  connected: boolean;
  age_seconds: number | null;
  readings: TeltonikaReading[];
  error: string | null;
}

/** The bench module reports this for a channel with no probe. */
const NO_PROBE_C = -500;
const TIMEOUT_MS = 8_000;

function numberOrNull(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toReading(row: unknown): TeltonikaReading | null {
  if (!Array.isArray(row) || typeof row[0] !== "string" || Number.isNaN(Date.parse(row[0]))) return null;
  return {
    received_at: row[0],
    channels: [1, 2, 3, 4].map((index) => {
      const value = numberOrNull(row[index]);
      return value === NO_PROBE_C ? null : value;
    }),
    latitude: numberOrNull(row[5]),
    longitude: numberOrNull(row[6]),
    altitude_m: numberOrNull(row[7]),
    satellites: numberOrNull(row[8]),
    speed_kmh: numberOrNull(row[9]),
    gps_time: typeof row[10] === "string" ? row[10] : null,
  };
}

/** Reads the bench server directly. Nothing here touches the production sensor tables. */
export async function loadTeltonikaFeed(): Promise<TeltonikaFeed> {
  const empty: TeltonikaFeed = { connected: false, age_seconds: null, readings: [], error: null };
  const role = await getPortalRole();
  if (!role || isDmrvViewer(role)) return { ...empty, error: "You do not have access to this page." };

  const url = process.env.TELTONIKA_TEST_URL?.trim().replace(/\/$/, "");
  if (!url) return empty;

  try {
    const token = process.env.TELTONIKA_TEST_TOKEN?.trim();
    const response = await fetch(`${url}/data`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const body = (await response.json()) as { rows?: unknown[]; age?: unknown };
    return {
      connected: true,
      age_seconds: numberOrNull(body.age),
      readings: (body.rows ?? []).flatMap((row) => toReading(row) ?? []),
      error: null,
    };
  } catch (err) {
    console.error("Teltonika test feed:", err);
    return { ...empty, connected: true, error: "The Teltonika test server did not answer." };
  }
}
