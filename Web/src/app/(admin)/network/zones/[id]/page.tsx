"use client";

import { useIsDmrvViewer } from "@/components/DmrvViewerGate";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import DataTable from "@/components/table/DataTable";
import SiteBoundaryMap from "@/components/maps/SiteBoundaryMap";
import { parseBoundaryGeojson } from "@krishecarbon/shared";
import ZoneDocumentsSection from "../ZoneDocumentsSection";
import { deleteZone, getZone } from "../actions";
import { unwrapQuery } from "@/lib/queryResult";
import {
  affiliationFromZone,
  formatZoneClass,
  formatZoneRegistry,
  formatSiteModel,
  resolveAffiliationLabel,
  resolveKontikkiOperators,
  resolveSiteAffiliation,
} from "../zoneLib";
import type { ZoneDetail } from "@/types";

interface KontikkiRow extends Record<string, unknown> {
  id: string;
  code: string;
  name: string;
  status: string;
  moduleId: string;
  portId: string;
  operators: string;
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-neutral-100 py-4 last:border-b-0 sm:grid-cols-[180px_1fr] sm:gap-8">
      <dt className="text-sm text-neutral-500">{label}</dt>
      <dd className="text-sm text-neutral-900">{children}</dd>
    </div>
  );
}

export default function ZoneViewPage() {
  const readOnly = useIsDmrvViewer();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const [data, setData] = useState<ZoneDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function fetchData(options?: { silent?: boolean }) {
    if (!id) return;
    if (!options?.silent) {
      setLoading(true);
    }
    setError(null);

    try {
      const zone = unwrapQuery(
        await getZone(id),
        "Failed to load zone",
      );
      setData(zone);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load zone");
      setData(null);
    }

    if (!options?.silent) {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchData();
  }, [id]);

  async function handleDelete() {
    if (!data?.id) return;

    const confirmed = window.confirm(
      "This will permanently delete this zone.\n\nThis action cannot be undone.\n\nContinue?",
    );

    if (!confirmed) return;

    setDeleting(true);

    try {
      await deleteZone(data.id);
      router.push("/network/zones");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete zone");
      setDeleting(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-neutral-500">Loading...</p>;
  }

  if (error && !data) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-red-600">Could not load zone: {error}</p>
        <button
          type="button"
          onClick={() => router.push("/network/zones")}
          className="text-sm text-brand-dark hover:underline"
        >
          Back to zones
        </button>
      </div>
    );
  }

  if (!data) {
    return <p className="text-sm text-red-600">Zone not found.</p>;
  }

  const zoneLocation = data.zone_location;
  const sites = data.zone_sites ?? [];
  const kontikkis = data.kontikkis ?? [];

  const supervisors =
    data.zone_supervisors?.map((assignment) => {
      const user = Array.isArray(assignment.users)
        ? assignment.users[0]
        : assignment.users;
      return user?.full_name?.trim() || "Unnamed supervisor";
    }) ?? [];

  const clusters =
    data.zone_clusters?.map((assignment) => {
      const cluster = Array.isArray(assignment.clusters)
        ? assignment.clusters[0]
        : assignment.clusters;
      const name = cluster?.name?.trim() || "Unnamed cluster";
      const side = assignment.model === "mobile" ? "Mobile" : "Hub";
      return `${name} · ${side}`;
    }) ?? [];

  const kontikkiRows: KontikkiRow[] = kontikkis.map((kontikki) => ({
    id: kontikki.id,
    code: kontikki.kontikki_code ?? "—",
    name: kontikki.kontikki_name?.trim() || "—",
    status:
      kontikki.status === "inactive"
        ? "Inactive"
        : kontikki.status === "active"
          ? "Active"
          : "—",
    moduleId: kontikki.module_id?.trim() || "—",
    portId: kontikki.port_id?.trim() || "—",
    operators: resolveKontikkiOperators(kontikki.kontikki_operators),
  }));

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <button
          type="button"
          onClick={() => router.push("/network/zones")}
          className="text-sm font-medium text-neutral-500 transition hover:text-neutral-950"
        >
          ← Back to zones
        </button>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-950">
          {data.name}
        </h1>
        {data.zone_code ? (
          <p className="mt-1 text-sm text-neutral-500">
            Zone ID: {data.zone_code}
            {data.registry
              ? ` · ${formatZoneRegistry(data.registry)}`
              : ""}
            {data.registry_zone_id
              ? ` · Registry ID: ${data.registry_zone_id}`
              : ""}
          </p>
        ) : (
          <p className="mt-1 text-sm text-neutral-400">Zone ID: Not assigned</p>
        )}
      </div>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <section className="rounded-2xl border border-neutral-200 bg-white shadow-sm shadow-neutral-200/40">
        <div className="flex items-center justify-between border-b border-neutral-100 px-6 py-4">
          <h2 className="text-lg font-semibold text-neutral-900">Details</h2>
          <div className="flex items-center gap-2">
            {readOnly ? null : (
              <Link
                href={`/network/zones/${data.id}/edit`}
                className="inline-flex min-h-[38px] min-w-[70px] items-center justify-center rounded-xl border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50"
              >
                Edit
              </Link>
            )}
            {readOnly ? null : (
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="inline-flex items-center justify-center rounded-xl border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50"
              >
                {deleting ? "Deleting..." : "Delete"}
              </button>
            )}
          </div>
        </div>

        <dl className="px-6 py-2">
          <DetailRow label="Name">{data.name}</DetailRow>

          <DetailRow label="Registry">
            <span>{formatZoneRegistry(data.registry)}</span>
            {data.registry ? (
              <span className="mt-1 block text-xs text-neutral-500">
                Locked at registration. CSI and Rainbow production data cannot be mixed.
              </span>
            ) : null}
          </DetailRow>

          <DetailRow label="Registry zone ID">
            {data.registry_zone_id ? (
              <span className="font-mono">{data.registry_zone_id}</span>
            ) : (
              "—"
            )}
          </DetailRow>

          <DetailRow label="Class">
            {formatZoneClass(data.zone_class)}
          </DetailRow>

          <DetailRow label="Status">
            <span
              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                data.status === "inactive"
                  ? "bg-neutral-100 text-neutral-600"
                  : "bg-brand-green/10 text-brand-dark"
              }`}
            >
              {data.status ?? "active"}
            </span>
          </DetailRow>

          <DetailRow label="Contact name">{data.contact_name ?? "—"}</DetailRow>

          <DetailRow label="Email">{data.email ?? "—"}</DetailRow>

          <DetailRow label="Mobile number">{data.mobile_number ?? "—"}</DetailRow>

          <DetailRow label="Production start date">
            {data.production_started_on?.slice(0, 10) ?? "—"}
          </DetailRow>

          <DetailRow label="Affiliation">
            {resolveAffiliationLabel({
              ...affiliationFromZone(data),
              partner_organizations: data.partner_organizations,
            })}
          </DetailRow>

          <DetailRow label="Operating model">
            {data.operation_model ? formatSiteModel(data.operation_model) : "—"}
          </DetailRow>

          <DetailRow label="Zone location">
            {zoneLocation?.place_name ??
              (zoneLocation
                ? `${zoneLocation.lat}, ${zoneLocation.lng}`
                : "—")}
          </DetailRow>

          <DetailRow label="Clusters">
            {clusters.length ? (
              <ul className="space-y-2">
                {clusters.map((name, index) => (
                  <li key={`${name}-${index}`} className="flex items-center gap-2">
                    <span className="text-neutral-400" aria-hidden>
                      &#9679;
                    </span>
                    <span>{name}</span>
                  </li>
                ))}
              </ul>
            ) : (
              "—"
            )}
          </DetailRow>

          {readOnly ? null : (
            <DetailRow label="Supervisors">
              {supervisors.length ? (
                <ul className="space-y-2">
                  {supervisors.map((name, index) => (
                    <li key={`${name}-${index}`} className="flex items-center gap-2">
                      <span className="text-neutral-400" aria-hidden>
                        &#9679;
                      </span>
                      <span>{name}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                "—"
              )}
            </DetailRow>
          )}
        </dl>
      </section>

      <section className="rounded-2xl border border-neutral-200 bg-white shadow-sm shadow-neutral-200/40">
        <div className="flex items-center justify-between border-b border-neutral-100 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-neutral-900">Project sites</h2>
            <p className="mt-0.5 text-sm text-neutral-500">
              Fixed project sites for this zone.
            </p>
          </div>
          {readOnly ? null : (
            <Link
              href={`/network/zones/${data.id}/edit`}
              className="inline-flex items-center justify-center rounded-xl border border-neutral-200 px-3 py-1.5 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50"
            >
              Add site
            </Link>
          )}
        </div>

        <div className="px-6 py-4">
          {sites.length === 0 ? (
            <p className="text-sm text-neutral-500">No project sites yet.</p>
          ) : (
            <div className="divide-y divide-neutral-100">
              {sites.map((site) => {
                const location = site.site_location;

                return (
                  <dl key={site.id} className="py-2 first:pt-0 last:pb-0">
                    <DetailRow label="Site name">
                      {site.site_name?.trim() || "Unnamed site"}
                    </DetailRow>
                    <DetailRow label="Affiliation">
                      {resolveSiteAffiliation(site)}
                    </DetailRow>
                    <DetailRow label="Site location">
                      {location?.place_name ??
                        (location
                          ? `${location.lat}, ${location.lng}`
                          : "—")}
                    </DetailRow>
                    <DetailRow label="Site boundary">
                      {parseBoundaryGeojson(site.boundary_geojson).length >= 3 ? (
                        <div className="mt-2 max-w-xl">
                          <SiteBoundaryMap
                            readOnly
                            points={parseBoundaryGeojson(site.boundary_geojson)}
                          />
                        </div>
                      ) : (
                        "Not drawn yet. Edit this zone and trace the site before the next kiln run."
                      )}
                    </DetailRow>
                    <DetailRow label="Villages">
                      {(site.zone_site_villages ?? [])
                        .map((row) => row.cluster_villages?.village_name?.trim())
                        .filter((name): name is string => Boolean(name))
                        .join(", ") || "—"}
                    </DetailRow>
                    <DetailRow label="Site manager">
                      {site.site_manager_name ?? "—"}
                    </DetailRow>
                    <DetailRow label="Manager contact">
                      {[site.site_manager_email, site.site_manager_mobile]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </DetailRow>
                  </dl>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-neutral-200 bg-white shadow-sm shadow-neutral-200/40">
        <div className="flex items-center justify-between border-b border-neutral-100 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-neutral-900">Kontikkis</h2>
            <p className="mt-0.5 text-sm text-neutral-500">
              Pyrolysis units assigned to this zone.
            </p>
          </div>
          {readOnly ? null : (
            <Link
              href={`/network/kontikkis/new?zoneId=${data.id}`}
              className="inline-flex items-center justify-center rounded-xl bg-brand-dark px-3 py-1.5 text-sm font-medium text-white transition hover:bg-brand-dark-hover"
            >
              + Add kontikki
            </Link>
          )}
        </div>

        <div className="px-6 py-4">
          <DataTable
            emptyText="No kontikkis assigned to this zone yet."
            columns={[
              { key: "code", label: "Kontikki ID" },
              { key: "name", label: "Name" },
              { key: "status", label: "Status" },
              { key: "moduleId", label: "Hardware module ID" },
              { key: "portId", label: "Port ID" },
              ...(readOnly ? [] : [{ key: "operators", label: "Operators" }]),
            ]}
            rows={kontikkiRows}
            onRowClick={(row) => router.push(`/network/kontikkis/${row.id}`)}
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
      </section>

      <ZoneDocumentsSection
        zoneId={data.id}
        contractUrl={data.contract_url}
        trainingCertUrl={data.training_cert_url}
        onUpdated={() => fetchData({ silent: true })}
      />
    </div>
  );
}
