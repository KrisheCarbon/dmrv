import type { BiomassCollectionRecord, FieldPhotoMetadata } from "@krishecarbon/shared";
import {
  biomassTravelSummary,
  describeFarmPhotoDistance,
  formatApplicationAcres,
} from "@krishecarbon/shared";
import type { DbRow } from "@/types/entities";
import { formatFieldCaptureDateTime } from "@/lib/fieldCaptureTime";
import { buildSearchIndex, photoMetadataSearchParts } from "@/lib/searchIndex";

export { formatApplicationAcres };

export interface BiomassCollectionTableRow extends DbRow {
  id: string;
  loaded: string;
  unloaded: string;
  farm_name: string;
  farm_id?: string | null;
  field_code: string;
  farm_acres: string;
  cluster_name: string;
  cluster_site_id: string;
  site_name: string;
  tractor_number: string;
  operator_name: string;
  distance_label: string;
  distance_detail: string;
  distance_flag: string;
  distance_known: boolean;
  distance_outside: boolean;
  travel_label: string;
  travel_detail: string;
  transit: string;
  search_index: string;
}

export function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

/** Time between the loaded and unloaded photo watermarks. */
export function transitDuration(record: BiomassCollectionRecord): string | null {
  const start = Date.parse(record.loaded_photo_metadata?.captured_at ?? record.loaded_at);
  const end = Date.parse(record.unloaded_photo_metadata?.captured_at ?? record.unloaded_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const minutes = Math.round((end - start) / 60000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

export function mapsUrl(metadata: FieldPhotoMetadata) {
  return `https://www.google.com/maps?q=${metadata.latitude},${metadata.longitude}`;
}

export function travelSummary(record: BiomassCollectionRecord) {
  return biomassTravelSummary({
    loaded: record.loaded_photo_metadata,
    unloaded: record.unloaded_photo_metadata,
  });
}

/** Sentence shown on the biomass dashboard flag. */
export function farmDistanceFlagText(summary: {
  short: string;
  detail: string;
  outsideLimit: boolean;
  distanceM: number | null;
}): string {
  if (summary.distanceM == null) return summary.short;
  const sentence = summary.detail.replace(/\.$/, "");
  return summary.outsideLimit ? `Outside 1 km. ${sentence}` : sentence;
}

export function farmDistanceSummary(record: BiomassCollectionRecord) {
  const latitude = record.loaded_photo_metadata?.latitude;
  const longitude = record.loaded_photo_metadata?.longitude;
  return describeFarmPhotoDistance(record.loaded_distance_from_farm_m, {
    hasGps: Number.isFinite(latitude) && Number.isFinite(longitude),
    hasBoundary: record.farm_has_mapped_boundary === true,
  });
}

export function biomassCollectionSearchIndex(record: BiomassCollectionRecord): string {
  return buildSearchIndex(
    record.id,
    record.farm_name,
    record.field_code,
    ...(record.sources ?? []).flatMap((source) => [
      source.farm_name,
      source.field_code,
      source.acres,
      source.biomass_tonnes,
      photoMetadataSearchParts(source.loaded_photo_metadata),
    ]),
    formatApplicationAcres(record.farm_area_acres),
    record.cluster_name,
    record.site_name,
    record.tractor_number,
    record.operator_name,
    record.operator_email,
    record.loaded_at,
    record.unloaded_at,
    formatFieldCaptureDateTime(record.loaded_at),
    formatFieldCaptureDateTime(record.unloaded_at),
    photoMetadataSearchParts(record.loaded_photo_metadata),
    photoMetadataSearchParts(record.unloaded_photo_metadata),
    farmDistanceSummary(record).short,
    farmDistanceSummary(record).detail,
    farmDistanceFlagText(farmDistanceSummary(record)),
    travelSummary(record).short,
    travelSummary(record).detail,
    transitDuration(record),
  );
}
