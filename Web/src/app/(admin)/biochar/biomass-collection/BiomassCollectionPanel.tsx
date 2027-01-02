"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  BIOMASS_COLLECTION_TRACTOR_NOTICE,
  describeFarmPhotoDistance,
  formatBiomassAcres,
  formatBiomassTonnes,
  type BiomassCollectionRecord,
  type BiomassCollectionSource,
  type FieldPhotoMetadata,
} from "@krishecarbon/shared";
import ApplicationMediaThumb from "../application/ApplicationMediaThumb";
import { formatFieldCaptureDateTime } from "@/lib/fieldCaptureTime";
import { getBiomassCollection } from "./actions";
import {
  farmDistanceFlagText,
  farmDistanceSummary,
  formatApplicationAcres,
  formatDateTime,
  mapsUrl,
  transitDuration,
  travelSummary,
} from "./biomassCollectionLib";

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-neutral-100 py-2.5 last:border-b-0 sm:grid-cols-[160px_1fr] sm:gap-4">
      <dt className="text-sm text-neutral-500">{label}</dt>
      <dd className="text-sm text-neutral-900">{children}</dd>
    </div>
  );
}

function PhotoMetadata({
  metadata,
  distanceDetail,
  distanceOutside,
}: {
  metadata?: FieldPhotoMetadata | null;
  distanceDetail?: string | null;
  distanceOutside?: boolean;
}) {
  if (!metadata) {
    return <p className="text-sm text-neutral-500">No metadata on this photo.</p>;
  }

  return (
    <dl>
      <DetailRow label="Captured (IST)">{formatFieldCaptureDateTime(metadata.captured_at)}</DetailRow>
      <DetailRow label="GPS">
        <a
          href={mapsUrl(metadata)}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-brand-dark hover:underline"
        >
          {metadata.latitude.toFixed(6)}, {metadata.longitude.toFixed(6)}
        </a>
        {metadata.accuracy_m != null ? ` · ±${Math.round(metadata.accuracy_m)} m` : ""}
      </DetailRow>
      <DetailRow label="Address">{metadata.address?.trim() || "—"}</DetailRow>
      {distanceDetail ? (
        <DetailRow label="From farm">
          <span
            className={
              distanceOutside
                ? "inline-flex rounded-xl bg-status-warning-bg px-2.5 py-1 text-xs font-medium text-status-warning"
                : "inline-flex rounded-xl bg-status-success-bg px-2.5 py-1 text-xs font-medium text-status-success"
            }
          >
            {distanceOutside ? `Outside 1 km. ${distanceDetail.replace(/\.$/, "")}` : distanceDetail.replace(/\.$/, "")}
          </span>
        </DetailRow>
      ) : null}
      <DetailRow label="Device time">{formatDateTime(metadata.device_time_iso)}</DetailRow>
    </dl>
  );
}

function sourcePhotoDistance(source: BiomassCollectionSource) {
  return describeFarmPhotoDistance(source.loaded_distance_from_farm_m, {
    hasGps: Number.isFinite(source.loaded_photo_metadata?.latitude),
    hasBoundary: source.loaded_distance_from_farm_m != null,
  });
}

function PhotoSection({
  title,
  url,
  metadata,
  distanceDetail,
  distanceOutside,
  layout,
}: {
  title: string;
  url: string;
  metadata?: FieldPhotoMetadata | null;
  distanceDetail?: string | null;
  distanceOutside?: boolean;
  layout: "drawer" | "page";
}) {
  return (
    <section className="rounded-xl border border-neutral-200 bg-white px-4 py-3">
      <h3 className="border-b border-neutral-100 pb-3 text-sm font-semibold text-neutral-950">
        {title}
      </h3>
      <p className="mt-3 rounded-xl bg-[var(--status-warning-bg)] px-3 py-2 text-xs font-medium text-status-warning">
        {BIOMASS_COLLECTION_TRACTOR_NOTICE}
      </p>
      <div className={layout === "page" ? "mt-3 grid gap-4 md:grid-cols-2" : "mt-3 space-y-3"}>
        <ApplicationMediaThumb url={url} mediaType="photo" label={title} size={layout} />
        <PhotoMetadata
          metadata={metadata}
          distanceDetail={distanceDetail}
          distanceOutside={distanceOutside}
        />
      </div>
    </section>
  );
}

export default function BiomassCollectionPanel({
  collectionId,
  onClose,
  embedded = false,
  fullPage = false,
}: {
  collectionId: string;
  onClose?: () => void;
  embedded?: boolean;
  fullPage?: boolean;
}) {
  const [data, setData] = useState<BiomassCollectionRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getBiomassCollection(collectionId)
      .then((result) => {
        if (cancelled) return;
        if (result.error || !result.data) {
          setError(result.error || "Failed to load biomass collection");
          return;
        }
        setData(result.data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load biomass collection");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center text-sm text-neutral-500">
        Loading biomass collection...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-3 p-4">
        <p className="text-sm text-red-600">{error ?? "Biomass collection not found."}</p>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-brand-dark hover:underline"
          >
            Close
          </button>
        ) : null}
      </div>
    );
  }

  const layout = embedded && !fullPage ? "drawer" : "page";
  const duration = transitDuration(data);
  const distance = farmDistanceSummary(data);
  const travel = travelSummary(data);

  return (
    <div className={embedded ? "flex h-full min-h-0 flex-col" : "space-y-4"}>
      <div className="shrink-0 border-b border-neutral-200 bg-white">
        <div className="flex items-start justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h2
              className={
                embedded
                  ? "truncate text-base font-semibold text-neutral-950"
                  : "text-2xl font-semibold tracking-tight text-neutral-950"
              }
            >
              {(data.sources?.length
                ? data.sources.length === 1
                  ? data.sources[0].farm_name
                  : `${data.sources[0].farm_name ?? "Farm"} + ${data.sources.length - 1} more`
                : data.farm_name) ?? "Farm not set"}{" "}
              → {data.site_name ?? "Site not set"}
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500">
              {formatFieldCaptureDateTime(data.loaded_at)} · {data.operator_name ?? "Unknown"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Link
              href={fullPage ? "/biochar/biomass-collection" : `/biochar/biomass-collection/${data.id}`}
              className="rounded-xl px-2 py-1.5 text-xs font-medium text-brand-dark hover:bg-neutral-100"
            >
              {fullPage ? "List" : "Open"}
            </Link>
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl p-1.5 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-700"
                aria-label="Close panel"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div
        className={
          embedded ? "min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3" : "space-y-3 px-0"
        }
      >
        <section className="rounded-xl border border-neutral-200 bg-white px-4 py-3">
          <dl>
            {data.sources && data.sources.length > 0 ? (
              <DetailRow label="Farms">
                <ul className="space-y-2">
                  {data.sources.map((source) => (
                    <li key={source.id ?? `${source.farm_field_id}-${source.acres}`}>
                      {source.farm_id && source.farm_name ? (
                        <Link
                          href={`/network/farmers/${source.farm_id}`}
                          className="font-medium text-brand-dark hover:underline"
                        >
                          {source.farm_name}
                        </Link>
                      ) : (
                        source.farm_name ?? "Farmer"
                      )}
                      {source.field_code ? ` · ${source.field_code}` : ""}
                      {` · ${formatBiomassAcres(source.acres)} collected`}
                      {source.area_acres != null
                        ? ` of ${formatBiomassAcres(source.area_acres)}`
                        : ""}
                      {formatBiomassTonnes(source.biomass_tonnes)
                        ? ` · ${formatBiomassTonnes(source.biomass_tonnes)}`
                        : ""}
                    </li>
                  ))}
                </ul>
              </DetailRow>
            ) : (
              <>
            <DetailRow label="Farmer">
              {data.farm_id && data.farm_name ? (
                <Link
                  href={`/network/farmers/${data.farm_id}`}
                  className="font-medium text-brand-dark hover:underline"
                >
                  {data.farm_name}
                </Link>
              ) : (
                data.farm_name ?? "—"
              )}
            </DetailRow>
            <DetailRow label="Plot">{data.field_code ?? "—"}</DetailRow>
            <DetailRow label="Farm area">{formatApplicationAcres(data.farm_area_acres)}</DetailRow>
              </>
            )}
            <DetailRow label="Production site">
              {data.cluster_name ? (
                <div className="text-xs text-neutral-500">{data.cluster_name}</div>
              ) : null}
              <div>{data.site_name ?? "—"}</div>
            </DetailRow>
            <DetailRow label="Tractor number">{data.tractor_number?.trim() || "—"}</DetailRow>
            <DetailRow label="From farm">
              {distance.distanceM == null ? (
                <span title={distance.detail}>{distance.short}</span>
              ) : (
                <span
                  title={distance.detail}
                  className={
                    distance.outsideLimit
                      ? "inline-flex rounded-xl bg-status-warning-bg px-2.5 py-1 text-xs font-medium text-status-warning"
                      : "inline-flex rounded-xl bg-status-success-bg px-2.5 py-1 text-xs font-medium text-status-success"
                  }
                >
                  {farmDistanceFlagText(distance)}
                </span>
              )}
            </DetailRow>
            <DetailRow label="Travelled">
              <span title={travel.detail}>{travel.detail}</span>
            </DetailRow>
            <DetailRow label="Loaded address">
              {data.loaded_photo_metadata?.address?.trim() || "—"}
            </DetailRow>
            <DetailRow label="Unloaded address">
              {data.unloaded_photo_metadata?.address?.trim() || "—"}
            </DetailRow>
            <DetailRow label="Operator">{data.operator_name ?? "—"}</DetailRow>
            <DetailRow label="Operator email">{data.operator_email?.trim() || "—"}</DetailRow>
            <DetailRow label="Entered">{formatDateTime(data.created_at)}</DetailRow>
            <DetailRow label="Loaded">{formatFieldCaptureDateTime(data.loaded_at)}</DetailRow>
            <DetailRow label="Unloaded">{formatFieldCaptureDateTime(data.unloaded_at)}</DetailRow>
            <DetailRow label="Transit time">{duration ?? "—"}</DetailRow>
          </dl>
        </section>

        {(data.sources ?? []).filter((source) => source.loaded_photo_url).length > 0
          ? (data.sources ?? [])
              .filter((source) => source.loaded_photo_url)
              .map((source) => {
                const sourceDistance = sourcePhotoDistance(source);
                return (
                  <PhotoSection
                    key={source.id ?? source.farm_field_id}
                    title={`Loaded at ${source.farm_name ?? "the farm"}${source.field_code ? ` (${source.field_code})` : ""}`}
                    url={source.loaded_photo_url ?? ""}
                    metadata={source.loaded_photo_metadata}
                    distanceDetail={
                      sourceDistance.distanceM != null ? sourceDistance.detail : null
                    }
                    distanceOutside={sourceDistance.outsideLimit}
                    layout={layout}
                  />
                );
              })
          : (
              <PhotoSection
                title="Loaded at the farm"
                url={data.loaded_photo_url}
                metadata={data.loaded_photo_metadata}
                distanceDetail={distance.distanceM != null ? distance.detail : null}
                distanceOutside={distance.outsideLimit}
                layout={layout}
              />
            )}
        <PhotoSection
          title="Unloaded at the production site"
          url={data.unloaded_photo_url}
          metadata={data.unloaded_photo_metadata}
          layout={layout}
        />
      </div>
    </div>
  );
}
