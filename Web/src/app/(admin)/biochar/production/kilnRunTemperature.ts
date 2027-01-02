import { getKontikki } from "../../network/kontikkis/actions";
import { flattenPayload, type HardwarePort } from "../hardware-testing/ports";
import { getProductionHardwareReadings, listLiveSensors } from "../sensor-data/liveActions";
import { getPyrolysisBatch } from "./actions";
import {
  hardwarePortFromKilnPortId,
  kilnReadingsNeedPort,
  productionPhotoMarks,
  productionSensorWindow,
  readingInstantMs,
  readingsForKilnPort,
  seriesLabel,
  type HardwareChartPoint,
  type HardwareReading,
  type HardwareSeries,
} from "./productionHardware";
import type { PyrolysisBatchDetail, PyrolysisBatchListItem } from "./productionLib";
import { chartCacheMatches } from "./sensorChartCache";
import { readSensorChartCache } from "./sensorChartStore";

const TEMPERATURE_MIN = -40;
const TEMPERATURE_MAX = 1300;
const CONCURRENCY = 4;

export interface KilnRunTemperatureReading {
  atMs: number;
  celsius: number;
  top?: number | null;
  middle?: number | null;
  bottom?: number | null;
}

export interface KilnRunTemperatureTrace {
  source: "Kiln sensor" | "Temperature log";
  sensor: string | null;
  probe: string;
  readings: KilnRunTemperatureReading[];
}

export interface KilnRunTemperature {
  traces: KilnRunTemperatureTrace[];
  readingCount: number;
  status: string;
}

type KontikkiSensor = { moduleId: string | null; portId: string | null };
type SensorList = Awaited<ReturnType<typeof listLiveSensors>>;

function bareKey(key: string): string {
  return (key.split(".").pop() ?? key).toLowerCase();
}

function portOfKey(key: string): HardwarePort | null {
  const match = /(?:^|_)t([1-4])(?:_c)?$/.exec(bareKey(key));
  return match ? (`T${match[1]}` as HardwarePort) : null;
}

function isTemperatureKey(key: string): boolean {
  return portOfKey(key) != null || bareKey(key).includes("temp");
}

function celsius(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < TEMPERATURE_MIN || number > TEMPERATURE_MAX) return null;
  return number;
}

/** The probe on this kiln's port when it is present, otherwise every temperature field. */
function chosenKeys(keys: string[], portId: string | null): string[] {
  const temperatures = keys.filter(isTemperatureKey);
  const port = hardwarePortFromKilnPortId(portId);
  if (port) {
    const own = temperatures.filter((key) => portOfKey(key) === port);
    if (own.length > 0) return own.slice(0, 1);
  }
  return temperatures;
}

function probeLabel(key: string, keys: string[]): string {
  const port = portOfKey(key);
  const label = port ? `Probe ${port.slice(1)}` : seriesLabel(key);
  const clash = keys.some((other) => other !== key && !portOfKey(other) && seriesLabel(other) === label);
  return clash ? `${label} (${bareKey(key)})` : label;
}

function tracesFromCache(
  series: HardwareSeries[],
  points: HardwareChartPoint[],
  portId: string | null,
  sensor: string | null,
): KilnRunTemperatureTrace[] {
  const keys = chosenKeys(series.map((item) => item.key), portId);
  return keys.flatMap((key) => {
    const readings = points.flatMap((point) => {
      const value = celsius(point[key]);
      return value == null || !Number.isFinite(point.x) ? [] : [{ atMs: point.x, celsius: value }];
    });
    return readings.length > 0
      ? [{ source: "Kiln sensor" as const, sensor, probe: probeLabel(key, keys), readings }]
      : [];
  });
}

function tracesFromReadings(
  source: HardwareReading[],
  portId: string | null,
  sensor: string | null,
): KilnRunTemperatureTrace[] {
  const rows = source
    .map((reading) => ({ atMs: readingInstantMs(reading), flat: flattenPayload(reading.payload) }))
    .filter((row) => Number.isFinite(row.atMs))
    .sort((a, b) => a.atMs - b.atMs);
  const found = new Set<string>();
  for (const row of rows) {
    for (const [key, value] of Object.entries(row.flat)) {
      if (isTemperatureKey(key) && celsius(value) != null) found.add(key);
    }
  }
  const keys = chosenKeys([...found], portId);
  return keys.flatMap((key) => {
    const readings = rows.flatMap((row) => {
      const value = celsius(row.flat[key]);
      return value == null ? [] : [{ atMs: row.atMs, celsius: value }];
    });
    return readings.length > 0
      ? [{ source: "Kiln sensor" as const, sensor, probe: probeLabel(key, keys), readings }]
      : [];
  });
}

function logTraces(batch: PyrolysisBatchDetail): KilnRunTemperatureTrace[] {
  return (batch.sensor_logs ?? []).flatMap((log) => {
    const readings = (log.readings ?? []).flatMap((reading) => {
      const atMs = Date.parse(reading.recorded_at);
      if (!Number.isFinite(atMs) || !Number.isFinite(reading.temperature)) return [];
      return [
        {
          atMs,
          celsius: reading.temperature,
          top: reading.top_c,
          middle: reading.middle_c,
          bottom: reading.bottom_c,
        },
      ];
    });
    if (readings.length === 0) return [];
    return [
      {
        source: "Temperature log" as const,
        sensor: log.kiln_id || null,
        probe: log.batch_name?.trim() || "Temperature log",
        readings,
      },
    ];
  });
}

async function hardwareTraces(
  batch: PyrolysisBatchDetail,
  kontikki: KontikkiSensor,
  sensors: () => Promise<SensorList>,
): Promise<{ traces: KilnRunTemperatureTrace[]; note: string | null }> {
  const hardwareId = batch.hardware_id?.trim() || kontikki.moduleId;
  if (!hardwareId) return { traces: [], note: "This kiln has no hardware id." };
  const window = productionSensorWindow(productionPhotoMarks(batch));
  if (!window) return { traces: [], note: "This run has no photo times for the sensor window." };

  const incompleteNote = "The start of the curve may be missing.";
  const saved = await readSensorChartCache(batch.id).catch(() => null);
  if (
    saved &&
    chartCacheMatches(saved, {
      hardwareId,
      portId: kontikki.portId,
      windowFrom: window.from,
      windowTo: window.to,
    })
  ) {
    const traces = tracesFromCache(
      saved.series,
      saved.intervals.raw,
      kontikki.portId,
      saved.device_id ?? hardwareId,
    );
    if (traces.length > 0) return { traces, note: saved.incomplete ? incompleteNote : null };
  }

  const result = await getProductionHardwareReadings(hardwareId, window.from, window.to, await sensors());
  if (result.error) return { traces: [], note: `Could not load sensor readings: ${result.error}` };
  if (kilnReadingsNeedPort(result.readings, kontikki.portId)) {
    return { traces: [], note: "This kiln has no port, so its probe cannot be separated." };
  }
  const traces = tracesFromReadings(
    readingsForKilnPort(result.readings, kontikki.portId),
    kontikki.portId,
    result.device_id ?? hardwareId,
  );
  if (traces.length === 0) return { traces, note: "No temperature readings for this run." };
  return { traces, note: result.incomplete ? incompleteNote : null };
}

/** Temperature for each kiln run, using the same sensor window and port as the run's chart. */
export async function loadKilnRunTemperatures(
  batches: PyrolysisBatchListItem[],
  preloaded?: Map<string, PyrolysisBatchDetail>,
): Promise<Map<string, KilnRunTemperature>> {
  const kontikkis = new Map<string, Promise<KontikkiSensor>>();
  let sensorList: Promise<SensorList> | null = null;
  const sensors = () => (sensorList ??= listLiveSensors());

  const kontikkiFor = (id: string) => {
    let pending = kontikkis.get(id);
    if (!pending) {
      pending = getKontikki(id).then((kontikki) => ({
        moduleId: kontikki.module_id?.trim() || null,
        portId: kontikki.port_id?.trim() || null,
      }));
      kontikkis.set(id, pending);
    }
    return pending;
  };

  const results = new Map<string, KilnRunTemperature>();
  let next = 0;
  async function worker() {
    while (next < batches.length) {
      const item = batches[next];
      next += 1;
      try {
        const batch = preloaded?.get(item.id) ?? (await getPyrolysisBatch(item.id));
        const hardware = await kontikkiFor(batch.kontikki_id)
          .then((kontikki) => hardwareTraces(batch, kontikki, sensors))
          .catch((err: unknown) => ({
          traces: [] as KilnRunTemperatureTrace[],
          note: `Could not load sensor readings: ${err instanceof Error ? err.message : "unknown error"}`,
        }));
        const logs = logTraces(batch);
        const traces = [...hardware.traces, ...logs];
        const readingCount = traces.reduce((sum, trace) => sum + trace.readings.length, 0);
        let status = hardware.note ?? "Included";
        if (hardware.traces.length > 0 && hardware.note) status = `Included. ${hardware.note}`;
        if (hardware.traces.length === 0 && logs.length > 0) {
          status = `Temperature log only. ${hardware.note ?? ""}`.trim();
        }
        results.set(item.id, { traces, readingCount, status });
      } catch (err) {
        results.set(item.id, {
          traces: [],
          readingCount: 0,
          status: `Could not load this run: ${err instanceof Error ? err.message : "unknown error"}`,
        });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, () => worker()));
  return results;
}
