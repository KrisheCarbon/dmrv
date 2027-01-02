"use client";

import { useIsDmrvViewer } from "@/components/DmrvViewerGate";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import DataTable from "@/components/table/DataTable";
import { unwrapQuery } from "@/lib/queryResult";
import { listZones } from "./actions";
import { formatZoneClass } from "./zoneLib";

interface ZoneRow extends Record<string, unknown> {
  id: string;
  name: string;
  contact: string;
  zoneClass: string;
  mobile: string;
  status: string;
}

export default function ZonesPage() {
  const readOnly = useIsDmrvViewer();
  const [zones, setZones] = useState<ZoneRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  const fetchZones = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const data = unwrapQuery(
        await listZones(),
        "Failed to load zones",
      );
      setZones(
        data.map((p) => ({
          id: p.id,
          name: p.name ?? "—",
          contact: p.contact_name ?? "—",
          zoneClass: formatZoneClass(p.zone_class),
          mobile: p.mobile_number ?? "—",
          status:
            p.status === "inactive"
              ? "Inactive"
              : p.status === "active"
                ? "Active"
                : "—",
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load zones");
      setZones([]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    fetchZones();
  }, [fetchZones]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">
            Zones
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Zone heads and their details.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <DownloadExcelButton
            filename="zones.xlsx"
            loadSheets={async () => {
              return [
                {
                  name: "Zones",
                  columns: [
                    { label: "Name", key: "name" },
                    { label: "Zone head", key: "contact" },
                    { label: "Mobile", key: "mobile" },
                    { label: "Class", key: "zoneClass" },
                    { label: "Status", key: "status" },
                  ],
                  rows: zones,
                },
              ];
            }}
          />
          {readOnly ? null : (
            <Link
              href="/network/zones/new"
              className="inline-flex min-h-14 items-center rounded-xl bg-brand-dark px-4 text-sm font-medium text-white transition hover:bg-brand-dark-hover"
            >
              + Add zone
            </Link>
          )}
        </div>
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Could not load zones: {error}
        </div>
      ) : null}

      <DataTable
        loading={loading}
        columns={[
          { key: "name", label: "Name" },
          { key: "contact", label: "Zone head" },
          { key: "mobile", label: "Mobile" },
          { key: "zoneClass", label: "Class" },
          { key: "status", label: "Status" },
        ]}
        rows={zones}
        onRowClick={(row) => router.push(`/network/zones/${row.id}`)}
        actions={(row) => (
          <button
            type="button"
            onClick={() => router.push(`/network/zones/${row.id}`)}
            className="text-sm font-medium text-brand-dark hover:underline"
          >
            Open
          </button>
        )}
      />
    </div>
  );
}
