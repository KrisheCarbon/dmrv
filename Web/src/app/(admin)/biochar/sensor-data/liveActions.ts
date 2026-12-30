"use server";

import { backendFetch } from "@/lib/backendApi";
import { getSensorApiUrl } from "@/lib/env";
import { sensorDeviceCandidates } from "../production/productionHardware";

const IST_STORED_AS_UTC_MS = 5.5 * 60 * 60 * 1000;

export interface SensorCoverage {
  stored_from: string | null;
  stored_to: string | null;
  returned_from: string | null;
  returned_to: string | null;
  returned_count: number;
  listed: boolean;
}

export interface LiveSensor {
  device_id: string | null;
  reading_count: number;
  first_at: string;
  last_at: string;
  live: boolean;
  latest_payload: Record<string, unknown> | null;
}

export interface SensorReadingRow {
  id: string;
  device_id: string | null;
  idempotency_key: string | null;
  received_at: string;
  payload: Record<string, unknown>;
}

export interface SensorReadingDetail {
  device_id: string;
  total: number;
  readings: SensorReadingRow[];
}

export async function listLiveSensors(
  apiUrl = getSensorApiUrl(),
): Promise<
  { sensors: LiveSensor[]; live_within_seconds: number } & { error: string | null }
> {
  try {
    const data = await backendFetch<{ sensors: LiveSensor[]; live_within_seconds: number }>(
      "/sensor-readings",
      {},
      apiUrl,
    );
    return { ...data, error: null };
  } catch (err) {
    return {
      sensors: [],
      live_within_seconds: 30,
      error: err instanceof Error ? err.message : "Failed to load sensors",
    };
  }
}

export async function getProductionHardwareReadings(
  hardwareId: string,
  from: string,
  to: string,
  knownSensors?: Awaited<ReturnType<typeof listLiveSensors>>,
): Promise<{
  device_id: string | null;
  readings: SensorReadingRow[];
  incomplete: boolean;
  error: string | null;
  coverage: SensorCoverage | null;
}> {
  const emptyCoverage: SensorCoverage = {
    stored_from: null,
    stored_to: null,
    returned_from: null,
    returned_to: null,
    returned_count: 0,
    listed: false,
  };
  try {
    const listed = knownSensors ?? (await listLiveSensors());
    const candidates = sensorDeviceCandidates(
      hardwareId,
      listed.sensors.map((sensor) => sensor.device_id),
    );
    if (candidates.length === 0) {
      return {
        device_id: null,
        readings: [],
        incomplete: false,
        error: listed.error,
        coverage: null,
      };
    }
    let knownEmpty: {
      device_id: string;
      incomplete: boolean;
      coverage: SensorCoverage;
    } | null = null;
    let lastError = listed.sensors.length > 0 ? null : listed.error;
    for (const deviceId of candidates) {
      let data: SensorReadingDetail;
      try {
        data = await loadDeviceReadings(deviceId, from, to);
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Failed to load sensor readings";
        continue;
      }
      const known = listed.sensors.find((sensor) => sensor.device_id?.trim() === deviceId);
      const start = Date.parse(from);
      const end = Date.parse(to);
      const utcHits = data.readings.filter((reading) => {
        const received = Date.parse(reading.received_at);
        return Number.isFinite(received) && received >= start && received <= end;
      }).length;
      const photoClockHits = data.readings.filter((reading) => {
        const received = Date.parse(reading.received_at);
        if (!Number.isFinite(received)) return false;
        const asPhotoClock = received - IST_STORED_AS_UTC_MS;
        return asPhotoClock >= start && asPhotoClock <= end;
      }).length;
      const useUtc = utcHits >= photoClockHits;
      const readings = data.readings.flatMap((reading) => {
        const received = Date.parse(reading.received_at);
        if (!Number.isFinite(received)) return [];
        if (useUtc) {
          if (received < start || received > end) return [];
          return [reading];
        }
        const asPhotoClock = received - IST_STORED_AS_UTC_MS;
        if (asPhotoClock < start || asPhotoClock > end) return [];
        return [{ ...reading, received_at: new Date(asPhotoClock).toISOString() }];
      });
      const pageTimes = data.readings
        .map((reading) => Date.parse(reading.received_at))
        .filter((at) => Number.isFinite(at))
        .sort((a, b) => a - b);
      const coverage: SensorCoverage = {
        stored_from: known?.first_at ?? null,
        stored_to: known?.last_at ?? null,
        returned_from: pageTimes.length ? new Date(pageTimes[0]).toISOString() : null,
        returned_to: pageTimes.length ? new Date(pageTimes[pageTimes.length - 1]).toISOString() : null,
        returned_count: data.readings.length,
        listed: Boolean(known),
      };
      const earliest = pageTimes[0] ?? null;
      const incomplete = earliest != null && earliest > start + 2 * 60 * 1000 && readings.length > 0;
      if (readings.length > 0) {
        return { device_id: deviceId, readings, incomplete, error: null, coverage };
      }
      if (known && !knownEmpty) knownEmpty = { device_id: deviceId, incomplete, coverage };
    }
    if (knownEmpty) {
      return {
        device_id: knownEmpty.device_id,
        readings: [],
        incomplete: knownEmpty.incomplete,
        error: null,
        coverage: knownEmpty.coverage,
      };
    }
    if (lastError) {
      return { device_id: null, readings: [], incomplete: false, error: lastError, coverage: null };
    }
    return {
      device_id: null,
      readings: [],
      incomplete: false,
      error: null,
      coverage: emptyCoverage,
    };
  } catch (err) {
    return {
      device_id: null,
      readings: [],
      incomplete: false,
      error: err instanceof Error ? err.message : "Failed to load sensor readings",
      coverage: emptyCoverage,
    };
  }
}

const READINGS_PER_REQUEST = 1000;
const MAX_PAGES = 40;

async function loadWindowReadings(
  deviceId: string,
  from: string,
  to: string,
  apiUrl = getSensorApiUrl(),
): Promise<SensorReadingDetail> {
  const seen = new Set<string>();
  const readings: SensorReadingRow[] = [];
  let resolvedId = deviceId;
  let offset = 0;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      from,
      to,
      limit: String(READINGS_PER_REQUEST),
      offset: String(offset),
    });
    const batch = await backendFetch<SensorReadingDetail>(
      `/sensor-readings/${encodeURIComponent(deviceId)}?${params.toString()}`,
      {},
      apiUrl,
    );
    resolvedId = batch.device_id || resolvedId;
    const rows = batch.readings ?? [];
    let added = 0;
    for (const reading of rows) {
      if (seen.has(reading.id)) continue;
      seen.add(reading.id);
      readings.push(reading);
      added += 1;
    }
    const total = Number.isFinite(batch.total) ? batch.total : readings.length;
    if (rows.length === 0 || added === 0 || readings.length >= total || rows.length > READINGS_PER_REQUEST) {
      break;
    }
    offset += rows.length;
  }

  readings.sort((a, b) => {
    const byTime = Date.parse(a.received_at) - Date.parse(b.received_at);
    return byTime || a.id.localeCompare(b.id);
  });
  return { device_id: resolvedId, total: readings.length, readings };
}

function windowChunks(from: string, to: string, readingCount?: number): Array<[string, string]> {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [[from, to]];
  const parts = Math.max(1, Math.ceil((readingCount ?? READINGS_PER_REQUEST) / READINGS_PER_REQUEST));
  if (parts === 1) return [[from, to]];
  const step = Math.max(1, Math.ceil((end - start + 1) / parts));
  const chunks: Array<[string, string]> = [];
  for (let cursor = start; cursor <= end; cursor += step) {
    const chunkEnd = Math.min(cursor + step - 1, end);
    chunks.push([new Date(cursor).toISOString(), new Date(chunkEnd).toISOString()]);
  }
  return chunks;
}

async function loadRange(
  deviceId: string,
  from: string,
  to: string,
  readingCount?: number,
  apiUrl = getSensorApiUrl(),
): Promise<SensorReadingDetail> {
  const chunks = windowChunks(from, to, readingCount);
  if (chunks.length === 1) return loadWindowReadings(deviceId, chunks[0][0], chunks[0][1], apiUrl);

  const seen = new Set<string>();
  const readings: SensorReadingRow[] = [];
  let resolvedId = deviceId;
  const pages: SensorReadingDetail[] = new Array(chunks.length);
  let next = 0;

  async function worker() {
    while (next < chunks.length) {
      const index = next;
      next += 1;
      const [chunkFrom, chunkTo] = chunks[index];
      pages[index] = await loadWindowReadings(deviceId, chunkFrom, chunkTo, apiUrl);
    }
  }

  await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, () => worker()));

  for (const page of pages) {
    resolvedId = page.device_id || resolvedId;
    for (const reading of page.readings) {
      if (seen.has(reading.id)) continue;
      seen.add(reading.id);
      readings.push(reading);
    }
  }

  readings.sort((a, b) => {
    const byTime = Date.parse(a.received_at) - Date.parse(b.received_at);
    return byTime || a.id.localeCompare(b.id);
  });

  return { device_id: resolvedId, total: readings.length, readings };
}

async function loadDeviceReadings(
  deviceId: string,
  from: string,
  to: string,
  apiUrl = getSensorApiUrl(),
): Promise<SensorReadingDetail> {
  const direct = await loadWindowReadings(deviceId, from, to, apiUrl);
  if (direct.readings.length > 0) return direct;
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return direct;
  return loadWindowReadings(
    deviceId,
    new Date(start + IST_STORED_AS_UTC_MS).toISOString(),
    new Date(end + IST_STORED_AS_UTC_MS).toISOString(),
    apiUrl,
  );
}

export async function getLiveSensorReadings(
  deviceId: string,
  range?: { from: string; to: string; readingCount?: number },
  apiUrl = getSensorApiUrl(),
): Promise<SensorReadingDetail & { error: string | null }> {
  try {
    const data = range?.from && range?.to
      ? await loadRange(deviceId, range.from, range.to, range.readingCount, apiUrl)
      : await loadWindowReadings(deviceId, new Date(0).toISOString(), new Date().toISOString(), apiUrl);
    return { ...data, error: null };
  } catch (err) {
    return {
      device_id: deviceId,
      total: 0,
      readings: [],
      error: err instanceof Error ? err.message : "Failed to load readings",
    };
  }
}

/** Load a time window for one IMEI, trying each stored device id that belongs to it. */
export async function getReadingsForSensorModule(
  deviceIds: string[],
  range: { from: string; to: string; readingCount?: number },
  apiUrl = getSensorApiUrl(),
): Promise<SensorReadingDetail & { error: string | null }> {
  const ids = [...new Set(deviceIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) {
    return { device_id: "", total: 0, readings: [], error: "No sensor id for this IMEI." };
  }

  let lastError: string | null = null;
  let empty: (SensorReadingDetail & { error: string | null }) | null = null;
  for (const deviceId of ids) {
    const data = await getLiveSensorReadings(deviceId, range, apiUrl);
    if (data.error) {
      lastError = data.error;
      continue;
    }
    if (data.readings.length > 0) return data;
    if (!empty) empty = data;
  }
  if (empty) return empty;
  return {
    device_id: ids[0],
    total: 0,
    readings: [],
    error: lastError,
  };
}
