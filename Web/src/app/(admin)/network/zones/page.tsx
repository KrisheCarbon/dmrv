"use client";

import { useIsDmrvViewer } from "@/components/DmrvViewerGate";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import DataTable from "@/components/table/DataTable";
import { unwrapQuery } from "@/lib/queryResult";
import { listZones } from "./actions";
import { formatZoneClass, formatZoneRegistry, formatSiteModel } from "./zoneLib";
import { formatSiteNames } from "@/lib/siteNames";

interface ZoneRow extends Record<string, unknown> {
  id: string;
  name: string;
  contact: string;
  zoneClass: string;
  registry: string;
  model: string;
  sites: number;
  site_name: string;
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
          site_name: formatSiteNames(p.zone_sites),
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
          <p className="mt-1 text-sm text-text-secondary">
            Zones in the network, with site, contact, class, and status.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <DownloadExcelButton
            filename="zones.xlsx"
            loadSheets={async () => {
              const data = unwrapQuery(await listZones(), "Failed to load zones");
              const sites = data.flatMap((zone) =>
                (zone.zone_sites ?? []).map((site) => ({
                  zone: zone.name ?? "—",
                  site: site.site_name?.trim() || "—",
                  model: site.site_model ? formatSiteModel(site.site_model) : "—",
                  manager: site.site_manager_name?.trim() || "—",
                  villages:
                    site.zone_site_villages
                      ?.map((item) => item.cluster_villages?.village_name)
                      .filter(Boolean)
                      .join(", ") || "—",
                  partner: site.partner_organizations?.org_name ?? "—",
                  contributor: site.is_individual_contributor ? "Yes" : "No",
                  krishe: site.is_from_krishe ? "Yes" : "No",
                })),
              );
              return [
                {
                  name: "Zones",
                  columns: [
                    { label: "Name", key: "name" },
                    { label: "Site name", key: "site_name" },
                    { label: "Contact", key: "contact" },
                    { label: "Class", key: "zoneClass" },
                    { label: "Registry", key: "registry" },
                    { label: "Status", key: "status" },
                  ],
                  rows: zones,
                },
                {
                  name: "Sites",
                  columns: [
                    { label: "Zone", key: "zone" },
                    { label: "Site", key: "site" },
                    { label: "Model", key: "model" },
                    { label: "Site manager", key: "manager" },
                    { label: "Villages", key: "villages" },
                    { label: "Partner", key: "partner" },
                    { label: "Individual contributor", key: "contributor" },
                    { label: "From KriSHE", key: "krishe" },
                  ],
                  rows: sites,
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
          { key: "site_name", label: "Site name" },
          { key: "contact", label: "Contact" },
          { key: "zoneClass", label: "Class" },
          { key: "registry", label: "Registry" },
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
