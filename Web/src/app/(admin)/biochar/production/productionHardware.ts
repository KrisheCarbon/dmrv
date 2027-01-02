import {
  PYROLYSIS_BATCH_STATUS_PHOTO_KEYS,
  normalizeKontikkiPortId,
  pyrolysisBatchStatusPhotoLabel,
  type PyrolysisBatchStatusPhotoKey,
} from "@krishecarbon/shared";
import {
  HARDWARE_PORTS,
  payloadHasPortFields,
  readPort,
  type HardwarePort,
} from "../hardware-testing/ports";
import { batchPhotoUrl, type PyrolysisBatchDetail } from "./productionLib";

export interface ProductionPhotoMark {
  id: string;
  anchor: string;
  label: string;
  at: string;
  role: "kiln" | "quench" | "process";
}

export interface HardwareReading {
  received_at: string;
  payload: Record<string, unknown>;
}

export interface HardwareSeries {
  key: string;
  label: string;
  color: string;
}

export interface HardwareChartPoint {
  x: number;
  [key: string]: number | null;
}

const SERIES_COLORS = [
  "var(--series-top)",
  "var(--brand-green)",
  "var(--series-middle)",
  "var(--series-bottom)",
];

function instant(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return value;
}

/**
 * Photo capture fields store India wall time with a Z suffix
 * (`getCurrentIST`: trusted UTC plus 5.5 hours, then `toISOString`).
 * Sensor `received_at` is a real UTC instant. Subtract the offset before
 * comparing the two.
 */
const IST_STORED_AS_UTC_MS = 5.5 * 60 * 60 * 1000;

export function photoInstantMs(value: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return NaN;
  return parsed - IST_STORED_AS_UTC_MS;
}

const SAMPLE_TIME_KEY = /^(time|ts|timestamp|recorded_at|sampled_at|utc|datetime)$/i;

function clockMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value > 1e12 && value < 2e13) return value;
    if (value > 1e9 && value < 2e10) return value * 1000;
    return null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return clockMs(Number(trimmed));
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function payloadSampleMs(payload: unknown, key: string | null, depth: number): number | null {
  if (depth > 5 || payload == null) return null;
  if (key && SAMPLE_TIME_KEY.test(key)) {
    const ms = clockMs(payload);
    if (ms != null) return ms;
  }
  if (typeof payload === "object" && !Array.isArray(payload)) {
    for (const [childKey, child] of Object.entries(payload as Record<string, unknown>)) {
      const found = payloadSampleMs(child, childKey, depth + 1);
      if (found != null) return found;
    }
  }
  return null;
}

/**
 * Server arrival, unless the payload's own clock agrees with it within 10 minutes.
 * A sample time hours away is left unused so it cannot move the point out of the photo window.
 */
export function readingInstantMs(reading: HardwareReading): number {
  const received = Date.parse(reading.received_at);
  const sample = payloadSampleMs(reading.payload, null, 0);
  if (sample == null || !Number.isFinite(received)) return sample ?? received;
  if (Math.abs(sample - received) < 10 * 60 * 1000) return sample;
  if (Math.abs(sample - IST_STORED_AS_UTC_MS - received) < 10 * 60 * 1000) {
    return sample - IST_STORED_AS_UTC_MS;
  }
  return received;
}

function capturedAt(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  return instant((metadata as { captured_at?: unknown }).captured_at);
}

function photoCapturedAt(
  batch: PyrolysisBatchDetail,
  key: PyrolysisBatchStatusPhotoKey,
): string | null {
  if (key === "feedstock_photo") return capturedAt(batch.feedstock_photo_metadata);
  if (key === "feedstock_size_photo") return capturedAt(batch.feedstock_size_photo_metadata);
  if (key.startsWith("moisture_photo_")) {
    const slot = key.slice("moisture_photo_".length);
    return capturedAt(batch[`moisture_photo_metadata_${slot}` as keyof PyrolysisBatchDetail]);
  }
  if (key.startsWith("stage_")) {
    const stage = key.slice("stage_".length);
    const column = batch[`stage_${stage}_captured_at` as keyof PyrolysisBatchDetail];
    return instant(column) ?? capturedAt(batch[`stage_${stage}_photo_metadata` as keyof PyrolysisBatchDetail]);
  }
  return null;
}

function pushMark(marks: ProductionPhotoMark[], mark: ProductionPhotoMark | null) {
  if (!mark || !instant(mark.at)) return;
  if (marks.some((item) => item.anchor === mark.anchor)) return;
  marks.push(mark);
}

export function productionPhotoMarks(batch: PyrolysisBatchDetail): ProductionPhotoMark[] {
  const marks: ProductionPhotoMark[] = [];
  const kilnAt =
    batch.kiln_photo_captured_at ??
    capturedAt((batch as { kiln_photo_metadata?: unknown }).kiln_photo_metadata);
  if (batch.kiln_photo_url && kilnAt) {
    pushMark(marks, {
      id: "kiln",
      anchor: "kiln",
      label: "Kiln photo",
      at: kilnAt,
      role: "kiln",
    });
  }

  const sharedKeys =
    batch.protocol === "rainbow"
      ? ([
          "feedstock_photo",
          ...(batch.feedstock_size_photo_url ? (["feedstock_size_photo"] as const) : []),
        ] as const)
      : PYROLYSIS_BATCH_STATUS_PHOTO_KEYS;

  for (const key of sharedKeys) {
    const at = photoCapturedAt(batch, key);
    if (!at || !batchPhotoUrl(batch, key)) continue;
    pushMark(marks, {
      id: key,
      anchor: key,
      label: pyrolysisBatchStatusPhotoLabel(key),
      at,
      role: key === "stage_quenching" ? "quench" : "process",
    });
  }

  const proof = batch.run_proof;
  if (proof) {
    for (const reading of proof.moisture) {
      if (!reading.captured_at || !reading.photo_url) continue;
      const percent = reading.reading != null ? `, ${reading.reading}%` : "";
      pushMark(marks, {
        id: `moisture-${reading.slot}`,
        anchor: `moisture-${reading.slot}`,
        label: `Moisture ${reading.slot}${percent}`,
        at: reading.captured_at,
        role: "process",
      });
    }
    for (const layer of proof.layers) {
      if (!layer.captured_at || !layer.photo_url) continue;
      pushMark(marks, {
        id: `layer-${layer.sequence}`,
        anchor: `layer-${layer.sequence}`,
        label: `Layer ${layer.sequence} feedstock`,
        at: layer.captured_at,
        role: "process",
      });
    }
    if (proof.flame_curtain_captured_at && proof.flame_curtain_photo_url) {
      pushMark(marks, {
        id: "flame-curtain",
        anchor: "flame-curtain",
        label: "Flame curtain",
        at: proof.flame_curtain_captured_at,
        role: "process",
      });
    }
    const quenchPhotos = proof.quench_photos ?? [];
    if (quenchPhotos.length > 0) {
      quenchPhotos.forEach((photo, index) => {
        if (!photo.captured_at || !photo.photo_url) return;
        const last = index === quenchPhotos.length - 1;
        const label =
          index === 0
            ? "Quenching start"
            : last
              ? "Quenching end"
              : `Quenching photo ${photo.slot}`;
        pushMark(marks, {
          id: `quench-${photo.slot}`,
          anchor: `quench-${photo.slot}`,
          label,
          at: photo.captured_at,
          role: "quench",
        });
      });
    } else {
      if (proof.quench_start_captured_at && proof.quench_start_photo_url) {
        pushMark(marks, {
          id: "quench-start",
          anchor: "quench-start",
          label: "Quenching start",
          at: proof.quench_start_captured_at,
          role: "quench",
        });
      }
      if (proof.quench_end_captured_at && proof.quench_end_photo_url) {
        pushMark(marks, {
          id: "quench-end",
          anchor: "quench-end",
          label: "Quenching end",
          at: proof.quench_end_captured_at,
          role: "quench",
        });
      }
    }
    if (
      !marks.some((mark) => mark.role === "quench") &&
      proof.quench_video_captured_at &&
      proof.quench_video_url
    ) {
      pushMark(marks, {
        id: "quench-video",
        anchor: "quench-video",
        label: "Quenching video",
        at: proof.quench_video_captured_at,
        role: "quench",
      });
    }
  }

  return marks.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Kiln photo through the last quenching photo, as real UTC instants. */
export function productionSensorWindow(
  marks: ProductionPhotoMark[],
): { from: string; to: string } | null {
  if (marks.length === 0) return null;
  const kiln = marks.find((mark) => mark.role === "kiln");
  const quench = marks.reduce<ProductionPhotoMark | null>((latest, mark) => {
    if (mark.role !== "quench") return latest;
    if (!latest || photoInstantMs(mark.at) > photoInstantMs(latest.at)) return mark;
    return latest;
  }, null);
  const from = kiln?.at ?? marks[0].at;
  const to = quench?.at ?? marks[marks.length - 1].at;
  let fromMs = photoInstantMs(from);
  let toMs = photoInstantMs(to);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  if (toMs < fromMs) {
    const swap = fromMs;
    fromMs = toMs;
    toMs = swap;
  }
  // Capture and the sensor clock can disagree by a few minutes.
  fromMs -= 3 * 60 * 1000;
  toMs += 3 * 60 * 1000;
  if (toMs === fromMs) toMs += 60_000;
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
}

export function marksInsideWindow(
  marks: ProductionPhotoMark[],
  window: { from: string; to: string },
): ProductionPhotoMark[] {
  const start = Date.parse(window.from);
  const end = Date.parse(window.to);
  return marks.filter((mark) => {
    const at = photoInstantMs(mark.at);
    return Number.isFinite(at) && at >= start && at <= end;
  });
}

/**
 * Readings for these kilns are stored under the kiln name.
 * `Krishe-kiln-01-862288084397726` is the hardware module id; `862288084397726` is only the IMEI.
 */
const DEVICE_BY_MODULE: Record<string, string> = {
  "krishe-kiln-01-862288084397726": "krishe-kiln-01",
};

const MODULE_BY_DEVICE: Record<string, string> = {
  "krishe-kiln-01": "Krishe-kiln-01-862288084397726",
};

/** The kiln name the sensor store uses, for example `krishe-kiln-01`. */
export function hardwareDeviceName(hardwareId: string): string | null {
  const trimmed = hardwareId.trim();
  if (!trimmed) return null;
  const mapped = DEVICE_BY_MODULE[trimmed.toLowerCase()];
  if (mapped) return mapped;
  const trailingImei = trimmed.match(/^(.*?)[-_\s]*(\d{14,17})$/);
  if (trailingImei?.[1]) return trailingImei[1].replace(/[-_\s]+$/, "").toLowerCase();
  return trimmed.toLowerCase();
}

/** Hardware module id shown in the portal for a stored sensor device id. */
export function hardwareModuleLabel(deviceId: string): string | null {
  return MODULE_BY_DEVICE[deviceId.trim().toLowerCase()] ?? null;
}

/**
 * Kiln records were saved with these mistyped module IDs.
 * The live sensors transmit the corrected IMEI.
 */
const IMEI_ALIASES: Record<string, string> = {
  "862288084349227": "862288084399227",
  "8622880844399557": "862288084399557",
};

export function canonicalHardwareImei(imei: string): string {
  return IMEI_ALIASES[imei] ?? imei;
}

/** The IMEI is the long number inside a hardware module id. It is not the stored device id. */
export function hardwareImei(hardwareId: string): string | null {
  const trimmed = hardwareId.trim();
  if (!trimmed) return null;
  const embedded = trimmed.match(/\d{14,17}/g);
  const raw = embedded ? embedded[embedded.length - 1] : null;
  return raw ? canonicalHardwareImei(raw) : null;
}

function imeiLuhnOk(imei: string) {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let digit = Number(imei[14 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

/**
 * IMEI for a stored sensor id, a kiln name such as `krishe-kiln-01`,
 * a full module id, or a payload that carries the IMEI.
 */
export function resolveHardwareImei(
  hardwareId: string | null | undefined,
  payload?: Record<string, unknown> | null,
): string | null {
  const trimmed = hardwareId?.trim() ?? "";
  const mappedModule = trimmed ? MODULE_BY_DEVICE[trimmed.toLowerCase()] : null;
  const mappedDevice = trimmed ? DEVICE_BY_MODULE[trimmed.toLowerCase()] : null;
  const mappedFromDevice = mappedDevice ? MODULE_BY_DEVICE[mappedDevice] : null;
  for (const candidate of [trimmed, mappedModule, mappedFromDevice]) {
    if (!candidate) continue;
    const imei = hardwareImei(candidate);
    if (imei && imeiLuhnOk(imei)) return imei;
  }
  if (!payload) return null;
  for (const raw of JSON.stringify(payload).match(/\d{14,17}/g) ?? []) {
    const imei = canonicalHardwareImei(raw);
    if (imeiLuhnOk(imei)) return imei;
  }
  return null;
}

/**
 * Device ids to ask for, kiln name first.
 * `krishe-kiln-01` holds the readings. The bare IMEI is only a last resort.
 */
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

/** The device id to request. The kiln name wins over the IMEI. */
export function matchHardwareDevice(
  hardwareId: string,
  deviceIds: Array<string | null | undefined>,
): string | null {
  return sensorDeviceCandidates(hardwareId, deviceIds)[0] ?? null;
}

function flatten(payload: Record<string, unknown>, prefix = ""): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(payload)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(flat, flatten(value as Record<string, unknown>, name));
    } else if (value != null && typeof value !== "object") {
      flat[name] = String(value);
    }
  }
  return flat;
}

function chartNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function temperatureLike(key: string): boolean {
  return /t[1-4]$|temp/i.test(key);
}

function usableReading(key: string, value: number): boolean {
  if (temperatureLike(key) && (value < -40 || value > 1300)) return false;
  return true;
}

export function seriesLabel(key: string): string {
  const bare = key.split(".").pop() ?? key;
  if (/^t1$/i.test(bare)) return "Probe 1";
  if (/^t2$/i.test(bare)) return "Probe 2";
  if (/^t3$/i.test(bare)) return "Probe 3";
  if (/^t4$/i.test(bare)) return "Probe 4";
  if (/temp/i.test(bare)) return "Temperature";
  return bare.replaceAll("_", " ");
}

export function hardwareChartSeries(readings: HardwareReading[]): {
  series: HardwareSeries[];
  points: HardwareChartPoint[];
} {
  const rows = readings
    .map((reading) => ({
      x: readingInstantMs(reading),
      flat: flatten(reading.payload),
    }))
    .filter((row) => Number.isFinite(row.x))
    .sort((a, b) => a.x - b.x);

  const keys = new Set<string>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.flat)) {
      if (/time|epoch|imei|id$|sid|lat|lon|gps|addr/i.test(key)) continue;
      const number = chartNumber(value);
      if (number == null || !usableReading(key, number)) continue;
      keys.add(key);
    }
  }
  const all = [...keys];
  const preferred = all.filter((key) => temperatureLike(key));
  const chosen = (preferred.length > 0 ? preferred : all).slice(0, 4);
  const series = chosen.map((key, index) => ({
    key,
    label: seriesLabel(key),
    color: SERIES_COLORS[index] ?? SERIES_COLORS[0],
  }));

  const points = rows.flatMap((row) => {
    const point: HardwareChartPoint = { x: row.x };
    let hasTemperature = false;
    for (const key of chosen) {
      const number = chartNumber(row.flat[key] ?? "");
      const usable = number != null && usableReading(key, number);
      point[key] = usable ? number : null;
      if (usable) hasTemperature = true;
    }
    return hasTemperature ? [point] : [];
  });

  return { series, points };
}

export const CHART_INTERVALS = [
  { id: "raw", label: "Raw", ms: 0 },
  { id: "10s", label: "10 sec", ms: 10_000 },
  { id: "30s", label: "30 sec", ms: 30_000 },
  { id: "60s", label: "60 sec", ms: 60_000 },
  { id: "3m", label: "3 min", ms: 3 * 60_000 },
  { id: "5m", label: "5 min", ms: 5 * 60_000 },
  { id: "10m", label: "10 min", ms: 10 * 60_000 },
  { id: "15m", label: "15 min", ms: 15 * 60_000 },
  { id: "30m", label: "30 min", ms: 30 * 60_000 },
  { id: "60m", label: "60 min", ms: 60 * 60_000 },
] as const;

export type ChartIntervalId = (typeof CHART_INTERVALS)[number]["id"];

export function isChartIntervalId(value: unknown): value is ChartIntervalId {
  return CHART_INTERVALS.some((interval) => interval.id === value);
}

function roundChartValue(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * One point per interval. Temperature is the average of the readings in that
 * bucket, and the time is the average reading time so photo marks still land
 * near the curve.
 */
export function downsampleChartPoints(
  points: HardwareChartPoint[],
  seriesKeys: string[],
  intervalMs: number,
): HardwareChartPoint[] {
  if (intervalMs <= 0 || points.length === 0) return points;

  const buckets = new Map<
    number,
    { timeSum: number; count: number; sums: Record<string, number>; counts: Record<string, number> }
  >();

  for (const point of points) {
    if (!Number.isFinite(point.x)) continue;
    const bucket = Math.floor(point.x / intervalMs) * intervalMs;
    let row = buckets.get(bucket);
    if (!row) {
      row = { timeSum: 0, count: 0, sums: {}, counts: {} };
      buckets.set(bucket, row);
    }
    row.timeSum += point.x;
    row.count += 1;
    for (const key of seriesKeys) {
      const value = point[key];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      row.sums[key] = (row.sums[key] ?? 0) + value;
      row.counts[key] = (row.counts[key] ?? 0) + 1;
    }
  }

  return [...buckets.entries()]
    .sort((left, right) => left[0] - right[0])
    .flatMap(([, row]) => {
      if (row.count === 0) return [];
      const next: HardwareChartPoint = { x: Math.round(row.timeSum / row.count) };
      let hasTemperature = false;
      for (const key of seriesKeys) {
        const count = row.counts[key] ?? 0;
        if (count === 0) {
          next[key] = null;
          continue;
        }
        next[key] = roundChartValue(row.sums[key] / count);
        hasTemperature = true;
      }
      return hasTemperature ? [next] : [];
    });
}

export function chartPointsForInterval(
  points: HardwareChartPoint[],
  series: HardwareSeries[],
  intervalId: ChartIntervalId,
): HardwareChartPoint[] {
  const interval = CHART_INTERVALS.find((item) => item.id === intervalId);
  if (!interval || interval.ms <= 0) return points;
  return downsampleChartPoints(
    points,
    series.map((item) => item.key),
    interval.ms,
  );
}

/** Kiln port IDs are 1–4 and match sensor probes T1–T4. */
export function hardwarePortFromKilnPortId(
  portId: string | null | undefined,
): HardwarePort | null {
  const digits = normalizeKontikkiPortId(portId);
  if (!digits) return null;
  const port = `T${digits}` as HardwarePort;
  return (HARDWARE_PORTS as readonly string[]).includes(port) ? port : null;
}

function matchesHardwarePort(key: string, port: HardwarePort): boolean {
  const bare = (key.split(".").pop() ?? key).toLowerCase();
  const wanted = port.toLowerCase();
  return bare === wanted || bare === `${wanted}_c` || bare.endsWith(`_${wanted}`);
}

function payloadForKilnPort(
  payload: Record<string, unknown>,
  port: HardwarePort,
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (HARDWARE_PORTS.some((item) => item !== port && matchesHardwarePort(key, item))) {
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      next[key] = payloadForKilnPort(value as Record<string, unknown>, port);
    } else {
      next[key] = value;
    }
  }
  return next;
}

/**
 * A shared sensor module reports every kiln port in one payload.
 * Keep only the probe that belongs to this kiln.
 */
export function readingsForKilnPort<T extends HardwareReading>(
  readings: T[],
  portId: string | null | undefined,
): T[] {
  const port = hardwarePortFromKilnPortId(portId);
  return readings.flatMap((reading) => {
    const hasPorts = payloadHasPortFields(reading.payload);
    if (!port) {
      return hasPorts ? [] : [reading];
    }
    const value = readPort(reading.payload, port, !hasPorts);
    if (value.raw == null && value.celsius == null) return [];
    return [{ ...reading, payload: payloadForKilnPort(reading.payload, port) }];
  });
}

export function kilnReadingsNeedPort(
  readings: HardwareReading[],
  portId: string | null | undefined,
): boolean {
  return (
    hardwarePortFromKilnPortId(portId) == null &&
    readings.some((reading) => payloadHasPortFields(reading.payload))
  );
}

export function photoDots(
  marks: ProductionPhotoMark[],
  points: HardwareChartPoint[],
  primaryKey: string,
): Array<ProductionPhotoMark & { x: number; y: number }> {
  return marks.flatMap((mark) => {
    const x = photoInstantMs(mark.at);
    if (!Number.isFinite(x)) return [];
    let nearest: HardwareChartPoint | null = null;
    let best = Infinity;
    for (const point of points) {
      const value = point[primaryKey];
      if (typeof value !== "number") continue;
      const gap = Math.abs(point.x - x);
      if (gap < best) {
        best = gap;
        nearest = point;
      }
    }
    const y = nearest?.[primaryKey];
    if (typeof y !== "number") return [];
    return [{ ...mark, x, y }];
  });
}

export function openProductionPhoto(anchor: string) {
  const node = document.getElementById(`production-photo-${anchor}`);
  if (!node) return;
  node.scrollIntoView({ behavior: "smooth", block: "center" });
  node.style.outline = "2px solid var(--brand-dark)";
  node.style.outlineOffset = "2px";
  window.setTimeout(() => {
    node.style.outline = "";
    node.style.outlineOffset = "";
  }, 2400);
}
