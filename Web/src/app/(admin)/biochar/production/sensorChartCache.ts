import { dippedAfterCreditCrossing } from "@krishecarbon/shared";
import {
  CHART_INTERVALS,
  chartPointsForInterval,
  hardwareChartSeries,
  isChartIntervalId,
  type ChartIntervalId,
  type HardwareChartPoint,
  type HardwareReading,
  type HardwareSeries,
} from "./productionHardware";

export const SENSOR_CHART_CACHE_VERSION = 1;

export interface SensorChartDip {
  key: string;
  crossed: boolean;
  dipped: boolean;
  lowest_c: number | null;
}

export interface SensorChartCache {
  version: typeof SENSOR_CHART_CACHE_VERSION;
  hardware_id: string;
  port_id: string | null;
  device_id: string | null;
  window_from: string;
  window_to: string;
  incomplete: boolean;
  reading_count: number;
  computed_at: string;
  series: HardwareSeries[];
  dips: SensorChartDip[];
  intervals: Record<ChartIntervalId, HardwareChartPoint[]>;
}

export function chartCacheMatches(
  cache: SensorChartCache,
  input: {
    hardwareId: string;
    portId: string | null;
    windowFrom: string;
    windowTo: string;
  },
): boolean {
  return (
    cache.version === SENSOR_CHART_CACHE_VERSION &&
    cache.hardware_id === input.hardwareId &&
    (cache.port_id ?? null) === (input.portId ?? null) &&
    cache.window_from === input.windowFrom &&
    cache.window_to === input.windowTo &&
    cache.series.length > 0 &&
    cache.intervals.raw.length > 0
  );
}

export function chartSeriesForInterval(
  cache: SensorChartCache,
  intervalId: ChartIntervalId,
): { series: HardwareSeries[]; points: HardwareChartPoint[] } {
  const stored = cache.intervals[intervalId];
  if (Array.isArray(stored) && stored.length > 0) {
    return { series: cache.series, points: stored };
  }
  return {
    series: cache.series,
    points: chartPointsForInterval(cache.intervals.raw, cache.series, intervalId),
  };
}

/** Fill any interval added after this cache was saved, using the stored raw points. */
export function withAllChartIntervals(cache: SensorChartCache): SensorChartCache {
  const intervals = { ...cache.intervals };
  let changed = false;
  for (const interval of CHART_INTERVALS) {
    if (Array.isArray(intervals[interval.id]) && intervals[interval.id].length > 0) continue;
    intervals[interval.id] = chartPointsForInterval(cache.intervals.raw, cache.series, interval.id);
    changed = true;
  }
  return changed ? { ...cache, intervals } : cache;
}

export function buildSensorChartCache(input: {
  readings: HardwareReading[];
  hardwareId: string;
  portId: string | null;
  deviceId: string | null;
  windowFrom: string;
  windowTo: string;
  incomplete: boolean;
  quenchStartsAtMs: number | null;
}): SensorChartCache | null {
  const model = hardwareChartSeries(input.readings);
  if (model.series.length === 0 || model.points.length === 0) return null;

  const timesMs = model.points.map((point) => point.x);
  const dips = model.series.map((series) => {
    const trace = dippedAfterCreditCrossing(
      model.points.map((point) => point[series.key]),
      { timesMs, quenchStartsAtMs: input.quenchStartsAtMs },
    );
    return {
      key: series.key,
      crossed: trace.crossed,
      dipped: trace.dipped,
      lowest_c: trace.lowest_c,
    };
  });

  const intervals = {} as Record<ChartIntervalId, HardwareChartPoint[]>;
  for (const interval of CHART_INTERVALS) {
    intervals[interval.id] = chartPointsForInterval(model.points, model.series, interval.id);
  }

  return {
    version: SENSOR_CHART_CACHE_VERSION,
    hardware_id: input.hardwareId,
    port_id: input.portId,
    device_id: input.deviceId,
    window_from: input.windowFrom,
    window_to: input.windowTo,
    incomplete: input.incomplete,
    reading_count: input.readings.length,
    computed_at: new Date().toISOString(),
    series: model.series,
    dips,
    intervals,
  };
}

function isChartPoint(value: unknown): value is HardwareChartPoint {
  if (!value || typeof value !== "object") return false;
  return typeof (value as { x?: unknown }).x === "number";
}

function isSeries(value: unknown): value is HardwareSeries {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<HardwareSeries>;
  return typeof record.key === "string" && typeof record.label === "string" && typeof record.color === "string";
}

export function isSensorChartCache(value: unknown): value is SensorChartCache {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<SensorChartCache>;
  if (record.version !== SENSOR_CHART_CACHE_VERSION) return false;
  if (typeof record.hardware_id !== "string") return false;
  if (typeof record.window_from !== "string" || typeof record.window_to !== "string") return false;
  if (!Array.isArray(record.series) || !record.series.every(isSeries)) return false;
  if (!record.intervals || typeof record.intervals !== "object") return false;
  const raw = (record.intervals as Record<string, unknown>).raw;
  if (!Array.isArray(raw) || !raw.every(isChartPoint)) return false;
  for (const interval of CHART_INTERVALS) {
    const points = (record.intervals as Record<string, unknown>)[interval.id];
    if (points != null && (!Array.isArray(points) || !points.every(isChartPoint))) return false;
  }
  return Array.isArray(record.dips);
}

export function parseChartIntervalId(value: unknown): ChartIntervalId {
  return isChartIntervalId(value) ? value : "raw";
}
