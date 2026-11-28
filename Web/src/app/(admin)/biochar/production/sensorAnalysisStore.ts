"use server";

import { serverData } from "@/lib/awsData";
import { isSensorAnalysis, type SensorAnalysis } from "./sensorAnalysis";

const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reject(error: { message: string } | null): void {
  if (error) throw new Error(`Sensor analysis was not saved (${error.message}).`);
}

export async function readSensorAnalysis(batchId: string): Promise<SensorAnalysis | null> {
  if (!BATCH_ID.test(batchId)) return null;
  const db = await serverData();
  const { data, error } = await db
    .from("pyrolysis_sensor_analyses")
    .select("analysis")
    .eq("batch_id", batchId)
    .maybeSingle();
  reject(error);
  return isSensorAnalysis(data?.analysis) ? data.analysis : null;
}

/** Keeps the saved copy. An older analysis is replaced once with the current slope rule. */
export async function storeSensorAnalysis(
  batchId: string,
  analysis: SensorAnalysis,
): Promise<SensorAnalysis> {
  if (!BATCH_ID.test(batchId)) throw new Error("This production entry has no id.");
  if (!isSensorAnalysis(analysis)) throw new Error("The curve analysis is incomplete.");
  const existing = await readSensorAnalysis(batchId);
  if (existing) return existing;

  const db = await serverData();
  const { data: rows, error: lookupError } = await db
    .from("pyrolysis_sensor_analyses")
    .select("batch_id")
    .eq("batch_id", batchId);
  reject(lookupError);

  if (Array.isArray(rows) && rows.length > 0) {
    const { error } = await db
      .from("pyrolysis_sensor_analyses")
      .update({ analysis })
      .eq("batch_id", batchId);
    reject(error);
  } else {
    const { error } = await db.from("pyrolysis_sensor_analyses").upsert(
      { batch_id: batchId, analysis },
      { onConflict: "batch_id", ignoreDuplicates: true },
    );
    reject(error);
  }

  await db
    .from("rainbow_pyrolysis_batches")
    .update({ sensor_analysis: analysis })
    .eq("id", batchId);
  await db
    .from("csi_pyrolysis_batches")
    .update({ sensor_analysis: analysis })
    .eq("id", batchId);

  return (await readSensorAnalysis(batchId)) ?? analysis;
}
