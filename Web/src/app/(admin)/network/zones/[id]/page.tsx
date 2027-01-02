"use client";

import { useIsDmrvViewer } from "@/components/DmrvViewerGate";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import ZoneDocumentsSection from "../ZoneDocumentsSection";
import { deleteZone, getZone } from "../actions";
import { unwrapQuery } from "@/lib/queryResult";
import { formatZoneClass } from "../zoneLib";
import type { ZoneDetail } from "@/types";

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

          <DetailRow label="Zone head">{data.contact_name ?? "—"}</DetailRow>

          <DetailRow label="Email">{data.email ?? "—"}</DetailRow>

          <DetailRow label="Mobile number">{data.mobile_number ?? "—"}</DetailRow>

          <DetailRow label="Zone location">
            {zoneLocation?.place_name ??
              (zoneLocation
                ? `${zoneLocation.lat}, ${zoneLocation.lng}`
                : "—")}
          </DetailRow>
        </dl>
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
