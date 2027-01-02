"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PYROLYSIS_CREDIT_MIN_TEMPERATURE_C } from "@krishecarbon/shared";
import { listKontikkis } from "../../network/kontikkis/actions";
import { HARDWARE_PORTS, readPort, type HardwarePort } from "../hardware-testing/ports";
import { hardwarePortFromKilnPortId } from "../production/productionHardware";
import {
  getReadingsForSensorModule,
  listLiveSensors,
  type LiveSensor,
  type SensorReadingDetail,
  type SensorReadingRow,
} from "./liveActions";
import { groupSensorModules, type SensorModule } from "./sensorModules";
import {
  EMPTY_SENSOR_NAMES,
  parseSensorNames,
  SENSOR_NAMES_KEY,
  sensorDisplayName,
} from "./sensorNames";
import { usePersistedState } from "@/hooks/usePersistedState";
import Modal from "@/components/Modal";
import type { KontikkiDetail } from "@/types";

const POLL_MS = 15_000;
const TABLE_PAGE = 50;
const GRAPH_INTERVAL_MS = 60_000;
const IST = "Asia/Kolkata";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SERIES_COLORS = [
  "var(--series-top)",
  "var(--series-middle)",
  "var(--series-bottom)",
  "var(--brand-dark)",
];
const AXIS = { fontSize: 12, fill: "var(--text-secondary)" };
const PREFERRED_FIELDS = [
  "received_at",
  "imei",
  "id",
  "lat",
  "latitude",
  "lon",
  "lng",
  "longitude",
  "gps",
  "satellites",
  "sat",
  "alt",
  "altitude",
  "speed",
  "heading",
];

type RangeKey = "today" | "day";

type AppliedRange = {
  key: string;
  from: string;
  to: string;
  followLive: boolean;
  day: string;
};

function formatWhen(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", { timeZone: IST });
}

function formatClock(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString("en-IN", {
    timeZone: IST,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function istYmd(date = new Date()) {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dayWindow(day: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - IST_OFFSET_MS;
  const end = start + 24 * 60 * 60 * 1000 - 1;
  if (!Number.isFinite(start)) return null;
  const today = istYmd();
  const followLive = day === today;
  return {
    day,
    from: new Date(start).toISOString(),
    to: new Date(followLive ? Date.now() : end).toISOString(),
    followLive,
  };
}

function displayValue(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map((item) => displayValue(item)).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function flatten(payload: Record<string, unknown> | null | undefined) {
  const flat: Record<string, string> = {};
  const walk = (value: unknown, prefix: string) => {
    if (value == null) return;
    if (Array.isArray(value)) {
      if (prefix) flat[prefix] = displayValue(value);
      return;
    }
    if (typeof value === "object") {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        walk(child, prefix ? `${prefix}.${key}` : key);
      }
      return;
    }
    if (prefix) flat[prefix] = String(value);
  };
  walk(payload, "");
  return flat;
}

function readingFields(reading: SensorReadingRow): Record<string, string> {
  return {
    received_at: formatWhen(reading.received_at),
    device_id: reading.device_id ?? "",
    ...flatten(reading.payload),
  };
}

function gpsLabel(payload: Record<string, unknown> | null | undefined) {
  const flat = flatten(payload);
  const lat = flat.lat ?? flat.latitude ?? flat.Lat ?? flat.Latitude;
  const lon = flat.lon ?? flat.lng ?? flat.longitude ?? flat.Lon ?? flat.Longitude;
  if (lat && lon && lat !== "0" && lon !== "0") return `${lat}, ${lon}`;
  if (flat.gps) return flat.gps;
  const gps = payload?.gps;
  if (Array.isArray(gps) && gps.length >= 2) return `${gps[0]}, ${gps[1]}`;
  return "No GPS fix";
}

function averageTemperatureGraph(
  rows: SensorReadingRow[],
  ports: HardwarePort[],
  intervalMs: number,
) {
  const buckets = new Map<
    number,
    { sums: Record<string, number>; counts: Record<string, number> }
  >();
  for (const reading of rows) {
    const at = Date.parse(reading.received_at);
    if (!Number.isFinite(at)) continue;
    const statuses = ports.map((port) => probeStatus(reading.payload, port));
    if (statuses.every((status) => status.state === "missing")) continue;
    const bucket = Math.floor(at / intervalMs) * intervalMs;
    let row = buckets.get(bucket);
    if (!row) {
      row = { sums: {}, counts: {} };
      buckets.set(bucket, row);
    }
    for (const status of statuses) {
      if (status.state !== "reading" || status.celsius == null) continue;
      row.sums[status.port] = (row.sums[status.port] ?? 0) + status.celsius;
      row.counts[status.port] = (row.counts[status.port] ?? 0) + 1;
    }
  }
  return [...buckets.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([bucket, row]) => {
      const point: Record<string, string | number | null> = {
        label: formatClock(new Date(bucket).toISOString()),
      };
      for (const port of ports) {
        const count = row.counts[port] ?? 0;
        point[port] = count > 0 ? Math.round((row.sums[port] / count) * 10) / 10 : null;
      }
      return point;
    });
}

function csvCell(value: string) {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function portChoicesFor(module: SensorModule | null): Array<{ portId: string; kilnCodes: string[] }> {
  if (!module) return [];
  const assigned = new Map<string, string[]>();
  for (const kiln of module.kontikkis) {
    if (!kiln.portId) continue;
    const codes = assigned.get(kiln.portId) ?? [];
    if (!codes.includes(kiln.code)) codes.push(kiln.code);
    assigned.set(kiln.portId, codes);
  }
  if (assigned.size === 0) {
    return HARDWARE_PORTS.map((port) => ({ portId: port.slice(1), kilnCodes: [] }));
  }
  return [...assigned.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([portId, kilnCodes]) => ({ portId, kilnCodes }));
}

type ProbeState = "reading" | "disconnected" | "missing";

interface ProbeStatus {
  port: HardwarePort;
  state: ProbeState;
  celsius: number | null;
  raw: string | null;
  text: string;
}

function isDisconnectedRaw(raw: string | null) {
  if (raw == null || raw.trim() === "") return false;
  const number = Number(raw);
  return Number.isFinite(number) && number <= -500;
}

function probeStatus(payload: Record<string, unknown> | null | undefined, port: HardwarePort): ProbeStatus {
  const value = readPort(payload, port, false);
  if (isDisconnectedRaw(value.raw) || (value.outOfRange && value.raw != null && Number(value.raw) <= -40)) {
    return {
      port,
      state: "disconnected",
      celsius: null,
      raw: value.raw,
      text: "Disconnected",
    };
  }
  if (value.celsius != null) {
    return {
      port,
      state: "reading",
      celsius: value.celsius,
      raw: value.raw,
      text: `${value.celsius.toFixed(1)} °C`,
    };
  }
  return {
    port,
    state: "missing",
    celsius: null,
    raw: value.raw,
    text: "No reading",
  };
}

function probesForModule(
  module: SensorModule | null,
  payload: Record<string, unknown> | null | undefined,
): Array<ProbeStatus & { kilnCodes: string[]; portId: string }> {
  if (!module) return [];
  const probes = portChoicesFor(module).map((choice) => {
    const port = hardwarePortFromKilnPortId(choice.portId);
    const status = port
      ? probeStatus(payload, port)
      : {
          port: "T1" as HardwarePort,
          state: "missing" as ProbeState,
          celsius: null,
          raw: null,
          text: "No reading",
        };
    return { ...status, kilnCodes: choice.kilnCodes, portId: choice.portId };
  });
  if (probes.every((probe) => probe.kilnCodes.length === 0)) {
    const active = probes.filter((probe) => probe.state !== "missing");
    return active.length > 0 ? active : probes.slice(0, 2);
  }
  return probes;
}

function probeLabel(probe: { kilnCodes: string[]; portId: string }) {
  const port = `Port ${probe.portId}`;
  if (probe.kilnCodes.length > 0) return `${probe.kilnCodes.join(", ")} · ${port}`;
  return `${port} · No kiln linked`;
}

function thermocoupleStatusText(state: ProbeState, live: boolean, readingText: string) {
  if (state === "reading") return live ? `${readingText} · Reading` : `Last ${readingText}`;
  if (state === "disconnected") {
    return live ? "Thermocouple not connected" : "Last: Thermocouple not connected";
  }
  return live ? "No reading" : "No recent reading";
}

function portColumnLabel(
  port: HardwarePort,
  choices: Array<{ portId: string; kilnCodes: string[] }>,
) {
  const choice = choices.find((item) => hardwarePortFromKilnPortId(item.portId) === port);
  if (!choice) return port;
  return probeLabel(choice);
}

function temperatureCells(reading: SensorReadingRow, ports: HardwarePort[]) {
  return ports.map((port) => probeStatus(reading.payload, port));
}

export default function LiveSensors() {
  const [sensors, setSensors] = useState<LiveSensor[]>([]);
  const [kontikkis, setKontikkis] = useState<KontikkiDetail[]>([]);
  const [kontikkisReady, setKontikkisReady] = useState(false);
  const [selectedImei, setSelectedImei] = useState<string | null>(null);
  const [selectedPort, setSelectedPort] = useState<string | null>(null);
  const [rangeKey, setRangeKey] = useState<RangeKey>("today");
  const [dayInput, setDayInput] = useState(istYmd());
  const [detail, setDetail] = useState<SensorReadingDetail | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [applied, setApplied] = useState<AppliedRange | null>(null);
  const [page, setPage] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [namesOpen, setNamesOpen] = useState(false);
  const [nameImei, setNameImei] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [nameSaved, setNameSaved] = useState(false);
  const [sensorNames, setSensorNames] = usePersistedState(
    SENSOR_NAMES_KEY,
    EMPTY_SENSOR_NAMES,
    parseSensorNames,
  );
  const latestRef = useRef<string | null>(null);

  const modules = useMemo(() => groupSensorModules(sensors, kontikkis), [sensors, kontikkis]);
  const selected = modules.find((module) => module.imei === selectedImei) ?? null;
  const portChoices = useMemo(() => {
    const choices = portChoicesFor(selected);
    if (!selected || selected.kontikkis.some((kiln) => kiln.portId)) return choices;
    const activeIds = new Set(
      probesForModule(selected, selected.latest_payload).map((probe) => probe.portId),
    );
    return choices.filter((choice) => activeIds.has(choice.portId));
  }, [selected]);
  const deviceKey = selected?.deviceIds.join("|") ?? "";
  const deviceIdsRef = useRef<string[]>([]);
  deviceIdsRef.current = selected?.deviceIds ?? [];
  const listReady = !loadingList && kontikkisReady;

  useEffect(() => {
    let cancelled = false;

    async function loadSensors() {
      try {
        const data = await listLiveSensors();
        if (cancelled) return;
        setSensors(data.sensors);
        if (data.error) setError(data.error);
        else setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load sensors");
        }
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    }

    void loadSensors();
    const timer = setInterval(() => void loadSensors(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    function openNames() {
      const firstImei = selectedImei || modules[0]?.imei || "";
      setNameImei(firstImei);
      setNameDraft(firstImei ? sensorDisplayName(firstImei, sensorNames) : "");
      setNameSaved(false);
      setNamesOpen(true);
    }
    window.addEventListener("krishe-open-sensor-names", openNames);
    return () => window.removeEventListener("krishe-open-sensor-names", openNames);
  }, [modules, selectedImei, sensorNames]);

  useEffect(() => {
    let cancelled = false;
    void listKontikkis()
      .then((kilns) => {
        if (!cancelled) setKontikkis(kilns);
      })
      .catch((err) => {
        if (!cancelled) {
          setKontikkis([]);
          setError(err instanceof Error ? err.message : "Failed to load kilns");
        }
      })
      .finally(() => {
        if (!cancelled) setKontikkisReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedImei) {
      setSelectedPort(null);
      return;
    }
    const ids = portChoices.map((item) => item.portId);
    setSelectedPort((current) => (current && ids.includes(current) ? current : null));
  }, [selectedImei, portChoices]);

  useEffect(() => {
    if (!selectedImei || !applied || !deviceKey) {
      setDetail(null);
      return;
    }
    const deviceIds = deviceIdsRef.current;
    let cancelled = false;
    let acceptAppend = false;
    const requestKey = applied.key;

    async function load(mode: "replace" | "append") {
      if (mode === "append" && !acceptAppend) return;
      if (mode === "replace") setLoadingDetail(true);
      const from =
        mode === "append" && latestRef.current
          ? new Date(Date.parse(latestRef.current) - 1000).toISOString()
          : applied!.from;
      const to = applied!.followLive ? new Date().toISOString() : applied!.to;
      try {
        const data = await getReadingsForSensorModule(deviceIds, { from, to });
        if (cancelled) return;
        if (data.error) {
          setError(data.error);
          if (mode === "replace") {
            setDetail({ device_id: deviceIds[0] ?? "", total: 0, readings: [] });
            setLoadedKey(requestKey);
          }
          return;
        }
        setDetail((current) => {
          const base = mode === "append" && current ? current.readings : [];
          const seen = new Set(base.map((reading) => reading.id));
          const readings = [...base];
          for (const reading of data.readings) {
            if (seen.has(reading.id)) continue;
            seen.add(reading.id);
            readings.push(reading);
          }
          readings.sort(
            (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at) || a.id.localeCompare(b.id),
          );
          const newest = readings[readings.length - 1]?.received_at ?? null;
          if (newest) latestRef.current = newest;
          return {
            device_id: data.device_id || deviceIds[0] || "",
            total: readings.length,
            readings,
          };
        });
        acceptAppend = true;
        setLoadedKey(requestKey);
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load readings");
        }
      } finally {
        if (!cancelled && mode === "replace") setLoadingDetail(false);
      }
    }

    void load("replace");
    const timer = applied.followLive ? setInterval(() => void load("append"), POLL_MS) : undefined;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [selectedImei, deviceKey, applied]);

  function applyWindow(next: AppliedRange) {
    setFormError(null);
    setPage(0);
    setDetail(null);
    setLoadedKey(null);
    latestRef.current = null;
    setApplied(next);
  }

  function loadDay(imei: string, day: string, nextRange: RangeKey) {
    const window = dayWindow(day);
    if (!window) {
      setFormError("Choose a day.");
      return;
    }
    setSelectedImei(imei);
    setRangeKey(nextRange);
    setDayInput(day);
    applyWindow({
      key: `${imei}|${day}|${window.from}`,
      from: window.from,
      to: window.to,
      followLive: window.followLive,
      day,
    });
  }

  function portsForImei(imei: string) {
    const sensorModule = modules.find((item) => item.imei === imei) ?? null;
    if (!sensorModule) return [];
    const choices = portChoicesFor(sensorModule);
    if (sensorModule.kontikkis.some((kiln) => kiln.portId)) return choices;
    const activeIds = new Set(
      probesForModule(sensorModule, sensorModule.latest_payload).map((probe) => probe.portId),
    );
    return choices.filter((choice) => activeIds.has(choice.portId));
  }

  function selectModule(imei: string, portId: string | null = null) {
    const choices = portsForImei(imei);
    const nextPort =
      portId && choices.some((choice) => choice.portId === portId)
        ? portId
        : choices.length === 1
          ? choices[0].portId
          : null;
    setSelectedPort(nextPort);
    loadDay(imei, istYmd(), "today");
  }

  function applyPreset(next: RangeKey) {
    if (!selected) return;
    if (next === "today") {
      loadDay(selected.imei, istYmd(), "today");
      return;
    }
    setRangeKey("day");
  }

  function applyDay(event?: FormEvent) {
    event?.preventDefault();
    if (!selected) return;
    loadDay(selected.imei, dayInput, "day");
  }

  const ready = Boolean(detail && loadedKey && applied && loadedKey === applied.key);
  const rawReadings = ready ? detail!.readings : [];
  const readings = rawReadings;
  const tablePorts = useMemo(() => {
    const linkedPorts = portChoices.flatMap((choice) => {
      const port = hardwarePortFromKilnPortId(choice.portId);
      return port ? [port] : [];
    });
    const selected = selectedPort ? hardwarePortFromKilnPortId(selectedPort) : null;
    if (selected) return [selected];
    return linkedPorts.length > 0 ? linkedPorts : [...HARDWARE_PORTS];
  }, [portChoices, selectedPort]);
  const graph = useMemo(() => {
    const ports = tablePorts;
    return {
      keys: ports,
      points: averageTemperatureGraph(readings, ports, GRAPH_INTERVAL_MS),
    };
  }, [readings, tablePorts]);
  const showCreditLine = graph.points.some((point) =>
    graph.keys.some((key) => {
      const value = point[key];
      return typeof value === "number" && value >= 250 && value <= 1300;
    }),
  );
  const newestFirst = useMemo(() => [...readings].reverse(), [readings]);
  const pageCount = Math.max(1, Math.ceil(newestFirst.length / TABLE_PAGE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = newestFirst.slice(safePage * TABLE_PAGE, (safePage + 1) * TABLE_PAGE);
  const selectedPortChoice = portChoices.find((item) => item.portId === selectedPort) ?? null;
  const latestReading = readings[readings.length - 1] ?? null;
  const latestPayload = latestReading?.payload ?? selected?.latest_payload ?? null;
  const latestProbes = probesForModule(selected, latestPayload);
  const disconnectedProbes = latestProbes.filter((probe) => probe.state === "disconnected");
  const plottedDisconnected = disconnectedProbes.filter((probe) => tablePorts.includes(probe.port));
  const extraColumns = useMemo(() => {
    const keys = new Set<string>();
    for (const reading of readings) {
      for (const key of Object.keys(flatten(reading.payload))) keys.add(key);
    }
    const temperatureKeys = new Set(
      [...keys].filter((key) => /^(t[1-4]|t[1-4]_c|top_c|middle_c|bottom_c|temperature|temp)$/i.test(key.split(".").pop() ?? key)),
    );
    const rest = [...keys].filter((key) => !temperatureKeys.has(key));
    return [
      ...PREFERRED_FIELDS.filter((key) => rest.includes(key)),
      ...rest.filter((key) => !PREFERRED_FIELDS.includes(key)).sort(),
    ];
  }, [readings]);
  const latestFields = latestPayload ? flatten(latestPayload) : {};

  function exportCsv() {
    if (!selected || readings.length === 0) return;
    const header = ["received_at", ...tablePorts.map((port) => `${port}_c`), ...extraColumns];
    const lines = readings.map((reading) => {
      const fields = readingFields(reading);
      const cells = temperatureCells(reading, tablePorts);
      return [
        csvCell(reading.received_at),
        ...cells.map((cell) =>
          csvCell(
            cell.state === "disconnected"
              ? "Thermocouple not connected"
              : cell.celsius != null
                ? String(cell.celsius)
                : "",
          ),
        ),
        ...extraColumns.map((column) => csvCell(fields[column] ?? "")),
      ].join(",");
    });
    const csv = [header.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${selected.imei}${selectedPort ? `-port-${selectedPort}` : ""}-${applied?.day ?? "day"}-readings.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-border bg-white p-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <label className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-text-secondary">Module IMEI</span>
            <select
              value={selectedImei ?? ""}
              onChange={(event) => {
                const imei = event.target.value;
                if (imei) selectModule(imei);
              }}
              className="min-h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-foreground"
            >
              <option value="">Select a module</option>
              {modules.map((module) => (
                <option key={module.imei} value={module.imei}>
                  {sensorDisplayName(module.imei, sensorNames)
                    ? `${sensorDisplayName(module.imei, sensorNames)} · ${module.imei}`
                    : module.imei}
                  {module.live ? " · Live" : " · Off"}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-text-secondary">Kontikki</span>
            <select
              value={selectedPort ?? ""}
              disabled={!selected}
              onChange={(event) => {
                setSelectedPort(event.target.value || null);
                setPage(0);
              }}
              className="min-h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-foreground disabled:opacity-40"
            >
              {!selected ? (
                <option value="">Select a module first</option>
              ) : (
                <option value="">Select a kiln port</option>
              )}
              {portChoices.map((item) => (
                <option key={item.portId} value={item.portId}>
                  {probeLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-text-secondary">Day</span>
            <select
              value={rangeKey}
              disabled={!selected}
              onChange={(event) => applyPreset(event.target.value as RangeKey)}
              className="min-h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-foreground disabled:opacity-40"
            >
              <option value="today">Today</option>
              <option value="day">Custom date</option>
            </select>
          </label>
        </div>
        {rangeKey === "day" && selected ? (
          <form onSubmit={applyDay} className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
            <label className="flex flex-col gap-2.5">
              <span className="text-xs font-medium text-text-secondary">Date</span>
              <input
                type="date"
                value={dayInput}
                onChange={(event) => setDayInput(event.target.value)}
                className="min-h-12 w-full rounded-xl border border-border px-3 text-base"
              />
            </label>
            <button type="submit" className="min-h-12 rounded-xl bg-brand-dark px-4 text-sm text-white">
              Load day
            </button>
          </form>
        ) : null}
        <p className="mt-3 text-xs text-text-secondary">
          Module order stays fixed by IMEI. A dark Module live bar means the sensor is sending now.
          Green kiln chips appear only while that module is live. If the module is off, the chips
          show the last stored temperature. Click a module to see both ports, then click a kiln
          port to open its graph and readings. A red chip means that kiln is linked and the
          thermocouple is not connected. Times are India Standard Time. Only the selected day is loaded.
        </p>
      </div>

      {error || formError ? (
        <div className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {formError || error}
        </div>
      ) : null}

      {!listReady ? (
        <div className="rounded-2xl border border-border bg-white p-4 text-sm text-text-secondary">
          Loading modules…
        </div>
      ) : modules.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-white p-4 text-sm text-text-secondary">
          {error ? "Sensor modules could not be loaded." : "No sensor modules stored yet."}
        </div>
      ) : (
        <div className="grid items-stretch gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {modules.map((module) => {
            const active = module.imei === selectedImei;
            const probes = probesForModule(module, module.latest_payload);
            return (
              <div
                key={module.imei}
                className={`flex h-full flex-col overflow-hidden rounded-2xl border bg-white ${
                  active ? "border-brand-dark ring-2 ring-brand-dark" : "border-border"
                }`}
              >
                <button
                  type="button"
                  onClick={() => selectModule(module.imei)}
                  className="min-h-12 w-full text-left"
                >
                  <div
                    className={`flex min-h-12 items-center justify-between gap-2.5 px-4 py-2.5 ${
                      module.live ? "bg-brand-dark text-white" : "border-b border-border bg-white text-foreground"
                    }`}
                  >
                    <span className="text-sm font-medium">{module.live ? "Module live" : "Module off"}</span>
                    <span className={`text-xs ${module.live ? "text-white" : "text-text-secondary"}`}>
                      {module.live ? "Sending now" : `Last packet ${formatWhen(module.last_at)}`}
                    </span>
                  </div>
                  <div className="px-4 pt-3">
                    <p className="truncate text-base font-medium text-foreground">
                      {sensorDisplayName(module.imei, sensorNames) || module.imei}
                    </p>
                    <p
                      className={`mt-1 truncate text-xs text-text-secondary ${
                        sensorDisplayName(module.imei, sensorNames) ? "" : "invisible"
                      }`}
                    >
                      {module.imei}
                    </p>
                  </div>
                </button>
                <div
                  className={`grid gap-2.5 px-4 py-3 ${
                    probes.length <= 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"
                  }`}
                >
                  {probes.length === 0 ? (
                    <p className="text-sm text-text-secondary">No kontikki attached</p>
                  ) : (
                    probes.map((probe) => (
                      <ProbeChip
                        key={`${module.imei}-${probe.portId}`}
                        label={probeLabel(probe)}
                        probe={probe}
                        live={module.live}
                        selected={active && selectedPort === probe.portId}
                        onClick={() => selectModule(module.imei, probe.portId)}
                      />
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!selected ? (
        <div className="rounded-2xl border border-dashed border-border bg-white p-8 text-center text-sm text-text-secondary">
          Select a module to see its kiln ports.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Metric
              label="Sensor"
              value={sensorDisplayName(selected.imei, sensorNames) || selected.imei}
            />
            <Metric label="IMEI" value={selected.imei} />
            <Metric
              label="Kontikki"
              value={
                selectedPortChoice
                  ? probeLabel(selectedPortChoice)
                  : selected.kontikkis.map((kiln) => kiln.code).join(", ") || "Select a kiln port"
              }
            />
            <Metric label="Module" value={selected.live ? "Module live" : "Module off"} />
            <Metric label="Readings today" value={ready ? String(readings.length) : "—"} />
            <Metric label="GPS" value={gpsLabel(latestPayload)} />
            <Metric
              label="Satellites"
              value={latestFields.satellites ?? latestFields.sat ?? latestFields.sats ?? "—"}
            />
            <Metric label="Last reading" value={formatWhen(latestReading?.received_at ?? selected.last_at)} />
            <Metric label="Day" value={applied?.day ?? "—"} />
          </div>
          <div
            className={`rounded-2xl px-4 py-3 ${
              selected.live ? "bg-brand-dark text-white" : "border border-border bg-white text-foreground"
            }`}
          >
            <p className="text-sm font-medium">{selected.live ? "Module live" : "Module off"}</p>
            <p className={`mt-1 text-xs ${selected.live ? "text-white" : "text-text-secondary"}`}>
              {selected.live
                ? "The sensor is sending now. Green kiln chips mean that thermocouple is reading. Red chips mean the kiln is linked and the thermocouple is not connected."
                : `The sensor is not sending. Last packet ${formatWhen(selected.last_at)}. Kiln chips show the last stored values.`}
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-white p-4">
            <p className="text-sm font-medium text-foreground">Select a kiln port</p>
            <p className="mt-1 text-xs text-text-secondary">
              Both ports on this module are listed below. Click one to see that kiln’s graph and
              raw readings.
            </p>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {latestProbes.map((probe) => (
                <ProbeChip
                  key={`detail-${probe.portId}`}
                  label={probeLabel(probe)}
                  probe={probe}
                  live={selected.live}
                  selected={selectedPort === probe.portId}
                  onClick={() => {
                    setSelectedPort(probe.portId);
                    setPage(0);
                  }}
                />
              ))}
            </div>
          </div>
          {selected.live && disconnectedProbes.length > 0 ? (
            <p className="rounded-xl bg-status-error-bg px-3 py-2 text-sm font-medium text-status-error">
              {disconnectedProbes
                .map((probe) => `${probeLabel(probe)}: Thermocouple not connected`)
                .join(" ")}
            </p>
          ) : null}
          {!selectedPort ? (
            <div className="rounded-2xl border border-dashed border-border bg-white p-8 text-center text-sm text-text-secondary">
              Select a kiln port to see its graph and raw readings.
            </div>
          ) : !ready ? (
            <div className="rounded-2xl border border-border bg-white p-8 text-center text-sm text-text-secondary">
              {loadingDetail ? "Loading readings for this day…" : "Choose a day."}
            </div>
          ) : null}
          {selectedPort && ready && Object.keys(latestFields).length > 0 ? (
            <div className="rounded-2xl border border-border bg-white p-4">
              <p className="text-xs uppercase tracking-wide text-text-secondary">Latest sensor payload</p>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(latestFields).map(([key, value]) => (
                  <p key={key} className="truncate text-sm text-foreground">
                    <span className="text-text-secondary">{key}: </span>
                    {value || "—"}
                  </p>
                ))}
              </div>
            </div>
          ) : null}
          {selectedPort && ready ? (
          <>
          <p className="text-sm text-text-secondary">
            {selectedPortChoice ? probeLabel(selectedPortChoice) : `Port ${selectedPort}`}
            {" · "}
            {formatWhen(applied?.from)} to{" "}
            {formatWhen(applied?.followLive ? latestRef.current ?? applied.to : applied?.to)}
            {applied?.followLive ? " · including new readings" : ""}
          </p>

          {graph.keys.length === 0 || readings.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-white p-8 text-center text-sm text-text-secondary">
              No readings for this day.
            </div>
          ) : graph.points.every((point) => graph.keys.every((key) => point[key] == null)) ? (
            <div className="rounded-2xl border border-dashed border-border bg-white p-8 text-center text-sm text-text-secondary">
              No thermocouple temperatures for this day.
            </div>
          ) : (
            <div className="rounded-2xl border border-border bg-white p-4">
              <p className="mb-2 text-xs text-text-secondary">
                Graph shows the average temperature for each minute. GPS and cache packets are left
                off so the curve stays continuous.
              </p>
              {plottedDisconnected.length > 0 ? (
                <p className="mb-2 text-xs text-text-secondary">
                  Thermocouples that are not connected are left off the graph. Only kiln probes with a real
                  temperature are plotted.
                </p>
              ) : null}
              <ResponsiveContainer width="100%" height={320}>
                <LineChart data={graph.points} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="label" tick={AXIS} minTickGap={24} />
                  <YAxis
                    tick={AXIS}
                    width={64}
                    label={{
                      value: "Temperature (°C)",
                      angle: -90,
                      position: "insideLeft",
                      style: { fill: "var(--text-secondary)", fontSize: 12 },
                    }}
                  />
                  {showCreditLine ? (
                    <ReferenceLine
                      y={PYROLYSIS_CREDIT_MIN_TEMPERATURE_C}
                      stroke="var(--status-warning)"
                      strokeDasharray="4 4"
                      label={{
                        value: `${PYROLYSIS_CREDIT_MIN_TEMPERATURE_C}°C`,
                        fill: "var(--status-warning)",
                        fontSize: 12,
                      }}
                    />
                  ) : null}
                  <Tooltip />
                  <Legend />
                  {graph.keys.map((key, index) => (
                    <Line
                      key={key}
                      type="monotone"
                      dataKey={key}
                      name={portColumnLabel(key, portChoices)}
                      stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                      dot={false}
                      connectNulls={false}
                      isAnimationActive={false}
                      strokeWidth={2}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <p className="text-sm text-text-secondary">
              {readings.length === 0
                ? "No readings for this day."
                : `Rows ${safePage * TABLE_PAGE + 1}–${Math.min((safePage + 1) * TABLE_PAGE, newestFirst.length)} of ${newestFirst.length}`}
            </p>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={exportCsv}
                disabled={readings.length === 0}
                className="min-h-12 rounded-xl border border-brand-dark px-4 text-sm text-brand-dark disabled:opacity-40"
              >
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(0, current - 1))}
                disabled={safePage === 0}
                className="min-h-12 rounded-xl border border-border px-4 text-sm text-brand-dark disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                disabled={safePage >= pageCount - 1}
                className="min-h-12 rounded-xl border border-border px-4 text-sm text-brand-dark disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>

          <div className="max-h-[32rem] overflow-auto rounded-2xl border border-border bg-white">
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 bg-white text-xs uppercase tracking-wide text-text-secondary">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">Time</th>
                  {tablePorts.map((port) => (
                    <th key={port} className="whitespace-nowrap px-3 py-2 font-medium">
                      {portColumnLabel(port, portChoices)}
                    </th>
                  ))}
                  {extraColumns.map((column) => (
                    <th key={column} className="whitespace-nowrap px-3 py-2 font-medium">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 ? (
                  <tr>
                    <td
                      className="px-3 py-6 text-text-secondary"
                      colSpan={tablePorts.length + extraColumns.length + 1}
                    >
                      No readings for this module on the selected day.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((reading) => {
                    const fields = readingFields(reading);
                    return (
                      <tr key={reading.id} className="border-t border-border">
                        <td className="whitespace-nowrap px-3 py-2 text-foreground">
                          {formatWhen(reading.received_at)}
                        </td>
                        {temperatureCells(reading, tablePorts).map((cell) => (
                          <td
                            key={cell.port}
                            className={`whitespace-nowrap px-3 py-2 ${
                              cell.state === "disconnected"
                                ? "font-medium text-status-error"
                                : cell.state === "reading"
                                  ? "font-medium text-status-success"
                                  : "text-foreground"
                            }`}
                          >
                            {cell.state === "disconnected" ? "Thermocouple not connected" : cell.text}
                          </td>
                        ))}
                        {extraColumns.map((column) => (
                          <td key={column} className="whitespace-nowrap px-3 py-2 text-foreground">
                            {fields[column] || "—"}
                          </td>
                        ))}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          </>
          ) : null}
        </div>
      )}

      <Modal
        open={namesOpen}
        onClose={() => setNamesOpen(false)}
        title="Name sensors"
        footer={
          <>
            <button
              type="button"
              onClick={() => setNamesOpen(false)}
              className="min-h-12 rounded-xl border border-border px-4 text-sm text-brand-dark"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!nameImei}
              onClick={() => {
                const next = { ...sensorNames };
                const name = nameDraft.trim();
                if (name) next[nameImei] = name;
                else delete next[nameImei];
                setSensorNames(next);
                setNameSaved(true);
              }}
              className="min-h-12 rounded-xl bg-brand-dark px-4 text-sm text-white disabled:opacity-40"
            >
              Save name
            </button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          Pick an IMEI, then give it a readable name such as Krishe sensor 01. The IMEI stays on
          the card under the name.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-text-secondary">Sensor IMEI</span>
            <select
              value={nameImei}
              onChange={(event) => {
                const imei = event.target.value;
                setNameImei(imei);
                setNameDraft(imei ? sensorDisplayName(imei, sensorNames) : "");
                setNameSaved(false);
              }}
              className="min-h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-foreground"
            >
              <option value="">Select a sensor</option>
              {modules.map((sensorModule) => (
                <option key={sensorModule.imei} value={sensorModule.imei}>
                  {sensorDisplayName(sensorModule.imei, sensorNames)
                    ? `${sensorDisplayName(sensorModule.imei, sensorNames)} · ${sensorModule.imei}`
                    : sensorModule.imei}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-text-secondary">Sensor name</span>
            <input
              value={nameDraft}
              disabled={!nameImei}
              onChange={(event) => {
                setNameDraft(event.target.value);
                setNameSaved(false);
              }}
              placeholder={
                nameImei
                  ? `Krishe sensor ${String(
                      Math.max(
                        1,
                        modules.findIndex((sensorModule) => sensorModule.imei === nameImei) + 1,
                      ),
                    ).padStart(2, "0")}`
                  : "Krishe sensor 01"
              }
              className="min-h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-foreground disabled:opacity-40"
            />
          </label>
        </div>
        {nameSaved ? (
          <p className="mt-3 text-sm text-status-success">
            Saved. Pick another IMEI to name the next sensor.
          </p>
        ) : null}
      </Modal>
    </section>
  );
}

function ProbeChip({
  label,
  probe,
  live,
  selected = false,
  onClick,
}: {
  label: string;
  probe: ProbeStatus;
  live: boolean;
  selected?: boolean;
  onClick?: () => void;
}) {
  const tone = !live
    ? probe.state === "disconnected"
      ? "border-status-error/30 bg-white text-status-error"
      : "border-border bg-white text-foreground"
    : probe.state === "reading"
      ? "border-status-success/30 bg-status-success-bg text-status-success"
      : probe.state === "disconnected"
        ? "border-status-error/30 bg-status-error-bg text-status-error"
        : "border-border bg-white text-text-secondary";
  const value = thermocoupleStatusText(probe.state, live, probe.text);
  const className = `min-h-12 w-full min-w-0 overflow-hidden rounded-xl border px-3 py-2 text-left ${tone} ${
    selected ? "ring-2 ring-brand-dark" : ""
  }`;
  const body = (
    <>
      <p className="break-words text-xs font-medium">{label}</p>
      <p className="mt-1 break-words text-sm font-medium">{value}</p>
    </>
  );
  if (!onClick) return <div className={className}>{body}</div>;
  return (
    <button type="button" onClick={onClick} className={className}>
      {body}
    </button>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-white px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-text-secondary">{label}</p>
      <p className="mt-1 truncate text-sm text-foreground">{value}</p>
    </div>
  );
}
