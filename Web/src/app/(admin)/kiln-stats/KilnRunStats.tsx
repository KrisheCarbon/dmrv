"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import { getKilnRunStats } from "./actions";
import type { KilnRunMetricSet, KilnRunStats as KilnRunStatsData } from "./stats-types";

const OVERALL_CARDS: Array<{
  key: keyof KilnRunMetricSet;
  label: string;
  hint: string;
}> = [
  {
    key: "climapreneurs",
    label: "Climapreneurs",
    hint: "Assigned to a production site, or entered a kiln run there",
  },
  {
    key: "kilnRuns",
    label: "Kiln runs in dMRV",
    hint: "Submitted Rainbow kiln runs",
  },
  {
    key: "packed",
    label: "Packed",
    hint: "Kiln runs with at least one packed bag",
  },
  {
    key: "delivered",
    label: "Packed and delivered",
    hint: "Packed bags scanned into mixing or delivery",
  },
  {
    key: "mixed",
    label: "Mixed",
    hint: "Kiln runs linked to a mixing entry",
  },
  {
    key: "applied",
    label: "Applied",
    hint: "Kiln runs whose biochar has an application record",
  },
  {
    key: "withSensorData",
    label: "With sensor data",
    hint: "Kiln runs with temperature readings in the run window",
  },
  {
    key: "sensorAcceptable",
    label: "Sensor 100% acceptable",
    hint: "Reached 350°C and stayed there until quenching",
  },
];

const WORK_KEYS = [
  "climapreneurs",
  "kilnRuns",
  "packed",
  "delivered",
  "mixed",
  "applied",
  "withSensorData",
  "sensorAcceptable",
] as const satisfies ReadonlyArray<keyof KilnRunMetricSet>;

const WORK_LABELS: Record<(typeof WORK_KEYS)[number], string> = {
  climapreneurs: "Climapreneurs",
  kilnRuns: "Kiln runs",
  packed: "Packed",
  delivered: "Packed and delivered",
  mixed: "Mixed",
  applied: "Applied",
  withSensorData: "Sensor data",
  sensorAcceptable: "100% acceptable",
};

function formatCount(value: number) {
  return value.toLocaleString("en-IN");
}

function matchesQuery(query: string, parts: Array<string | null | undefined>) {
  if (!query) return true;
  return parts.some((part) => part?.toLowerCase().includes(query));
}

function MetricCells({ metrics }: { metrics: KilnRunMetricSet }) {
  return (
    <>
      {WORK_KEYS.map((key) => (
        <td key={key} className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-800">
          {formatCount(metrics[key])}
        </td>
      ))}
    </>
  );
}

export default function KilnRunStats() {
  const [stats, setStats] = useState<KilnRunStatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await getKilnRunStats();
    if (result.error || result.data == null) {
      setStats(null);
      setError(result.error || "Failed to load kiln run stats");
    } else {
      setStats(result.data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const needle = query.trim().toLowerCase();
  const sites = useMemo(
    () =>
      (stats?.sites ?? []).filter((row) =>
        matchesQuery(needle, [row.name, row.zoneName, ...row.climapreneurNames]),
      ),
    [needle, stats],
  );
  const climapreneurs = useMemo(
    () =>
      (stats?.climapreneurs ?? []).filter((row) =>
        matchesQuery(needle, [row.name, ...row.sites]),
      ),
    [needle, stats],
  );

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl Sbold tracking-tight text-gray-900">Carbon stats</h1>
          <p className="mt-1 max-w-3xl text-sm text-gray-500">
            Each site shows how many climapreneurs work there and how many submitted
            kiln runs are in dMRV. Packed, packed and delivered, mixed, and applied
            count those kiln runs. Sensor data is the kiln temperature curve for
            that run. {stats?.sensorRule ?? "A run is 100% acceptable when it reached 350°C and stayed there until quenching."}
          </p>
        </div>
        <div className="flex shrink-0 items-start gap-2.5">
          <DownloadExcelButton
            filename="carbon-stats.xlsx"
            sheets={[
              {
                name: "Overall",
                columns: [
                  { label: "Measure", key: "label" },
                  { label: "Value", key: "value" },
                ],
                rows: OVERALL_CARDS.map((card) => ({
                  label: card.label,
                  value: stats ? stats.overall[card.key] : 0,
                })),
              },
              {
                name: "Sites",
                columns: [
                  { label: "Site", key: "name" },
                  { label: "Zone", key: "zoneName" },
                  {
                    label: "Climapreneur names",
                    value: (row: (typeof sites)[number]) => row.climapreneurNames.join(", "),
                  },
                  ...WORK_KEYS.map((key) => ({ label: WORK_LABELS[key], key })),
                ],
                rows: sites,
              },
              {
                name: "Climapreneurs",
                columns: [
                  { label: "Name", key: "name" },
                  {
                    label: "Sites",
                    value: (row: (typeof climapreneurs)[number]) => row.sites.join(", "),
                  },
                  ...WORK_KEYS.filter((key) => key !== "climapreneurs").map((key) => ({
                    label: WORK_LABELS[key],
                    key,
                  })),
                ],
                rows: climapreneurs,
              },
            ]}
          />
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs Smedium text-gray-800 hover:bg-gray-50"
          >
            Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-gray-500">Loading carbon stats…</p>
      ) : null}
      {error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      ) : null}

      {stats ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {OVERALL_CARDS.map((card) => (
              <div
                key={card.key}
                className="rounded-2xl border border-gray-200 bg-white px-4 py-4 shadow-sm"
              >
                <p className="text-sm text-gray-500">{card.label}</p>
                <p className="mt-1 text-2xl Sbold tabular-nums text-gray-900">
                  {formatCount(stats.overall[card.key])}
                </p>
                <p className="mt-1 text-xs text-gray-400">{card.hint}</p>
              </div>
            ))}
          </section>

          <label className="block max-w-md">
            <span className="sr-only">Search carbon stats</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search site, zone, or climapreneur"
              className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand-dark focus:ring-2 focus:ring-brand-dark/20"
            />
          </label>

          <section className="space-y-3">
            <div>
              <h2 className="text-lg Sbold text-gray-900">Sites</h2>
              <p className="mt-1 text-sm text-gray-500">
                One row is one production site. Climapreneurs are the people
                assigned to that site&apos;s cluster or kilns, plus anyone who
                entered a kiln run there.
              </p>
            </div>
            <StatsTable
              empty="No sites match this search."
              head={
                <tr>
                  <th className="px-3 py-2 text-left">Site</th>
                  <th className="px-3 py-2 text-left">Zone</th>
                  <th className="px-3 py-2 text-left">Climapreneurs</th>
                  {WORK_KEYS.map((key) => (
                    <th key={key} className="px-3 py-2 text-right">
                      {WORK_LABELS[key]}
                    </th>
                  ))}
                </tr>
              }
            >
              {sites.map((row) => (
                <tr key={row.id} className="border-t border-gray-100">
                  <td className="whitespace-nowrap px-3 py-2 Smedium text-gray-900">
                    {row.name}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-600">
                    {row.zoneName}
                  </td>
                  <td className="max-w-56 px-3 py-2 text-gray-600">
                    {row.climapreneurNames.length > 0
                      ? row.climapreneurNames.join(", ")
                      : "—"}
                  </td>
                  <MetricCells metrics={row} />
                </tr>
              ))}
            </StatsTable>
          </section>

          <section className="space-y-3">
            <div>
              <h2 className="text-lg Sbold text-gray-900">Climapreneurs</h2>
              <p className="mt-1 text-sm text-gray-500">
                Each row is the kiln runs that climapreneur entered, and how far
                those runs have gone through packing, mixing, application, and
                the Rainbow sensor rule.
              </p>
            </div>
            <StatsTable
              empty="No climapreneurs match this search."
              head={
                <tr>
                  <th className="px-3 py-2 text-left">Climapreneur</th>
                  <th className="px-3 py-2 text-left">Sites</th>
                  {WORK_KEYS.filter((key) => key !== "climapreneurs").map((key) => (
                    <th key={key} className="px-3 py-2 text-right">
                      {WORK_LABELS[key]}
                    </th>
                  ))}
                </tr>
              }
            >
              {climapreneurs.map((row) => (
                <tr key={row.id} className="border-t border-gray-100">
                  <td className="whitespace-nowrap px-3 py-2 Smedium text-gray-900">
                    {row.name}
                  </td>
                  <td className="max-w-56 px-3 py-2 text-gray-600">
                    {row.sites.length > 0 ? row.sites.join(", ") : "—"}
                  </td>
                  {WORK_KEYS.filter((key) => key !== "climapreneurs").map((key) => (
                    <td
                      key={key}
                      className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-gray-800"
                    >
                      {formatCount(row[key])}
                    </td>
                  ))}
                </tr>
              ))}
            </StatsTable>
          </section>
        </>
      ) : null}
    </div>
  );
}

function StatsTable({
  head,
  children,
  empty,
}: {
  head: ReactNode;
  children: ReactNode;
  empty: string;
}) {
  const rows = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  return (
    <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-gray-50 text-xs font-medium uppercase tracking-wide text-gray-500">
          {head}
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="px-3 py-6 text-sm text-gray-500" colSpan={16}>
                {empty}
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </div>
  );
}
