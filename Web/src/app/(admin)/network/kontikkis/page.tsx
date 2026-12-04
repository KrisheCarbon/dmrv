"use client";

import { useIsDmrvViewer } from "@/components/DmrvViewerGate";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import DataTable from "@/components/table/DataTable";
import { listKontikkis } from "./actions";
import {
  resolveOperatorNames,
  resolveZoneName,
} from "./kontikkiQueries";
import { formatKontikkiCapacity, resolveKontikkiCapacity } from "./kontikkiLib";
import type { KontikkiTableRow } from "@/types";

export default function KontikkisPage() {
  const readOnly = useIsDmrvViewer();
  const [kontikkis, setKontikkis] = useState<KontikkiTableRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const fetchKontikkis = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const data = await listKontikkis();
      setKontikkis(
        data.map((k) => {
          const zone = Array.isArray(k.zone)
            ? k.zone[0]
            : k.zone;

          return {
            id: k.id,
            kontikki_code: k.kontikki_code ?? "—",
            kontikki_name: k.kontikki_name?.trim() || "—",
            module_id: k.module_id?.trim() || "—",
            port_id: k.port_id?.trim() || "—",
            zone: resolveZoneName(k),
            zone_id: zone?.id ?? k.zone_id ?? null,
            capacity: formatKontikkiCapacity(resolveKontikkiCapacity(k)),
            bulk_density:
              k.biochar_bulk_density_kg_m3 == null
                ? "Not measured"
                : `${k.biochar_bulk_density_kg_m3} kg/m³`,
            operators: resolveOperatorNames(k),
            density_run_1: k.density_run_1_kg_m3 ?? null,
            density_run_2: k.density_run_2_kg_m3 ?? null,
            density_run_3: k.density_run_3_kg_m3 ?? null,
            density_run_1_on:
              k.density_run_1_on?.slice(0, 10) ||
              k.density_measured_on?.slice(0, 10) ||
              null,
            density_run_2_on:
              k.density_run_2_on?.slice(0, 10) ||
              k.density_measured_on?.slice(0, 10) ||
              null,
            density_run_3_on:
              k.density_run_3_on?.slice(0, 10) ||
              k.density_measured_on?.slice(0, 10) ||
              null,
            density_video: k.density_video_url ?? null,
            status:
              k.status === "inactive"
                ? "Inactive"
                : k.status === "active"
                  ? "Active"
                  : "—",
            use_model: k.use_model === "mobile" ? "Mobile" : "Hub",
          };
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load kontikkis");
      setKontikkis([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchKontikkis();
  }, [fetchKontikkis]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">
            Kontikkis
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Manage pyrolysis units across your zone network.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <DownloadExcelButton
            filename="kontikkis.xlsx"
            sheet="Kontikkis"
            columns={[
              { label: "Kontikki ID", key: "kontikki_code" },
              { label: "Name", key: "kontikki_name" },
              { label: "Use", key: "use_model" },
              { label: "Module ID", key: "module_id" },
              { label: "Port ID", key: "port_id" },
              { label: "Zone", key: "zone" },
              { label: "Capacity", key: "capacity" },
              { label: "Dry bulk density", key: "bulk_density" },
              { label: "Density run 1", key: "density_run_1" },
              { label: "Run 1 date", key: "density_run_1_on" },
              { label: "Density run 2", key: "density_run_2" },
              { label: "Run 2 date", key: "density_run_2_on" },
              { label: "Density run 3", key: "density_run_3" },
              { label: "Run 3 date", key: "density_run_3_on" },
              { label: "Density videos", key: "density_video" },
              ...(readOnly ? [] : [{ label: "Operators", key: "operators" }]),
              { label: "Status", key: "status" },
            ]}
            rows={kontikkis}
          />
          {readOnly ? null : (
          <Link
            href="/network/kontikkis/new"
            className="inline-flex min-h-14 items-center rounded-xl bg-brand-dark px-4 text-sm font-medium text-white transition hover:bg-brand-dark-hover"
          >
            + Add kontikki
          </Link>
          )}
        </div>
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Could not load kontikkis: {error}
        </div>
      ) : null}

      <DataTable
        loading={loading}
        columns={[
          { key: "kontikki_code", label: "Kontikki ID" },
          { key: "kontikki_name", label: "Name" },
          { key: "use_model", label: "Use" },
          { key: "module_id", label: "Module ID" },
          { key: "port_id", label: "Port ID" },
          {
            key: "zone",
            label: "Zone",
            render: (_value, row) =>
              row.zone_id && row.zone !== "—" ? (
                <Link
                  href={`/network/zones/${row.zone_id}`}
                  className="font-medium text-brand-dark hover:underline"
                >
                  {row.zone}
                </Link>
              ) : (
                row.zone
              ),
          },
          { key: "capacity", label: "Capacity" },
          { key: "bulk_density", label: "Dry bulk density" },
          ...(readOnly ? [] : [{ key: "operators", label: "Operators" }]),
          { key: "status", label: "Status" },
        ]}
        rows={kontikkis}
        actions={(row) => (
          <button
            type="button"
            onClick={() => router.push(`/network/kontikkis/${row.id}`)}
            className="text-sm font-medium text-brand-dark hover:underline"
          >
            Open
          </button>
        )}
      />
    </div>
  );
}
