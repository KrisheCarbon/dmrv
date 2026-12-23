"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PYROLYSIS_CREDIT_MIN_TEMPERATURE_C, quenchStartMs } from "@krishecarbon/shared";
import { getKontikki } from "../../network/kontikkis/actions";
import { getProductionHardwareReadings, type SensorCoverage } from "../sensor-data/liveActions";
import { analyseTemperatureTrace, type SensorAnalysis } from "./sensorAnalysis";
import { readSensorAnalysis, storeSensorAnalysis } from "./sensorAnalysisStore";
import {
  buildSensorChartCache,
  chartCacheMatches,
  chartSeriesForInterval,
  withAllChartIntervals,
  type SensorChartCache,
} from "./sensorChartCache";
import { readLocalChartCache, writeLocalChartCache } from "./sensorChartLocal";
import { readSensorChartCache, storeSensorChartCache } from "./sensorChartStore";
import { SensorAnalysisTable } from "./SensorAnalysisView";
import { type PyrolysisBatchDetail } from "./productionLib";
import {
  CHART_INTERVALS,
  isChartIntervalId,
  hardwareDeviceName,
  hardwareImei,
  hardwarePortFromKilnPortId,
  kilnReadingsNeedPort,
  marksInsideWindow,
  openProductionPhoto,
  photoDots,
  photoInstantMs,
  productionPhotoMarks,
  productionSensorWindow,
  readingsForKilnPort,
  type ChartIntervalId,
  type ProductionPhotoMark,
} from "./productionHardware";

const AXIS = { fontSize: 12, fill: "var(--text-secondary)" };

function formatClock(value: number) {
  return new Date(value).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatIndiaTime(ms: number) {
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function PhotoDot({
  cx,
  cy,
  payload,
  onPick,
}: {
  cx?: number;
  cy?: number;
  payload?: ProductionPhotoMark & { x: number; y: number };
  onPick: (mark: ProductionPhotoMark) => void;
}) {
  if (cx == null || cy == null || !payload) return null;
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={payload.label}
      style={{ cursor: "pointer" }}
      onClick={(event) => {
        event.stopPropagation();
        onPick(payload);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onPick(payload);
        }
      }}
    >
      <title>{payload.label}</title>
      <circle cx={cx} cy={cy} r={7} fill="var(--brand-dark)" stroke="var(--background)" strokeWidth={2} />
    </g>
  );
}

export default function ProductionHardwareChart({
  batch,
  compact = false,
}: {
  batch: PyrolysisBatchDetail;
  compact?: boolean;
}) {
  const marks = useMemo(() => productionPhotoMarks(batch), [batch]);
  const sensorWindow = useMemo(() => productionSensorWindow(marks), [marks]);
  const visibleMarks = useMemo(
    () => (sensorWindow ? marksInsideWindow(marks, sensorWindow) : []),
    [marks, sensorWindow],
  );
  const [showPhotos, setShowPhotos] = useState(false);
  const [analysis, setAnalysis] = useState<SensorAnalysis | null>(null);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ProductionPhotoMark | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const [coverage, setCoverage] = useState<SensorCoverage | null>(null);
  const [readings, setReadings] = useState<Array<{ received_at: string; payload: Record<string, unknown> }>>([]);
  const [hardwareId, setHardwareId] = useState<string | null>(batch.hardware_id?.trim() || null);
  const [portId, setPortId] = useState<string | null>(null);
  const [hardwareReady, setHardwareReady] = useState(false);
  const [needsPort, setNeedsPort] = useState(false);
  const [chartCache, setChartCache] = useState<SensorChartCache | null>(null);
  const [intervalId, setIntervalId] = useState<ChartIntervalId>("raw");

  useEffect(() => {
    let cancelled = false;
    setHardwareReady(false);
    setNeedsPort(false);
    void getKontikki(batch.kontikki_id)
      .then((kontikki) => {
        if (cancelled) return;
        setHardwareId(batch.hardware_id?.trim() || kontikki.module_id?.trim() || null);
        setPortId(kontikki.port_id?.trim() || null);
        setHardwareReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setHardwareId(batch.hardware_id?.trim() || null);
        setPortId(null);
        setHardwareReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [batch.hardware_id, batch.kontikki_id]);

  useEffect(() => {
    let cancelled = false;
    void readSensorAnalysis(batch.id).then((saved) => {
      if (!cancelled && saved) {
        setAnalysis(saved);
        window.dispatchEvent(new CustomEvent("krishe-sensor-analysis", { detail: { batchId: batch.id } }));
      }
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [batch.id]);

  async function loadPortReadings() {
    if (!hardwareId || !sensorWindow) {
      return {
        deviceId: null as string | null,
        readings: [] as Array<{ received_at: string; payload: Record<string, unknown> }>,
        missingPort: false,
        incomplete: false,
        coverage: null as SensorCoverage | null,
        error: null as string | null,
      };
    }
    const result = await getProductionHardwareReadings(hardwareId, sensorWindow.from, sensorWindow.to);
    const missingPort = kilnReadingsNeedPort(result.readings, portId);
    return {
      deviceId: result.device_id,
      readings: missingPort ? [] : readingsForKilnPort(result.readings, portId),
      missingPort,
      incomplete: result.incomplete,
      coverage: result.coverage,
      error: result.error,
    };
  }

  async function openAnalysis() {
    setAnalysisOpen(true);
    if (analysis?.version === 2) return;
    setAnalysisBusy(true);
    setAnalysisError(null);
    try {
      const saved = await readSensorAnalysis(batch.id);
      let source = readings;
      let sourceDeviceId = deviceId;
      if (!saved && source.length === 0) {
        const loaded = await loadPortReadings();
        source = loaded.readings;
        sourceDeviceId = loaded.deviceId;
        setDeviceId(loaded.deviceId);
        setReadings(loaded.readings);
        setNeedsPort(loaded.missingPort);
        setIncomplete(loaded.incomplete);
        setCoverage(loaded.coverage);
        setError(loaded.error);
      }
      const next =
        saved ??
        analyseTemperatureTrace(source, {
          deviceId: sourceDeviceId,
          windowFrom: sensorWindow?.from ?? null,
          windowTo: sensorWindow?.to ?? null,
        });
      if (!next) {
        setAnalysisError(
          loading
            ? "The curve is still loading."
            : "This curve does not have enough temperature readings to analyse.",
        );
        return;
      }
      const stored = saved ?? (await storeSensorAnalysis(batch.id, next));
      setAnalysis(stored);
      window.dispatchEvent(new CustomEvent("krishe-sensor-analysis", { detail: { batchId: batch.id } }));
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : "The analysis could not be saved.");
    } finally {
      setAnalysisBusy(false);
    }
  }

  useEffect(() => {
    if (!hardwareReady || !hardwareId || !sensorWindow) {
      setReadings([]);
      setDeviceId(null);
      setError(null);
      setIncomplete(false);
      setCoverage(null);
      setNeedsPort(false);
      setChartCache(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      const loadedCache =
        (await readSensorChartCache(batch.id).catch(() => null)) ?? readLocalChartCache(batch.id);
      const saved = loadedCache ? withAllChartIntervals(loadedCache) : null;
      if (cancelled) return;
      if (
        saved &&
        chartCacheMatches(saved, {
          hardwareId,
          portId,
          windowFrom: sensorWindow.from,
          windowTo: sensorWindow.to,
        })
      ) {
        setChartCache(saved);
        setDeviceId(saved.device_id);
        setReadings([]);
        setNeedsPort(false);
        setIncomplete(saved.incomplete);
        setCoverage(null);
        setError(null);
        setLoading(false);
        writeLocalChartCache(batch.id, saved);
        void storeSensorChartCache(batch.id, saved).catch(() => undefined);
        return;
      }

      const loaded = await loadPortReadings();
      if (cancelled) return;
      setDeviceId(loaded.deviceId);
      setReadings(loaded.readings);
      setNeedsPort(loaded.missingPort);
      setIncomplete(loaded.incomplete);
      setCoverage(loaded.coverage);
      setError(loaded.error);

      const quenchStartsAtMs = quenchStartMs(
        marks.filter((mark) => mark.role === "quench").map((mark) => mark.at),
      );
      const next = loaded.error
        ? null
        : buildSensorChartCache({
            readings: loaded.readings,
            hardwareId,
            portId,
            deviceId: loaded.deviceId,
            windowFrom: sensorWindow.from,
            windowTo: sensorWindow.to,
            incomplete: loaded.incomplete,
            quenchStartsAtMs,
          });
      setChartCache(next);
      setLoading(false);
      if (next) {
        writeLocalChartCache(batch.id, next);
        void storeSensorChartCache(batch.id, next).catch(() => undefined);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [batch.id, hardwareId, hardwareReady, marks, portId, sensorWindow]);

  const model = useMemo(
    () => (chartCache ? chartSeriesForInterval(chartCache, intervalId) : { series: [], points: [] }),
    [chartCache, intervalId],
  );
  const dots = useMemo(() => {
    const primary = model.series[0]?.key;
    if (!primary) return [];
    return photoDots(visibleMarks, model.points, primary);
  }, [model, visibleMarks]);

  const height = compact ? 200 : 300;
  const kilnTimeKnown = marks.some((mark) => mark.role === "kiln");
  const imei = hardwareId ? hardwareImei(hardwareId) : null;
  const deviceName = hardwareId ? hardwareDeviceName(hardwareId) : null;
  const kilnPort = hardwarePortFromKilnPortId(portId);
  const portLabel = kilnPort ? `Port ${kilnPort.slice(1)}` : portId?.trim() ? `Port ${portId.trim()}` : null;

  const kilnMark = marks.find((mark) => mark.role === "kiln");
  const quenchMark = marks.reduce<ProductionPhotoMark | null>((latest, mark) => {
    if (mark.role !== "quench") return latest;
    if (!latest || photoInstantMs(mark.at) > photoInstantMs(latest.at)) return mark;
    return latest;
  }, null);
  const windowStart = kilnMark ?? marks[0];
  const windowEnd = quenchMark ?? marks[marks.length - 1];
  const windowLabel =
    windowStart && windowEnd
      ? `${formatIndiaTime(photoInstantMs(windowStart.at))} – ${formatIndiaTime(photoInstantMs(windowEnd.at))}`
      : null;
  const storedReadingCount = chartCache?.reading_count ?? readings.length;
  const readingCount =
    !loading && storedReadingCount > 0 ? ` ${storedReadingCount.toLocaleString()} readings.` : "";
  const intervalLabel = CHART_INTERVALS.find((interval) => interval.id === intervalId)?.label ?? "Raw";
  let note = kilnTimeKnown
    ? `Temperature from the kiln photo until the quenching photo${windowLabel ? ` (${windowLabel})` : ""}.${readingCount}`
    : `Temperature from the first timestamped photo until the quenching photo${windowLabel ? ` (${windowLabel})` : ""}.${readingCount}`;
  if (!hardwareReady) {
    note = "Reading the sensor and port from this kiln.";
  } else if (!hardwareId) {
    note = "This kontikki has no hardware id, so its IMEI cannot be read.";
  } else if (!imei) {
    note = `Hardware ${hardwareId} does not contain an IMEI.`;
  } else if (!sensorWindow) {
    note = "This run has no kiln photo time and no quenching photo time, so the sensor window is unknown.";
  } else if (error) {
    note = error;
  } else if (needsPort) {
    note = "This kiln has no port, so readings from other kilns on the same sensor cannot be separated.";
  } else if (!loading && !deviceId) {
    note = deviceName
      ? `No stored readings for ${deviceName}. The hardware module is ${hardwareId}.`
      : `No stored sensor uses IMEI ${imei}.`;
  } else if (!loading && deviceId && model.points.length === 0) {
    const span = kilnTimeKnown ? "the kiln photo and the quenching photo" : "the first timestamped photo and the quenching photo";
    const searched = windowLabel ? ` (${windowLabel})` : "";
    const stored =
      coverage?.stored_from && coverage.stored_to
        ? ` Stored readings for this IMEI run ${formatIndiaTime(Date.parse(coverage.stored_from))} – ${formatIndiaTime(Date.parse(coverage.stored_to))}.`
        : "";
    const returned =
      coverage && coverage.returned_count > 0 && coverage.returned_from && coverage.returned_to
        ? ` The latest reply only includes ${formatIndiaTime(Date.parse(coverage.returned_from))} – ${formatIndiaTime(Date.parse(coverage.returned_to))}.`
        : coverage && coverage.returned_count === 0
          ? " The sensor API returned no rows for this IMEI."
          : "";
    note = portLabel
      ? `No temperature readings on ${portLabel.toLowerCase()} between ${span}${searched}.${stored}${returned}`
      : `No temperature readings between ${span}${searched}.${stored}${returned}`;
  }

  const canChart = Boolean(hardwareId && sensorWindow && !error && model.points.length > 0 && model.series.length > 0);
  const dips = (chartCache?.dips ?? []).filter((trace) => trace.dipped);
  const dipValues = dips
    .map((trace) => trace.lowest_c)
    .filter((value): value is number => value != null);
  const lowestDip = dipValues.length > 0 ? Math.min(...dipValues) : null;
  const chartReachesKilnHeat = (chartCache?.dips ?? []).some((trace) => trace.crossed);

  return (
    <section
      className={`rounded-xl border px-4 py-3 ${
        lowestDip != null
          ? "border-status-warning bg-status-warning-bg"
          : "border-neutral-200 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-neutral-950">Kiln sensor</h3>
          <p className="mt-0.5 text-xs text-text-secondary">
            {batch.kontikki_code ? `${batch.kontikki_code} · ` : ""}
            {deviceId && deviceId !== imei ? `${deviceId} · ` : ""}
            {imei ? `IMEI ${imei} · ` : ""}
            {portLabel ? `${portLabel} · ` : ""}
            {note}
          </p>
          {lowestDip != null ? (
            <p className="mt-2 text-sm font-medium text-status-warning">
              During pyrolysis, after reaching {PYROLYSIS_CREDIT_MIN_TEMPERATURE_C}°C, the temperature fell below it before quenching.
              Lowest dip: {lowestDip.toFixed(1)}°C. Readings from quenching onward are not counted.
            </p>
          ) : null}
          {incomplete ? (
            <p className="mt-1 text-xs text-text-secondary">
              The earliest stored reading in this reply is after the kiln photo, so the start of the curve may be missing.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void openAnalysis()}
            className="rounded-xl border border-neutral-200 px-3 py-2 text-sm font-medium text-neutral-950 hover:bg-neutral-50"
          >
            Analysis
          </button>
          <button
            type="button"
            aria-pressed={showPhotos}
            onClick={() => {
              setShowPhotos((current) => !current);
              setSelected(null);
            }}
            className="rounded-xl border border-neutral-200 px-3 py-2 text-sm font-medium text-neutral-950 hover:bg-neutral-50"
          >
            {showPhotos ? "Hide photo marks" : "Show photo marks"}
          </button>
        </div>
      </div>
      {analysisOpen ? (
        analysisBusy ? (
          <p className="mt-3 text-sm text-text-secondary">Saving the curve analysis…</p>
        ) : analysisError ? (
          <p className="mt-3 text-sm text-neutral-900">{analysisError}</p>
        ) : analysis ? (
          <SensorAnalysisTable analysis={analysis} />
        ) : null
      ) : null}

      {loading || !hardwareReady ? (
        <p className="mt-3 text-sm text-text-secondary">Loading sensor readings…</p>
      ) : canChart ? (
        <div className="mt-3">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label htmlFor="kiln-plot-interval" className="text-xs font-medium text-text-secondary">
              Plot interval
            </label>
            <select
              id="kiln-plot-interval"
              value={intervalId}
              onChange={(event) => {
                if (isChartIntervalId(event.target.value)) setIntervalId(event.target.value);
              }}
              className="rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-950"
            >
              {CHART_INTERVALS.map((interval) => (
                <option key={interval.id} value={interval.id}>
                  {interval.label}
                </option>
              ))}
            </select>
          </div>
          <p className="mb-2 text-xs text-text-secondary">
            {intervalId === "raw"
              ? "Every stored reading in this window."
              : `Average temperature in each ${intervalLabel.toLowerCase()} interval. The dip check uses every reading.`}
          </p>
          <ResponsiveContainer width="100%" height={height}>
            <ComposedChart data={model.points} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis
                dataKey="x"
                type="number"
                domain={["dataMin", "dataMax"]}
                tick={AXIS}
                tickFormatter={formatClock}
              />
              <YAxis
                tick={AXIS}
                width={48}
                label={{
                  value: "Temperature (°C)",
                  angle: -90,
                  position: "insideLeft",
                  style: { fill: "var(--text-secondary)", fontSize: 12 },
                }}
              />
              <Tooltip
                formatter={(value, name) => [`${value ?? "—"} °C`, name]}
                labelFormatter={(value) =>
                  typeof value === "number" ? formatClock(value) : "Reading"
                }
              />
              {chartReachesKilnHeat ? (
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
              <Legend />
              {model.series.map((series) => (
                <Line
                  key={series.key}
                  type="monotone"
                  dataKey={series.key}
                  name={series.label}
                  stroke={series.color}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
              {showPhotos ? (
                <Scatter
                  data={dots}
                  dataKey="y"
                  name="Photos"
                  legendType="none"
                  isAnimationActive={false}
                  shape={(props: { cx?: number; cy?: number; payload?: ProductionPhotoMark & { x: number; y: number } }) => (
                    <PhotoDot {...props} onPick={setSelected} />
                  )}
                />
              ) : null}
            </ComposedChart>
          </ResponsiveContainer>
          {showPhotos && selected ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-brand-cream px-3 py-2">
              <div>
                <p className="text-sm font-medium text-neutral-950">{selected.label}</p>
                <p className="text-xs text-text-secondary">
                  {formatIndiaTime(photoInstantMs(selected.at))}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openProductionPhoto(selected.anchor)}
                className="rounded-xl bg-brand-dark px-3 py-2 text-sm font-medium text-white"
              >
                View photo
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
