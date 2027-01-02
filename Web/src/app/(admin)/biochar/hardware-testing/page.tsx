"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import PageHeader from "@/components/PageHeader";
import { listHardwareImeis, loadHardwareTest, type HardwareTestLoad } from "./actions";
import {
  HARDWARE_PORTS,
  payloadHasPortFields,
  readPort,
  type HardwarePort,
} from "./ports";

const PORT_STROKE: Record<HardwarePort, string> = {
  T1: "var(--brand-dark)",
  T2: "var(--brand-green)",
  T3: "var(--series-middle)",
  T4: "var(--series-bottom)",
};

const POLL_MS = 5_000;
const CHART_POINTS = 800;
const RAW_PAGE = 25;
const SAVED_IMEI_KEY = "krishe-hardware-test-imeis";
const IST = "Asia/Kolkata";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const AXIS = { fontSize: 12, fill: "var(--text-secondary)" };

const IST_DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const IST_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function formatWhen(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${IST_DATE.format(date)} IST`;
}

function formatClock(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return IST_CLOCK.format(date);
}

function istYmd(date = new Date()) {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function mergeReadings(
  current: HardwareTestLoad,
  incoming: HardwareTestLoad,
): HardwareTestLoad {
  const seen = new Set(current.readings.map((reading) => reading.id));
  const readings = [...current.readings];
  for (const reading of incoming.readings) {
    if (seen.has(reading.id)) continue;
    seen.add(reading.id);
    readings.push(reading);
  }
  readings.sort(
    (a, b) => Date.parse(a.received_at) - Date.parse(b.received_at) || a.id.localeCompare(b.id),
  );
  return {
    ...incoming,
    window_from: current.window_from ?? incoming.window_from,
    readings,
  };
}

function readSavedImeis() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SAVED_IMEI_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0))];
  } catch {
    return [];
  }
}

function writeSavedImeis(imeis: string[]) {
  window.localStorage.setItem(SAVED_IMEI_KEY, JSON.stringify(imeis));
}

function sample<T>(rows: T[], maxPoints: number) {
  if (rows.length <= maxPoints) return rows;
  const last = rows.length - 1;
  const seen = new Set<number>();
  const indexes: number[] = [];
  for (let i = 0; i < maxPoints; i += 1) {
    const index = Math.round((i * last) / (maxPoints - 1));
    if (seen.has(index)) continue;
    seen.add(index);
    indexes.push(index);
  }
  return indexes.map((index) => rows[index]);
}

export default function HardwareTestingPage() {
  const [hardwareId, setHardwareId] = useState("");
  const [savedImeis, setSavedImeis] = useState<string[]>([]);
  const [imeiOptions, setImeiOptions] = useState<{ imei: string; live: boolean; last_at: string | null }[]>([]);
  const [selectedPorts, setSelectedPorts] = useState<HardwarePort[]>([...HARDWARE_PORTS]);
  const [query, setQuery] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<HardwareTestLoad | null>(null);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [rawPage, setRawPage] = useState(0);
  const latestRef = useRef<string | null>(null);
  const loadedDayRef = useRef<string | null>(null);

  useEffect(() => {
    setSavedImeis(readSavedImeis());
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadOptions() {
      const options = await listHardwareImeis();
      if (!cancelled) setImeiOptions(options);
    }
    void loadOptions();
    const timer = window.setInterval(() => void loadOptions(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!query) return;
    const id = query;
    let cancelled = false;
    let generation = 0;
    let inFlight = false;

    async function load(initial: boolean) {
      if (!initial && inFlight) return;
      const ticket = ++generation;
      const today = istYmd();
      const replace = initial || loadedDayRef.current !== today;
      inFlight = true;
      if (replace) setLoading(true);
      try {
        const next = await loadHardwareTest(
          id,
          replace ? undefined : { since: latestRef.current },
        );
        if (cancelled || ticket !== generation) return;
        if (replace || !next.error) {
          setResult((current) =>
            replace || !current || current.device_id !== next.device_id
              ? next
              : mergeReadings(current, next),
          );
          latestRef.current = next.readings.at(-1)?.received_at ?? latestRef.current;
          loadedDayRef.current = today;
        }
      } finally {
        if (ticket === generation) {
          inFlight = false;
          if (!cancelled) setLoading(false);
        }
      }
    }

    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [attempt, query]);

  function startTest(id: string) {
    const trimmed = id.trim();
    if (!trimmed) {
      setFormError("Choose or enter an IMEI.");
      return;
    }
    setHardwareId(trimmed);
    setFormError(null);
    setRawPage(0);
    setResult(null);
    setLoading(true);
    setQuery(trimmed);
    latestRef.current = null;
    loadedDayRef.current = null;
    setAttempt((current) => current + 1);
    setSavedImeis((current) => {
      if (current.includes(trimmed)) return current;
      const next = [trimmed, ...current];
      writeSavedImeis(next);
      return next;
    });
  }

  function removeImei(id: string) {
    setSavedImeis((current) => {
      const next = current.filter((item) => item !== id);
      writeSavedImeis(next);
      return next;
    });
    if (query === id) {
      setQuery(null);
      setResult(null);
      setHardwareId("");
      setLoading(false);
      latestRef.current = null;
      loadedDayRef.current = null;
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    startTest(hardwareId);
  }

  function togglePort(port: HardwarePort) {
    setSelectedPorts((current) =>
      current.includes(port)
        ? current.filter((item) => item !== port)
        : HARDWARE_PORTS.filter((item) => item === port || current.includes(item)),
    );
  }

  const readings = result?.readings ?? [];
  const hasPortFields = useMemo(
    () => readings.some((reading) => payloadHasPortFields(reading.payload)),
    [readings],
  );

  const plotted = useMemo(() => {
    return readings.flatMap((reading) => {
      const point: { label: string; at: string } & Record<HardwarePort, number | null> = {
        label: formatClock(reading.received_at),
        at: reading.received_at,
        T1: null,
        T2: null,
        T3: null,
        T4: null,
      };
      let any = false;
      for (const item of HARDWARE_PORTS) {
        const value = readPort(reading.payload, item, item === "T1" && !hasPortFields);
        const plottedValue = value.celsius ?? (value.outOfRange ? Number(value.raw) : null);
        point[item] = Number.isFinite(plottedValue) ? plottedValue : null;
        if (selectedPorts.includes(item) && point[item] != null) any = true;
      }
      return any ? [point] : [];
    });
  }, [hasPortFields, readings, selectedPorts]);

  const charts = selectedPorts.map((port) => {
    const rows = plotted.filter((point) => point[port] != null);
    return { port, rows: sample(rows, CHART_POINTS), total: rows.length };
  });
  const newestFirst = [...readings].reverse();
  const rawPages = Math.max(1, Math.ceil(newestFirst.length / RAW_PAGE));
  const safeRawPage = Math.min(rawPage, rawPages - 1);
  const rawRows = newestFirst.slice(safeRawPage * RAW_PAGE, safeRawPage * RAW_PAGE + RAW_PAGE);
  const latest = readings.at(-1);
  const latestPorts = selectedPorts.map((item) => ({
    port: item,
    reading: latest ? readPort(latest.payload, item, item === "T1" && !hasPortFields) : null,
  }));
  const usingSingleTemperature = latestPorts.some((item) => item.reading?.usedSingleTemperature);

  const error = formError || result?.error || null;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Hardware testing"
        description="Type an IMEI and test it. A tested IMEI stays in the list until you remove it. Each selected port is plotted on its own graph. Only today's readings are loaded."
        action={
          <DownloadExcelButton
            filename="hardware-test.xlsx"
            sheet="Readings"
            columns={[
              { label: "Received", value: (row) => formatWhen(row.received_at) },
              { label: "Device", key: "device_id" },
              ...HARDWARE_PORTS.map((port) => ({
                label: port,
                value: (row: (typeof readings)[number]) =>
                  readPort(row.payload, port, port === "T1" && !payloadHasPortFields(row.payload))
                    .celsius,
              })),
            ]}
            rows={readings}
          />
        }
      />

      <form
        onSubmit={onSubmit}
        className="space-y-4 rounded-2xl border border-border bg-white p-4"
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <label className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-text-secondary">IMEI</span>
            {savedImeis.length > 0 ? (
              <ul className="flex flex-wrap gap-2.5">
                {savedImeis.map((imei) => {
                  const known = imeiOptions.find((option) => option.imei === imei);
                  const active = query === imei;
                  return (
                    <li key={imei} className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => startTest(imei)}
                        className={`min-h-12 rounded-xl border px-4 text-sm ${
                          active
                            ? "border-brand-dark bg-brand-dark text-white"
                            : "border-border bg-white text-brand-dark"
                        }`}
                      >
                        {active ? `Testing ${imei}` : imei}
                        {known ? ` · ${known.live ? "Online" : "Offline"}` : ""}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${imei}`}
                        onClick={() => removeImei(imei)}
                        className="min-h-12 min-w-12 rounded-xl border border-border bg-white px-3 text-sm text-brand-dark"
                      >
                        Remove
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-text-secondary">No IMEI saved yet. Test one to keep it here.</p>
            )}
            <input
              value={hardwareId}
              onChange={(event) => setHardwareId(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Module ID or IMEI"
              className="min-h-12 w-full rounded-xl border border-border px-3 text-base"
            />
          </label>
          <button
            type="submit"
            disabled={loading}
            className="min-h-14 rounded-xl bg-brand-dark px-6 text-sm text-white disabled:opacity-40"
          >
            {loading ? "Testing…" : "Test"}
          </button>
        </div>
        <fieldset className="space-y-2.5">
          <legend className="text-xs font-medium text-text-secondary">Ports</legend>
          <div className="flex flex-wrap gap-2.5">
            {HARDWARE_PORTS.map((item) => {
              const active = selectedPorts.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={active}
                  onClick={() => togglePort(item)}
                  className={`min-h-12 min-w-16 rounded-xl border px-4 text-sm ${
                    active
                      ? "border-brand-dark bg-brand-dark text-white"
                      : "border-border bg-white text-brand-dark"
                  }`}
                >
                  {active ? `Selected ${item}` : item}
                </button>
              );
            })}
          </div>
        </fieldset>
      </form>

      {error ? (
        <div className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {error}
        </div>
      ) : null}

      {!query ? (
        <div className="rounded-2xl border border-dashed border-border bg-brand-surface p-8 text-center text-sm text-text-secondary">
          Enter the ID printed for the sensor box, choose one or more ports, then test.
        </div>
      ) : loading && !result ? (
        <div className="rounded-2xl border border-border bg-white p-8 text-center text-sm text-text-secondary">
          Loading readings…
        </div>
      ) : result && !result.error ? (
        <section className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Metric label="Sensor" value={result.device_id ?? "—"} />
            <ConnectionStatus online={result.live} lastAt={result.last_at} />
            <Metric label="Readings today" value={String(readings.length)} />
          </div>
          {selectedPorts.length === 0 ? (
            <p className="text-sm text-text-secondary">Select at least one port.</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {latestPorts.map((item) => (
                <Metric key={item.port} label={item.port} value={portValueText(item.reading)} />
              ))}
            </div>
          )}
          <p className="text-sm text-text-secondary">
            {formatWhen(result.window_from)} to {formatWhen(result.window_to)}
            {result.last_at ? ` · last stored ${formatWhen(result.last_at)}` : ""}
            {` · ${result.stored_count.toLocaleString("en-IN")} stored in total · times are IST`}
          </p>
          {usingSingleTemperature ? (
            <p className="text-sm text-text-secondary">
              This box is still sending one temperature, with no T1–T4 fields. It is plotted on T1.
              T2, T3, and T4 stay empty until those ports are in the payload.
            </p>
          ) : null}

          <div className="space-y-4">
            <div className="min-w-0 space-y-2.5">
              <h2 className="text-sm uppercase tracking-wide text-text-secondary">Temperature</h2>
              {selectedPorts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-brand-surface p-8 text-center text-sm text-text-secondary">
                  Select at least one port.
                </div>
              ) : readings.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-brand-surface p-8 text-center text-sm text-text-secondary">
                  No readings stored for this box today.
                </div>
              ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                  {charts.map((chart) => (
                    <PortChart key={chart.port} port={chart.port} rows={chart.rows} total={chart.total} />
                  ))}
                </div>
              )}
            </div>

            <section className="min-w-0 space-y-2.5">
                <h2 className="text-sm uppercase tracking-wide text-text-secondary">Raw entries</h2>
                <p className="text-sm text-foreground">
                  Latest packet {latest ? formatWhen(latest.received_at) : "—"}
                </p>
                <pre className="max-h-64 overflow-auto rounded-2xl border border-border bg-white p-4 text-xs text-foreground">
                  {latest ? JSON.stringify(latest.payload, null, 2) : "No payload"}
                </pre>
                <p className="text-xs text-text-secondary">
                  Every stored packet for this IMEI today, newest first. Times are IST.
                </p>
                <div className="max-h-[32rem] overflow-auto rounded-2xl border border-border bg-white">
                  <table className="min-w-full text-left text-sm">
                    <thead className="sticky top-0 bg-brand-surface text-xs uppercase tracking-wide text-text-secondary">
                      <tr>
                        <th className="px-3 py-2 font-medium">Time (IST)</th>
                        {HARDWARE_PORTS.map((item) => (
                          <th key={item} className="px-3 py-2 font-medium">
                            {item}
                          </th>
                        ))}
                        <th className="px-3 py-2 font-medium">Raw payload</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rawRows.length === 0 ? (
                        <tr>
                          <td className="px-3 py-6 text-text-secondary" colSpan={6}>
                            No raw entries today.
                          </td>
                        </tr>
                      ) : (
                        rawRows.map((reading) => (
                          <tr key={reading.id} className="border-t border-border align-top">
                            <td className="whitespace-nowrap px-3 py-2 text-foreground">
                              {formatWhen(reading.received_at)}
                            </td>
                            {HARDWARE_PORTS.map((item) => {
                              const cell = readPort(reading.payload, item, item === "T1" && !hasPortFields);
                              return (
                                <td key={item} className="whitespace-nowrap px-3 py-2 text-foreground">
                                  {cell.raw ?? "—"}
                                </td>
                              );
                            })}
                            <td className="px-3 py-2 text-foreground">
                              <pre className="max-w-xl whitespace-pre-wrap text-xs">
                                {JSON.stringify(reading.payload)}
                              </pre>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between gap-2.5">
                  <p className="text-xs text-text-secondary">
                    {newestFirst.length === 0
                      ? "0 readings"
                      : `${safeRawPage * RAW_PAGE + 1}–${Math.min((safeRawPage + 1) * RAW_PAGE, newestFirst.length)} of ${newestFirst.length}`}
                  </p>
                  <div className="flex gap-2.5">
                    <button
                      type="button"
                      onClick={() => setRawPage((current) => Math.max(0, current - 1))}
                      disabled={safeRawPage === 0}
                      className="min-h-12 rounded-xl border border-border px-4 text-sm text-brand-dark disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      onClick={() => setRawPage((current) => Math.min(rawPages - 1, current + 1))}
                      disabled={safeRawPage >= rawPages - 1}
                      className="min-h-12 rounded-xl border border-border px-4 text-sm text-brand-dark disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
            </section>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function PortChart({
  port,
  rows,
  total,
}: {
  port: HardwarePort;
  rows: ({ label: string; at: string } & Record<HardwarePort, number | null>)[];
  total: number;
}) {
  return (
    <section className="rounded-2xl border border-border bg-white p-4">
      <h3 className="text-sm text-foreground">{port} temperature</h3>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-text-secondary">No usable temperature for {port}.</p>
      ) : (
        <>
          {rows.length < total ? (
            <p className="mt-1 text-xs text-text-secondary">
              Graph plots {rows.length.toLocaleString("en-IN")} evenly spaced points from{" "}
              {total.toLocaleString("en-IN")} readings.
            </p>
          ) : null}
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={rows} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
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
              <Tooltip
                formatter={(value) => [`${value ?? "—"} °C`, port]}
                labelFormatter={(_, payload) => {
                  const at = (payload?.[0]?.payload as { at?: string } | undefined)?.at;
                  return at ? formatWhen(at) : "Reading";
                }}
              />
              <Line
                type="monotone"
                dataKey={port}
                name={port}
                stroke={PORT_STROKE[port]}
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
                strokeWidth={2}
              />
            </LineChart>
          </ResponsiveContainer>
        </>
      )}
    </section>
  );
}

function portValueText(
  reading: { raw: string | null; celsius: number | null; outOfRange: boolean } | null,
) {
  if (!reading || reading.raw == null) return "—";
  if (reading.celsius != null) return `${reading.celsius.toFixed(1)} °C`;
  if (reading.outOfRange) return `${reading.raw} out of range`;
  return reading.raw;
}

function ConnectionStatus({ online, lastAt }: { online: boolean; lastAt: string | null }) {
  return (
    <div
      className={`rounded-2xl border px-4 py-3 ${
        online ? "border-status-success/30 bg-status-success-bg" : "border-border bg-white"
      }`}
    >
      <p className="text-xs uppercase tracking-wide text-text-secondary">Status</p>
      <p className={`mt-1 text-sm ${online ? "text-status-success" : "text-foreground"}`}>
        {online ? "Online" : "Offline"}
      </p>
      <p className="mt-1 text-xs text-text-secondary">
        {online
          ? "A reading arrived in the last 30 seconds."
          : lastAt
            ? `Last reading ${formatWhen(lastAt)}`
            : "No reading stored."}
      </p>
    </div>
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
