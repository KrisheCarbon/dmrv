"use client";

import Link from "next/link";
import TemperatureTimeChart from "@/components/charts/TemperatureTimeChart";
import type { KilnTemperatureReading } from "@/types";
import StatusBadge from "./StatusBadge";
import { formatDateTime, type PyrolysisSensorLog } from "./productionLib";

function sensorFlagged(log: PyrolysisSensorLog): boolean {
  return log.credit_status === "flagged" || log.stayed_at_or_above_350 === false;
}

function heatLabel(log: PyrolysisSensorLog): string {
  if (log.stayed_at_or_above_350 == null || log.lowest_c == null) {
    return "No temperature points in this window.";
  }
  const low = `${log.lowest_c.toFixed(0)}°C`;
  const stretch = log.ends_excluded
    ? "Leaving out the first and last tenth of this window"
    : "Across this window";
  if (log.stayed_at_or_above_350) {
    return `${stretch}, after reaching 350°C the temperature stayed at or above it until cool-down. Lowest during pyrolysis: ${low}.`;
  }
  return `${stretch}, after reaching 350°C the temperature dipped below it during pyrolysis and came back. Lowest dip: ${low}.`;
}

export default function PyrolysisSensorLogs({
  logs,
}: {
  logs: PyrolysisSensorLog[];
}) {
  return (
    <section className="rounded-xl border border-neutral-200 bg-white px-4 py-3">
      <h3 className="text-sm font-semibold text-neutral-950">Temperature log</h3>
      <p className="mt-0.5 text-xs text-neutral-500">
        Sensor recordings for this kontikki that overlap the time of this run.
      </p>

      {logs.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-900">
          No sensor log matches this kiln and this run&apos;s time.
        </p>
      ) : (
        <div className="mt-3 space-y-4">
          {logs.map((log) => (
            <div key={log.id} className="space-y-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-neutral-900">
                    Module {log.kiln_id}
                  </p>
                  {sensorFlagged(log) ? <StatusBadge label="Flagged" tone="warning" /> : null}
                </div>
                <p className="text-xs text-neutral-500">
                  {formatDateTime(log.started_at)} – {formatDateTime(log.ended_at)}
                  {log.clock === "sensor"
                    ? " · GPS time from the sensor"
                    : " · Phone time. The sensor did not send GPS time."}
                </p>
                <p className="mt-1 text-sm text-neutral-900">{heatLabel(log)}</p>
                {sensorFlagged(log) ? (
                  <p className="text-sm text-status-warning">
                    This run cannot be submitted for credit.
                  </p>
                ) : null}
                <p className="text-xs text-neutral-500">
                  {log.point_count.toLocaleString()} readings in this window
                  {log.readings.length < log.point_count
                    ? `, chart shows ${log.readings.length.toLocaleString()}`
                    : ""}
                  .{" "}
                  <Link href="/biochar/sensor-data" className="text-brand-dark hover:underline">
                    All sensor logs
                  </Link>
                </p>
              </div>
              <TemperatureTimeChart
                height={220}
                readings={log.readings as KilnTemperatureReading[]}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
