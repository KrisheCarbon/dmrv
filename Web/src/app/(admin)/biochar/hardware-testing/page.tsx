"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import PageHeader from "@/components/PageHeader";
import { loadHardwareTest, type HardwareTestLoad } from "./actions";
import {
  HARDWARE_PORTS,
  payloadHasPortFields,
  readPort,
  type HardwarePort,
} from "./ports";

const POLL_MS = 5_000;
const CHART_POINTS = 800;
const RAW_PAGE = 25;
const IST = "Asia/Kolkata";
const AXIS = { fontSize: 12, fill: "var(--text-secondary)" };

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
  const [port, setPort] = useState<HardwarePort>("T1");
  const [query, setQuery] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<HardwareTestLoad | null>(null);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [rawPage, setRawPage] = useState(0);

  useEffect(() => {
    if (!query) return;
    const id = query;
    let cancelled = false;
    let generation = 0;

    async function load(initial: boolean) {
      const ticket = ++generation;
      if (initial) setLoading(true);
      const next = await loadHardwareTest(id);
      if (cancelled || ticket !== generation) return;
      if (initial || !next.error) setResult(next);
      setLoading(false);
    }

    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [attempt, query]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = hardwareId.trim();
    if (!trimmed) {
      setFormError("Enter a hardware module ID or IMEI.");
      return;
    }
    setFormError(null);
    setRawPage(0);
    setShowRaw(false);
    setResult(null);
    setLoading(true);
    setQuery(trimmed);
    setAttempt((current) => current + 1);
  }

  const readings = result?.readings ?? [];
  const hasPortFields = useMemo(
    () => readings.some((reading) => payloadHasPortFields(reading.payload)),
    [readings],
  );
  const allowSingleTemperature = port === "T1" && !hasPortFields;

  const plotted = useMemo(() => {
    return readings.flatMap((reading) => {
      const value = readPort(reading.payload, port, allowSingleTemperature);
      if (value.celsius == null) return [];
      return [{ at: reading.received_at, label: formatClock(reading.received_at), value: value.celsius }];
    });
  }, [allowSingleTemperature, port, readings]);

  const chartRows = sample(plotted, CHART_POINTS);
  const newestFirst = [...readings].reverse();
  const rawPages = Math.max(1, Math.ceil(newestFirst.length / RAW_PAGE));
  const safeRawPage = Math.min(rawPage, rawPages - 1);
  const rawRows = newestFirst.slice(safeRawPage * RAW_PAGE, safeRawPage * RAW_PAGE + RAW_PAGE);
  const latest = readings.at(-1);
  const latestPort = latest ? readPort(latest.payload, port, allowSingleTemperature) : null;
  const usingSingleTemperature =
    allowSingleTemperature &&
    readings.some((reading) => readPort(reading.payload, port, true).usedSingleTemperature);

  const error = formError || result?.error || null;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Hardware testing"
        description="Enter a sensor box ID and a port. The graph shows temperatures stored for that box over the last two hours. Raw payloads sit beside the graph."
      />

      <form
        onSubmit={onSubmit}
        className="space-y-4 rounded-2xl border border-border bg-white p-4"
      >
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <label className="flex flex-col gap-2.5">
            <span className="text-xs font-medium text-text-secondary">Hardware module ID or IMEI</span>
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
          <legend className="text-xs font-medium text-text-secondary">Port</legend>
          <div className="flex flex-wrap gap-2.5">
            {HARDWARE_PORTS.map((item) => {
              const active = item === port;
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setPort(item);
                    setRawPage(0);
                  }}
                  className={`min-h-12 min-w-14 rounded-xl border px-4 text-sm ${
                    active
                      ? "border-brand-dark bg-brand-dark text-white"
                      : "border-border bg-white text-brand-dark"
                  }`}
                >
                  {item}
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
          Enter the ID printed for the sensor box, pick T1, T2, T3, or T4, then test.
        </div>
      ) : loading && !result ? (
        <div className="rounded-2xl border border-border bg-white p-8 text-center text-sm text-text-secondary">
          Loading readings…
        </div>
      ) : result && !result.error ? (
        <section className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Sensor" value={result.device_id ?? "—"} />
            <Metric label="Status" value={result.live ? "Live" : "Offline"} />
            <Metric label="Readings in window" value={String(readings.length)} />
            <Metric label="Latest" value={latestPortText(port, latestPort)} />
          </div>
          <p className="text-sm text-text-secondary">
            {formatWhen(result.window_from)} to {formatWhen(result.window_to)}
            {result.last_at ? ` · last stored ${formatWhen(result.last_at)}` : ""}
            {` · ${result.stored_count.toLocaleString("en-IN")} stored in total`}
          </p>
          {usingSingleTemperature ? (
            <p className="text-sm text-text-secondary">
              This box is still sending one temperature, with no T1–T4 fields. It is plotted on T1.
              T2, T3, and T4 stay empty until those ports are in the payload.
            </p>
          ) : null}

          <div className={showRaw ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]" : "space-y-4"}>
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2.5">
                <h2 className="text-sm uppercase tracking-wide text-text-secondary">
                  {port} temperature
                </h2>
                <button
                  type="button"
                  onClick={() => setShowRaw((current) => !current)}
                  className="min-h-12 rounded-xl border border-brand-dark px-4 text-sm text-brand-dark"
                >
                  {showRaw ? "Hide raw values" : "Raw values"}
                </button>
              </div>
              {chartRows.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-brand-surface p-8 text-center text-sm text-text-secondary">
                  {readings.length === 0
                    ? "No readings stored for this box in the last two hours."
                    : `No usable ${port} temperature in these readings. Open the raw values to see what arrived.`}
                </div>
              ) : (
                <div className="rounded-2xl border border-border bg-white p-4">
                  {chartRows.length < plotted.length ? (
                    <p className="mb-2 text-xs text-text-secondary">
                      Graph plots {chartRows.length.toLocaleString("en-IN")} evenly spaced points from{" "}
                      {plotted.length.toLocaleString("en-IN")} temperatures.
                    </p>
                  ) : null}
                  <ResponsiveContainer width="100%" height={320}>
                    <LineChart data={chartRows} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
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
                      <Tooltip formatter={(value) => [`${value ?? "—"} °C`, port]} />
                      <Line
                        type="monotone"
                        dataKey="value"
                        name={port}
                        stroke="var(--brand-dark)"
                        dot={false}
                        connectNulls
                        isAnimationActive={false}
                        strokeWidth={2}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {showRaw ? (
              <aside className="min-w-0 space-y-2.5">
                <h2 className="text-sm uppercase tracking-wide text-text-secondary">Raw values</h2>
                <pre className="max-h-64 overflow-auto rounded-2xl border border-border bg-white p-4 text-xs text-foreground">
                  {latest ? JSON.stringify(latest.payload, null, 2) : "No payload"}
                </pre>
                <p className="text-xs text-text-secondary">
                  Latest payload. The table lists every reading in this window, newest first.
                </p>
                <div className="max-h-80 overflow-auto rounded-2xl border border-border bg-white">
                  <table className="min-w-full text-left text-sm">
                    <thead className="sticky top-0 bg-brand-surface text-xs uppercase tracking-wide text-text-secondary">
                      <tr>
                        <th className="px-3 py-2 font-medium">Time</th>
                        {HARDWARE_PORTS.map((item) => (
                          <th key={item} className="px-3 py-2 font-medium">
                            {item}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rawRows.length === 0 ? (
                        <tr>
                          <td className="px-3 py-6 text-text-secondary" colSpan={5}>
                            No readings in this window.
                          </td>
                        </tr>
                      ) : (
                        rawRows.map((reading) => (
                          <tr key={reading.id} className="border-t border-border">
                            <td className="whitespace-nowrap px-3 py-2 text-foreground">
                              {formatClock(reading.received_at)}
                            </td>
                            {HARDWARE_PORTS.map((item) => {
                              const cell = readPort(reading.payload, item, item === "T1" && !hasPortFields);
                              return (
                                <td key={item} className="whitespace-nowrap px-3 py-2 text-foreground">
                                  {cell.raw ?? "—"}
                                </td>
                              );
                            })}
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
              </aside>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function latestPortText(
  port: HardwarePort,
  reading: { raw: string | null; celsius: number | null; outOfRange: boolean } | null,
) {
  if (!reading || reading.raw == null) return `${port} —`;
  if (reading.celsius != null) return `${port} ${reading.celsius.toFixed(1)} °C`;
  if (reading.outOfRange) return `${port} ${reading.raw} out of range`;
  return `${port} ${reading.raw}`;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-white px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-text-secondary">{label}</p>
      <p className="mt-1 truncate text-sm text-foreground">{value}</p>
    </div>
  );
}
