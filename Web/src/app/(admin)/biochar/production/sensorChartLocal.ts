import { isSensorChartCache, type SensorChartCache } from "./sensorChartCache";

function storageKey(batchId: string) {
  return `krishe-sensor-chart:${batchId}`;
}

export function readLocalChartCache(batchId: string): SensorChartCache | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(batchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isSensorChartCache(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLocalChartCache(batchId: string, cache: SensorChartCache) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(batchId), JSON.stringify(cache));
  } catch {
    // Quota or private mode. The database copy is the shared store.
  }
}
