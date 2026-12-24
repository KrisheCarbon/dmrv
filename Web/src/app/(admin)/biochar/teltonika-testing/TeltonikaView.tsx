"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import PageHeader from "@/components/PageHeader";
import type { TeltonikaFeed } from "./actions";

const LIVE_WITHIN_SECONDS = 30;
const TABLE_ROWS = 25;
const AXIS = { fontSize: 12, fill: "var(--text-secondary)" };

const WORKING_SETTINGS = [
  { label: "Serial port", value: "RS485", id: "150 = 2" },
  { label: "RS485 mode", value: "TCP Binary", id: "160 = 4" },
  { label: "RS485 baud", value: "115200", id: "161 = 8" },
  { label: "Data protocol", value: "Codec 8 Extended", id: "113 = 1" },
  { label: "Server protocol", value: "TCP", id: "2006 = 0" },
];

const IST_DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const IST_CLOCK = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function formatWhen(value: string | null | undefined) {
  return value ? IST_DATE.format(new Date(value)) : "—";
}

function formatCelsius(value: number | null | undefined) {
  return value == null ? "No probe" : `${value.toFixed(1)} °C`;
}

export default function TeltonikaView({ feed }: { feed: TeltonikaFeed | null }) {
  const readings = feed?.readings ?? [];
  const latest = readings.at(-1);
  const live = !feed?.error && feed?.age_seconds != null && feed.age_seconds <= LIVE_WITHIN_SECONDS;
  const points = readings.map((reading) => ({
    label: IST_CLOCK.format(new Date(reading.received_at)),
    at: reading.received_at,
    celsius: reading.channels[0],
  }));
  const newestFirst = readings.slice(-TABLE_ROWS).reverse();
  const hasPosition = latest?.latitude != null && latest.longitude != null;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Teltonika testing"
        description="Bench test of the FMC225 tracker with a four-channel thermocouple module. These readings are not kiln runs and are not used for carbon records. Times are IST."
        action={readings.length ? (
          <DownloadExcelButton
            filename="teltonika-test.xlsx"
            sheet="Readings"
            columns={[
              { label: "Server time (IST)", value: (row) => formatWhen(row.received_at) },
              { label: "Channel 1 (°C)", value: (row) => row.channels[0] },
              { label: "Latitude", key: "latitude" },
              { label: "Longitude", key: "longitude" },
              { label: "Satellites", key: "satellites" },
              { label: "GPS time (IST)", value: (row) => formatWhen(row.gps_time) },
            ]}
            rows={readings}
          />
        ) : undefined}
      />

      {feed?.error ? (
        <div role="alert" className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {feed.error}
        </div>
      ) : null}

      {!feed ? (
        <Notice>Loading readings…</Notice>
      ) : !feed.connected && !feed.error ? (
        <Notice>Live readings are not connected to this page yet. The test server is still separate.</Notice>
      ) : !latest ? (
        feed.error ? null : <Notice>The test server has no readings yet.</Notice>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Channel 1" value={formatCelsius(latest.channels[0])} large />
            <Metric
              label="Status"
              value={live ? "Live" : "Offline"}
              hint={`Last reading ${formatWhen(latest.received_at)}`}
              good={live}
            />
            <Metric
              label="Location from the tracker"
              value={hasPosition ? `${latest.latitude!.toFixed(6)}, ${latest.longitude!.toFixed(6)}` : "No GPS position"}
              hint={hasPosition ? `${latest.satellites ?? "—"} satellites, altitude ${latest.altitude_m ?? "—"} m` : undefined}
            />
            <Metric label="GPS time (tracker clock)" value={formatWhen(latest.gps_time)} hint="Sent about once a minute" />
          </section>

          <section className="rounded-2xl border border-border bg-white p-4">
            <h2 className="text-lg font-medium text-brand-dark">Channel 1 temperature</h2>
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={points} margin={{ top: 16, right: 16, left: 8, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="label" tick={AXIS} minTickGap={40} />
                <YAxis
                  tick={AXIS}
                  width={64}
                  domain={["auto", "auto"]}
                  label={{
                    value: "Temperature (°C)",
                    angle: -90,
                    position: "insideLeft",
                    style: { fill: "var(--text-secondary)", fontSize: 12 },
                  }}
                />
                <Tooltip
                  formatter={(value) => [`${value ?? "—"} °C`, "Channel 1"]}
                  labelFormatter={(_, payload) => formatWhen((payload?.[0]?.payload as { at?: string } | undefined)?.at)}
                />
                <Line
                  dataKey="celsius"
                  stroke="var(--series-top)"
                  strokeWidth={2}
                  dot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
            <p className="text-xs text-text-secondary">
              Channels 2 to 4 are hidden until we confirm which register belongs to each one.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="text-lg font-medium text-brand-dark">Latest readings</h2>
            <div className="overflow-x-auto rounded-2xl border border-border bg-white">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-brand-surface text-xs uppercase tracking-wide text-text-secondary">
                  <tr>
                    {["Server time", "Channel 1", "Latitude", "Longitude", "Satellites", "GPS time"].map((label) => (
                      <th key={label} className="whitespace-nowrap px-4 py-2.5 font-medium">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {newestFirst.map((reading, index) => (
                    <tr key={`${reading.received_at}-${index}`} className="border-t border-border">
                      <Cell>{formatWhen(reading.received_at)}</Cell>
                      <Cell>{formatCelsius(reading.channels[0])}</Cell>
                      <Cell>{reading.latitude?.toFixed(6) ?? "—"}</Cell>
                      <Cell>{reading.longitude?.toFixed(6) ?? "—"}</Cell>
                      <Cell>{reading.satellites ?? "—"}</Cell>
                      <Cell>{formatWhen(reading.gps_time)}</Cell>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section className="space-y-2.5">
        <h2 className="text-lg font-medium text-brand-dark">Tracker settings that work</h2>
        <p className="text-sm text-text-secondary">
          RS485 uses parameters 160 and 161. Parameters 151 to 153 are for RS232.
        </p>
        <div className="overflow-x-auto rounded-2xl border border-border bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-brand-surface text-xs uppercase tracking-wide text-text-secondary">
              <tr>
                {["Setting", "Value", "Parameter"].map((label) => (
                  <th key={label} className="px-4 py-2.5 font-medium">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {WORKING_SETTINGS.map((setting) => (
                <tr key={setting.id} className="border-t border-border">
                  <Cell>{setting.label}</Cell>
                  <Cell>{setting.value}</Cell>
                  <Cell>{setting.id}</Cell>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Notice({ children }: { children: string }) {
  return (
    <div role="status" className="rounded-2xl border border-dashed border-border bg-brand-surface p-8 text-center text-sm text-text-secondary">
      {children}
    </div>
  );
}

function Cell({ children }: { children: string | number }) {
  return <td className="whitespace-nowrap px-4 py-2.5 text-foreground">{children}</td>;
}

function Metric({
  label,
  value,
  hint,
  large = false,
  good = false,
}: {
  label: string;
  value: string;
  hint?: string;
  large?: boolean;
  good?: boolean;
}) {
  return (
    <div className={`rounded-2xl border px-4 py-4 ${good ? "border-status-success/30 bg-status-success-bg" : "border-border bg-white"}`}>
      <p className="text-xs uppercase tracking-wide text-text-secondary">{label}</p>
      <p className={`mt-1.5 font-medium ${large ? "text-2xl" : "text-base"} ${good ? "text-status-success" : "text-foreground"}`}>{value}</p>
      {hint ? <p className="mt-1.5 text-xs text-text-secondary">{hint}</p> : null}
    </div>
  );
}
