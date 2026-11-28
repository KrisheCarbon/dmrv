"use server";

import { sensorDeviceCandidates } from "../production/productionHardware";
import {
  getLiveSensorReadings,
  listLiveSensors,
  type SensorReadingRow,
} from "../sensor-data/liveActions";

const LOOKBACK_MS = 2 * 60 * 60 * 1000;

export interface HardwareTestLoad {
  device_id: string | null;
  live: boolean;
  stored_count: number;
  last_at: string | null;
  window_from: string | null;
  window_to: string | null;
  readings: SensorReadingRow[];
  error: string | null;
}

const empty: HardwareTestLoad = {
  device_id: null,
  live: false,
  stored_count: 0,
  last_at: null,
  window_from: null,
  window_to: null,
  readings: [],
  error: null,
};

export async function loadHardwareTest(hardwareId: string): Promise<HardwareTestLoad> {
  const trimmed = hardwareId.trim();
  if (!trimmed) {
    return { ...empty, error: "Enter a hardware module ID or IMEI." };
  }

  const listed = await listLiveSensors();
  const candidates = sensorDeviceCandidates(
    trimmed,
    listed.sensors.map((sensor) => sensor.device_id),
  );
  const known = listed.sensors.find((sensor) => {
    const id = sensor.device_id?.trim().toLowerCase();
    return id != null && candidates.some((candidate) => candidate.toLowerCase() === id);
  });
  const deviceId = known?.device_id?.trim() || candidates[0] || null;
  if (!deviceId) {
    return { ...empty, error: listed.error ?? "Enter a hardware module ID or IMEI." };
  }

  const lastMs = known ? Date.parse(known.last_at) : NaN;
  const firstMs = known ? Date.parse(known.first_at) : NaN;
  const end = known && !known.live && Number.isFinite(lastMs) ? lastMs : Date.now();
  const start = Math.max(Number.isFinite(firstMs) ? firstMs : end - LOOKBACK_MS, end - LOOKBACK_MS);
  const from = new Date(start).toISOString();
  const to = new Date(end).toISOString();

  const data = await getLiveSensorReadings(deviceId, {
    from,
    to,
    readingCount: known?.reading_count,
  });

  return {
    device_id: data.device_id || deviceId,
    live: known?.live ?? false,
    stored_count: known?.reading_count ?? data.readings.length,
    last_at: known?.last_at ?? data.readings.at(-1)?.received_at ?? null,
    window_from: from,
    window_to: to,
    readings: data.readings,
    error: data.error,
  };
}
