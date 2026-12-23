"use server";

import { serverData } from "@/lib/awsData";
import { CHART_INTERVALS } from "./productionHardware";
import { isSensorChartCache, type SensorChartCache } from "./sensorChartCache";

const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function missingTable(message: string): boolean {
  const text = message.toLowerCase();
  return text.includes("pyrolysis_sensor_chart_series") && text.includes("does not exist");
}

export async function readSensorChartCache(batchId: string): Promise<SensorChartCache | null> {
  if (!BATCH_ID.test(batchId)) return null;
  try {
    const db = await serverData();
    const { data, error } = await db
      .from("pyrolysis_sensor_chart_series")
      .select("series")
      .eq("batch_id", batchId)
      .maybeSingle();
    if (error) {
      if (missingTable(error.message)) return null;
      throw new Error(`Saved kiln chart could not be read (${error.message}).`);
    }
    return isSensorChartCache(data?.series) ? data.series : null;
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (missingTable(message)) return null;
    throw err;
  }
}

/** Replaces the saved curve when the photo window, hardware, or port has changed. */
export async function storeSensorChartCache(
  batchId: string,
  cache: SensorChartCache,
): Promise<SensorChartCache> {
  if (!BATCH_ID.test(batchId)) throw new Error("This production entry has no id.");
  if (!isSensorChartCache(cache)) throw new Error("The kiln chart series is incomplete.");

  const existing = await readSensorChartCache(batchId);
  if (
    existing &&
    existing.hardware_id === cache.hardware_id &&
    (existing.port_id ?? null) === (cache.port_id ?? null) &&
    existing.window_from === cache.window_from &&
    existing.window_to === cache.window_to &&
    existing.reading_count === cache.reading_count &&
    CHART_INTERVALS.every((interval) => Boolean(existing.intervals[interval.id]?.length))
  ) {
    return existing;
  }

  const db = await serverData();
  const { data: rows, error: lookupError } = await db
    .from("pyrolysis_sensor_chart_series")
    .select("batch_id")
    .eq("batch_id", batchId);
  if (lookupError) {
    if (missingTable(lookupError.message)) return cache;
    throw new Error(`Saved kiln chart could not be read (${lookupError.message}).`);
  }

  if (Array.isArray(rows) && rows.length > 0) {
    const { error } = await db
      .from("pyrolysis_sensor_chart_series")
      .update({ series: cache, updated_at: new Date().toISOString() })
      .eq("batch_id", batchId);
    if (error) {
      if (missingTable(error.message)) return cache;
      throw new Error(`Saved kiln chart was not updated (${error.message}).`);
    }
  } else {
    const { error } = await db.from("pyrolysis_sensor_chart_series").upsert(
      { batch_id: batchId, series: cache },
      { onConflict: "batch_id" },
    );
    if (error) {
      if (missingTable(error.message)) return cache;
      throw new Error(`Saved kiln chart was not saved (${error.message}).`);
    }
  }

  return (await readSensorChartCache(batchId)) ?? cache;
}
