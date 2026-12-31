import { dippedAfterCreditCrossing } from '@krishecarbon/shared';

/** Photo clocks store India wall time with a Z suffix. Sensor clocks are real UTC. */
export const IST_STORED_AS_UTC_MS = 5.5 * 60 * 60 * 1000;

const TEMPERATURE_MIN = -40;
const TEMPERATURE_MAX = 1300;
const DEVICE_BY_MODULE: Record<string, string> = {
  'krishe-kiln-01-862288084397726': 'krishe-kiln-01',
};

export interface SensorReadingRow {
  id: string;
  device_id: string | null;
  received_at: string;
  payload: Record<string, unknown>;
}

export interface KilnRunSensorVerdict {
  hasSensorData: boolean;
  acceptable: boolean;
}

export function photoInstantMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return parsed - IST_STORED_AS_UTC_MS;
}

export function capturedAt(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const value = (metadata as { captured_at?: unknown }).captured_at;
  return typeof value === 'string' ? value : null;
}

export function hardwareDeviceName(hardwareId: string): string | null {
  const trimmed = hardwareId.trim();
  if (!trimmed) return null;
  const mapped = DEVICE_BY_MODULE[trimmed.toLowerCase()];
  if (mapped) return mapped;
  const trailingImei = trimmed.match(/^(.*?)[-_\s]*(\d{14,17})$/);
  if (trailingImei?.[1]) return trailingImei[1].replace(/[-_\s]+$/, '').toLowerCase();
  return trimmed.toLowerCase();
}

/** Kiln records were saved with these mistyped module IDs. Live sensors use the corrected IMEI. */
const IMEI_ALIASES: Record<string, string> = {
  '862288084349227': '862288084399227',
  '8622880844399557': '862288084399557',
};

export function hardwareImei(hardwareId: string): string | null {
  const trimmed = hardwareId.trim();
  if (!trimmed) return null;
  const embedded = trimmed.match(/\d{14,17}/g);
  const raw = embedded ? embedded[embedded.length - 1] : null;
  return raw ? (IMEI_ALIASES[raw] ?? raw) : null;
}

export function sensorDeviceCandidates(
  hardwareId: string,
  deviceIds: Array<string | null | undefined>,
): string[] {
  const trimmed = hardwareId.trim();
  if (!trimmed) return [];
  const name = hardwareDeviceName(trimmed);
  const imei = hardwareImei(trimmed);
  const ids = deviceIds.filter((id): id is string => Boolean(id?.trim()));
  const wanted = trimmed.toLowerCase();
  const ordered: string[] = [];
  const push = (id: string | null | undefined) => {
    const value = id?.trim();
    if (!value) return;
    if (ordered.some((existing) => existing.toLowerCase() === value.toLowerCase())) return;
    ordered.push(value);
  };

  push(ids.find((id) => name != null && id.trim().toLowerCase() === name));
  push(ids.find((id) => id.trim().toLowerCase() === wanted));
  push(name);
  const contained = ids
    .filter((id) => wanted.includes(id.trim().toLowerCase()) && id.trim().length >= 4)
    .sort((a, b) => b.trim().length - a.trim().length);
  for (const id of contained) push(id);
  push(ids.find((id) => imei != null && id.trim() === imei));
  push(imei);
  return ordered;
}

function flattenPayload(
  payload: Record<string, unknown> | null | undefined,
  prefix = '',
): Record<string, string> {
  const flat: Record<string, string> = {};
  if (!payload) return flat;
  for (const [key, value] of Object.entries(payload)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(flat, flattenPayload(value as Record<string, unknown>, name));
    } else if (value != null && typeof value !== 'object') {
      flat[name] = String(value);
    }
  }
  return flat;
}

function bareKey(key: string) {
  return (key.split('.').pop() ?? key).toLowerCase();
}

function portNumber(portId: string | null | undefined): string | null {
  if (portId == null) return null;
  const digits = portId.trim().replace(/^[Tt]/, '');
  return /^[1-9][0-9]*$/.test(digits) ? digits : null;
}

function matchesPort(key: string, port: string) {
  const bare = bareKey(key);
  const wanted = `t${port}`;
  return bare === wanted || bare === `${wanted}_c` || bare.endsWith(`_${wanted}`);
}

function isSingleTemperature(key: string) {
  const bare = bareKey(key);
  return bare === 'temperature' || bare === 'temperature_c' || bare === 'temp' || bare === 'temp_c';
}

function asCelsius(raw: string): number | null {
  const number = Number(raw.trim());
  if (!Number.isFinite(number) || number < TEMPERATURE_MIN || number > TEMPERATURE_MAX) {
    return null;
  }
  return number;
}

/** Probe temperature for this kiln port, otherwise a single temperature field. */
export function readingCelsius(
  payload: Record<string, unknown> | null | undefined,
  portId: string | null | undefined,
): number | null {
  const flat = flattenPayload(payload);
  const port = portNumber(portId);
  if (port) {
    const portKey = Object.keys(flat).find((key) => matchesPort(key, port));
    if (portKey) return asCelsius(flat[portKey]);
  }
  const temperatureKey = Object.keys(flat).find((key) => isSingleTemperature(key));
  return temperatureKey ? asCelsius(flat[temperatureKey]) : null;
}

export function quenchPhotoInstants(row: Record<string, unknown>): number[] {
  const instants: number[] = [];
  const push = (value: string | null) => {
    const ms = photoInstantMs(value);
    if (ms != null) instants.push(ms);
  };
  push(capturedAt(row.quench_start_photo_metadata));
  push(capturedAt(row.quench_end_photo_metadata));
  push(capturedAt(row.quench_video_metadata));
  if (Array.isArray(row.quench_photos)) {
    for (const item of row.quench_photos) {
      if (item && typeof item === 'object') {
        push(capturedAt((item as Record<string, unknown>).photo_metadata));
      }
    }
  }
  return instants;
}

export function kilnRunSensorWindow(row: Record<string, unknown>): {
  fromMs: number;
  toMs: number;
  quenchStartsAtMs: number | null;
} | null {
  const kilnMs = photoInstantMs(capturedAt(row.kiln_photo_metadata));
  const quenchTimes = quenchPhotoInstants(row);
  const stamps = [
    kilnMs,
    ...quenchTimes,
    Date.parse(String(row.info_saved_at ?? '')),
    Date.parse(String(row.created_at ?? '')),
  ].filter((value): value is number => value != null && Number.isFinite(value));
  if (!stamps.length) return null;

  let fromMs = kilnMs ?? Math.min(...stamps);
  let toMs = quenchTimes.length ? Math.max(...quenchTimes) : Math.max(...stamps);
  if (toMs < fromMs) {
    const swap = fromMs;
    fromMs = toMs;
    toMs = swap;
  }
  fromMs -= 3 * 60 * 1000;
  toMs += 3 * 60 * 1000;
  if (toMs === fromMs) toMs += 60_000;
  const quenchStartsAtMs = quenchTimes.length ? Math.min(...quenchTimes) : null;
  return { fromMs, toMs, quenchStartsAtMs };
}

/**
 * Rainbow credit heat: once the kiln reaches 350°C it must stay at or above
 * 350°C until quenching. A later dip is not 100% acceptable.
 */
export function evaluateKilnRunSensor(
  readings: SensorReadingRow[],
  window: { fromMs: number; toMs: number; quenchStartsAtMs: number | null },
  portId: string | null | undefined,
): KilnRunSensorVerdict {
  const values: Array<number | null> = [];
  const timesMs: number[] = [];
  for (const reading of readings) {
    const at = Date.parse(reading.received_at);
    if (!Number.isFinite(at) || at < window.fromMs || at > window.toMs) continue;
    const celsius = readingCelsius(reading.payload, portId);
    if (celsius == null) continue;
    values.push(celsius);
    timesMs.push(at);
  }
  if (values.length === 0) {
    return { hasSensorData: false, acceptable: false };
  }
  const trace = dippedAfterCreditCrossing(values, {
    timesMs,
    quenchStartsAtMs: window.quenchStartsAtMs,
  });
  return {
    hasSensorData: true,
    acceptable: trace.crossed && !trace.dipped,
  };
}
