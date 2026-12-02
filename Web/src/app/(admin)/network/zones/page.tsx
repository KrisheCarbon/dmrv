"use client";

import { useIsDmrvViewer } from "@/components/DmrvViewerGate";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import DataTable from "@/components/table/DataTable";
import { unwrapQuery } from "@/lib/queryResult";
import { listZones } from "./actions";
import { formatZoneClass, formatZoneRegistry, formatSiteModel } from "./zoneLib";

interface ZoneRow extends Record<string, unknown> {
  id: string;
  name: string;
  contact: string;
  zoneClass: string;
  registry: string;
  model: string;
  sites: number;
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
          registry: formatZoneRegistry(p.registry),
          model: p.operation_model ? formatSiteModel(p.operation_model) : "—",
          sites: p.zone_sites?.length ?? 0,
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
            Manage zones across your network.
          </p>
        </div>
        {readOnly ? null : (
          <Link
            href="/network/zones/new"
            className="rounded-xl bg-brand-dark px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-dark-hover"
          >
            + Add zone
          </Link>
        )}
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
          { key: "contact", label: "Contact" },
          { key: "zoneClass", label: "Class" },
          { key: "registry", label: "Registry" },
          { key: "model", label: "Model" },
          { key: "sites", label: "Sites" },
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
