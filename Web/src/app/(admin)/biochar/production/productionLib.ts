import type {
  PyrolysisBatchMixingEntrySummary,
  PyrolysisBatchStatusFlag,
  PyrolysisBatchStatusPhotoKey,
  PyrolysisBatchStatusValue,
  PyrolysisBatchRecord,
} from "@krishecarbon/shared";
import {
  pyrolysisBatchStatusValueLabel,
  pyrolysisBatchStatusFlagValueLabel,
} from "@krishecarbon/shared";
import type { DbRow } from "@/types/entities";
import { buildSearchIndex } from "@/lib/searchIndex";

export const PYROLYSIS_PHOTOS_BUCKET = "pyrolysis";

export interface PyrolysisBatchListItem extends DbRow {
  id: string;
  batch_number?: string | null;
  generated_batch_code?: string | null;
  kiln_run_code?: string | null;
  kontikki_id: string;
  kontikki_code: string;
  kiln_use?: "hub" | "mobile" | null;
  session_id: string;
  session_status: string;
  operator_id: string;
  operator_name: string;
  cluster_id?: string | null;
  cluster_name: string;
  site_name?: string | null;
  yield_percent?: number | null;
  volume_percent?: number | null;
  pyrolysis_completed: boolean;
  review_status: PyrolysisBatchStatusValue;
  reviewed_at?: string | null;
  feedstock_name?: string | null;
  feedstock_id?: string | null;
  feedstock_quantity?: number | null;
  avg_feedstock_size_cm?: number | null;
  sample_id?: string | null;
  location_lat?: number | null;
  location_lng?: number | null;
  location_address?: string | null;
  comment?: string | null;
  reviewer_notes?: string | null;
  review_flag_text?: string[];
  moisture_readings?: (number | null)[];
  created_at?: string;
  updated_at?: string;
  entered_at?: string | null;
  uploaded_at?: string | null;
  entered_by_name?: string | null;
  temperature_flagged?: boolean;
  temperature_lowest_c?: number | null;
  temperature_block_message?: string | null;
}

export interface PyrolysisSensorReading {
  time_offset_seconds: number;
  temperature: number;
  recorded_at: string;
  top_c: number | null;
  middle_c: number | null;
  bottom_c: number | null;
}

export interface PyrolysisSensorLog {
  id: string;
  batch_name: string;
  kiln_id: string;
  started_at: string;
  ended_at: string;
  clock: "sensor" | "phone";
  point_count: number;
  lowest_c: number | null;
  ends_excluded: boolean;
  stayed_at_or_above_350: boolean | null;
  credit_status?: "flagged" | "clear" | "unknown";
  readings: PyrolysisSensorReading[];
}

export interface RainbowMoistureProof {
  slot: number;
  reading: number | null;
  photo_url: string | null;
  captured_at: string | null;
}

export interface RainbowLayerProof {
  sequence: number;
  photo_url: string | null;
  captured_at: string | null;
}

export interface RainbowRunProof {
  feedstock_class: "woody" | "other" | null;
  required_moisture_count: number;
  moisture_mean: number | null;
  moisture_mean_limit: number | null;
  highest_moisture: number | null;
  moisture_within_rules: boolean;
  moisture: RainbowMoistureProof[];
  layers: RainbowLayerProof[];
  last_layer_confirmed: boolean;
  flame_curtain_photo_url: string | null;
  flame_curtain_captured_at: string | null;
  volume_level_photo_url?: string | null;
  volume_level_captured_at?: string | null;
  biochar_volume_liters?: number | null;
  biochar_mass_kg?: number | null;
  quench_start_photo_url: string | null;
  quench_start_captured_at: string | null;
  quench_end_photo_url: string | null;
  quench_end_captured_at: string | null;
  quench_photos?: Array<{
    slot: number;
    photo_url: string | null;
    captured_at: string | null;
  }>;
  quench_duration_seconds?: number | null;
  quench_video_url?: string | null;
  quench_video_captured_at?: string | null;
  quench_video_duration_seconds?: number | null;
}

export interface PyrolysisBatchDetail extends PyrolysisBatchRecord {
  generated_batch_code?: string | null;
  session_status: string;
  session_completed_at?: string | null;
  operator_id: string;
  operator_name: string;
  cluster_id?: string | null;
  cluster_name: string;
  site_name?: string | null;
  protocol?: "csi" | "rainbow";
  kiln_use?: "hub" | "mobile" | null;
  kiln_photo_url?: string | null;
  kiln_photo_captured_at?: string | null;
  hardware_id?: string | null;
  sensor_logs?: PyrolysisSensorLog[];
  run_proof?: RainbowRunProof | null;
  volume_percent?: number | null;
  kontikki_capacity_liters?: number | null;
  biochar_bulk_density_kg_m3?: number | null;
  estimated_biochar_volume_liters?: number | null;
  estimated_biochar_mass_kg?: number | null;
  sample_spots?: Array<{
    spot: number;
    photo_url?: string | null;
    photo_metadata?: { captured_at?: string | null } | null;
  }>;
  sample_pile_photo_url?: string | null;
  sample_bag_code?: string | null;
  sample_bag_photo_url?: string | null;
  sample_bag_not_used?: boolean;
  sample_collected_at?: string | null;
  batch_status: {
    id: string;
    batch_id: string;
    status: PyrolysisBatchStatusValue;
    reviewer_notes?: string | null;
    reviewed_by?: string | null;
    reviewed_at?: string | null;
    reviewer?: { id: string; full_name?: string | null } | null;
    flags?: PyrolysisBatchStatusFlag[];
  } | null;
  mixing_entries?: PyrolysisBatchMixingEntrySummary[];
  temperature_flagged?: boolean;
  temperature_lowest_c?: number | null;
  temperature_block_message?: string | null;
}

export interface PyrolysisBatchTableRow extends DbRow {
  id: string;
  kiln_run_code?: string;
  run_date: string;
  run_date_iso: string;
  batch_label: string;
  kontikki_code: string;
  kiln_use: string;
  cluster: string;
  cluster_id?: string | null;
  site_name: string;
  operator_name: string;
  session_status: string;
  review_status: string;
  volume_percent: string;
  search_index: string;
}

const PHOTO_URL_FIELD: Record<PyrolysisBatchStatusPhotoKey, keyof PyrolysisBatchRecord> = {
  feedstock_photo: "feedstock_photo_url",
  feedstock_size_photo: "feedstock_size_photo_url",
  moisture_photo_1: "moisture_photo_url_1",
  moisture_photo_2: "moisture_photo_url_2",
  moisture_photo_3: "moisture_photo_url_3",
  moisture_photo_4: "moisture_photo_url_4",
  moisture_photo_5: "moisture_photo_url_5",
  stage_initial: "stage_initial_photo_url",
  stage_middle: "stage_middle_photo_url",
  stage_final: "stage_final_photo_url",
  stage_quenching: "stage_quenching_photo_url",
};

export function batchPhotoUrl(
  batch: PyrolysisBatchRecord,
  photoKey: PyrolysisBatchStatusPhotoKey,
): string | null {
  const field = PHOTO_URL_FIELD[photoKey];
  const value = batch[field];
  return typeof value === "string" ? value : null;
}

const KILN_RUN_CODE_DATE = /-(\d{2})(\d{2})(\d{2})-\d+$/;
const IST = "Asia/Kolkata";

function isoDateParts(iso: string): { year: number; month: number; day: number } | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function isoFromStamp(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return isoDateParts(value.slice(0, 10)) ? value.slice(0, 10) : null;
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Calendar day of the kiln run, as YYYY-MM-DD. Prefer the day stored in the kiln run ID. */
export function kilnRunDateIso(batch: {
  kiln_run_code?: string | null;
  entered_at?: string | null;
  created_at?: string | null;
}): string | null {
  const code = batch.kiln_run_code?.trim() ?? "";
  const match = code.match(KILN_RUN_CODE_DATE);
  if (match) {
    const day = match[1];
    const month = match[2];
    const year = String(2000 + Number(match[3]));
    const iso = `${year}-${month}-${day}`;
    if (isoDateParts(iso)) return iso;
  }
  return isoFromStamp(batch.entered_at) ?? isoFromStamp(batch.created_at);
}

/** Show the kiln run day as 30/12/2026. */
export function formatKilnRunDate(batch: {
  kiln_run_code?: string | null;
  entered_at?: string | null;
  created_at?: string | null;
}): string {
  const iso = kilnRunDateIso(batch);
  const parts = iso ? isoDateParts(iso) : null;
  if (!parts) return "—";
  return `${String(parts.day).padStart(2, "0")}/${String(parts.month).padStart(2, "0")}/${parts.year}`;
}

export function formatBatchLabel(batch: {
  batch_number?: string | null;
  generated_batch_code?: string | null;
  kontikki_code: string;
}) {
  const productionBatch = batch.generated_batch_code?.trim();
  if (productionBatch && (productionBatch.startsWith("PB-") || productionBatch.includes(" - "))) {
    return productionBatch;
  }
  if (batch.batch_number?.trim()) return batch.batch_number;
  return batch.kontikki_code;
}

export function productionBatchSearchIndex(batch: PyrolysisBatchListItem): string {
  return buildSearchIndex(
    batch.id,
    batch.batch_number,
    batch.generated_batch_code,
    batch.kiln_run_code,
    formatKilnRunDate(batch),
    kilnRunDateIso(batch),
    batch.kontikki_code,
    batch.kontikki_id,
    batch.kiln_use,
    batch.cluster_name,
    batch.cluster_id,
    batch.site_name,
    batch.operator_name,
    batch.session_status,
    batch.review_status,
    pyrolysisBatchStatusValueLabel(batch.review_status),
    batch.feedstock_name,
    batch.feedstock_id,
    batch.feedstock_quantity,
    batch.avg_feedstock_size_cm,
    batch.sample_id,
    batch.location_address,
    batch.location_lat,
    batch.location_lng,
    batch.comment,
    batch.reviewer_notes,
    batch.review_flag_text,
    batch.moisture_readings,
    batch.yield_percent,
    batch.pyrolysis_completed ? "completed" : "in progress",
    batch.temperature_flagged ? "Flagged" : "",
    batch.temperature_block_message,
    batch.reviewed_at,
    batch.created_at,
    batch.updated_at,
  );
}

export function formatReviewStatus(status: PyrolysisBatchStatusValue) {
  return pyrolysisBatchStatusValueLabel(status);
}

export function formatFlagStatus(
  status: Parameters<typeof pyrolysisBatchStatusFlagValueLabel>[0],
) {
  return pyrolysisBatchStatusFlagValueLabel(status);
}

export function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export function reviewStatusTone(
  status: PyrolysisBatchStatusValue,
): "neutral" | "success" | "warning" | "danger" {
  switch (status) {
    case "accepted":
      return "success";
    case "rejected":
      return "danger";
    case "on_hold":
      return "warning";
    default:
      return "neutral";
  }
}

export function flagStatusTone(
  status: Parameters<typeof pyrolysisBatchStatusFlagValueLabel>[0],
): "success" | "warning" | "danger" {
  switch (status) {
    case "accepted":
      return "success";
    case "rejected":
      return "danger";
    default:
      return "warning";
  }
}

export function flagMap(
  flags: PyrolysisBatchStatusFlag[] | undefined,
): Map<string, PyrolysisBatchStatusFlag> {
  const map = new Map<string, PyrolysisBatchStatusFlag>();
  for (const flag of flags ?? []) {
    map.set(`${flag.target_type}:${flag.target_key}`, flag);
  }
  return map;
}
