"use server";

import { AWS_BACKEND_URL } from "@/lib/env";
import { hardwareImei, sensorDeviceCandidates } from "../production/productionHardware";
import {
  getLiveSensorReadings,
  listLiveSensors,
  type LiveSensor,
  type SensorReadingRow,
} from "../sensor-data/liveActions";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function todayStartIso() {
  const now = Date.now();
  const ist = new Date(now + IST_OFFSET_MS);
  const start =
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MS;
  return new Date(start).toISOString();
}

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

function sensorMatches(sensor: LiveSensor, hardwareId: string) {
  const wanted = hardwareId.trim().toLowerCase();
  const blob = `${sensor.device_id ?? ""} ${JSON.stringify(sensor.latest_payload ?? "")}`.toLowerCase();
  if (wanted.length >= 4 && blob.includes(wanted)) return true;
  const imei = hardwareImei(hardwareId);
  return imei != null && blob.includes(imei.toLowerCase());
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

export async function listHardwareImeis(): Promise<
  { imei: string; live: boolean; last_at: string | null }[]
> {
  const listed = await listLiveSensors(AWS_BACKEND_URL);
  const byImei = new Map<string, { imei: string; live: boolean; last_at: string | null }>();
  for (const sensor of listed.sensors) {
    const texts = [sensor.device_id ?? "", JSON.stringify(sensor.latest_payload ?? "")];
    const found = texts.join(" ").match(/\d{15}/g) ?? [];
    for (const imei of found) {
      const current = byImei.get(imei);
      const last = sensor.last_at ?? null;
      if (!current || (last && (!current.last_at || Date.parse(last) > Date.parse(current.last_at)))) {
        byImei.set(imei, { imei, live: sensor.live, last_at: last });
      }
    }
  }
  return [...byImei.values()].sort((a, b) => a.imei.localeCompare(b.imei));
}

export async function loadHardwareTest(
  hardwareId: string,
  options?: { since?: string | null },
): Promise<HardwareTestLoad> {
  const trimmed = hardwareId.trim();
  if (!trimmed) {
    return { ...empty, error: "Enter a hardware module ID or IMEI." };
  }

  const apiUrl = AWS_BACKEND_URL;
  const listed = await listLiveSensors(apiUrl);
  const candidates = sensorDeviceCandidates(
    trimmed,
    listed.sensors.map((sensor) => sensor.device_id),
  );
  const known =
    listed.sensors.find((sensor) => sensor.device_id?.trim() === trimmed) ??
    listed.sensors.find((sensor) => sensorMatches(sensor, trimmed)) ??
    listed.sensors.find((sensor) => {
      const id = sensor.device_id?.trim().toLowerCase();
      return id != null && candidates.some((candidate) => candidate.toLowerCase() === id);
    });
  const deviceId = known?.device_id?.trim() || null;
  if (!deviceId) {
    return {
      ...empty,
      error: listed.error ?? "No stored sensor uses that module ID or IMEI.",
    };
  }

  const dayFrom = todayStartIso();
  const sinceMs = options?.since ? Date.parse(options.since) : NaN;
  const fromMs = Number.isFinite(sinceMs)
    ? Math.max(Date.parse(dayFrom), sinceMs - 1000)
    : Date.parse(dayFrom);
  const from = new Date(fromMs).toISOString();
  const to = new Date().toISOString();

  const data = await getLiveSensorReadings(deviceId, { from, to }, apiUrl);

  return {
    device_id: data.device_id || deviceId,
    live: known?.live ?? false,
    stored_count: known?.reading_count ?? data.readings.length,
    last_at: known?.last_at ?? data.readings.at(-1)?.received_at ?? null,
    window_from: dayFrom,
    window_to: to,
    readings: data.readings,
    error: data.error,
  };
}
