import type { FieldPhotoMetadata } from "./pyrolysis";
import type {
  MixingEntryReviewStatus,
  MixingEntryStatusRecord,
} from "./mixingEntryStatus";

export const MIXING_MATERIAL_TYPES = [
  "biological_matrix_compost",
  "biochar_based_fertilizer",
  "solid_manure",
  "liquid_manure",
] as const;

export type MixingMaterialType = (typeof MIXING_MATERIAL_TYPES)[number];

export const MIXING_MATERIAL_LABELS: Record<MixingMaterialType, string> = {
  biological_matrix_compost: "Biological matrix compost",
  biochar_based_fertilizer: "Biochar based fertilizer",
  solid_manure: "Solid manure",
  liquid_manure: "Liquid manure",
};

export function mixingMaterialLabel(type: MixingMaterialType | string): string {
  return MIXING_MATERIAL_LABELS[type as MixingMaterialType] ?? type;
}

export const MIXING_ENTRY_SUBMISSION_STATUS = ["submitted"] as const;
export type MixingEntrySubmissionStatus =
  (typeof MIXING_ENTRY_SUBMISSION_STATUS)[number];

export interface MixingPyrolysisLinkRecord {
  pyrolysis_batch_id: string;
  protocol?: "csi" | "rainbow";
  kontikki_code?: string | null;
  batch_number?: string | null;
  zone_name?: string | null;
}

export interface MixingEntryRecord {
  id: string;
  operator_id: string;
  started_at: string;
  farm_id?: string | null;
  farm_name?: string | null;
  location_lat?: number | null;
  location_lng?: number | null;
  location_address?: string | null;
  material_type?: MixingMaterialType | null;
  material_to_biochar_ratio?: number | null;
  comment?: string | null;
  biochar_photo_url?: string | null;
  biochar_photo_metadata?: FieldPhotoMetadata | null;
  substrate_photo_url?: string | null;
  substrate_photo_metadata?: FieldPhotoMetadata | null;
  mixing_photo_url?: string | null;
  mixing_photo_metadata?: FieldPhotoMetadata | null;
  bag_code?: string | null;
  biochar_kg?: number | null;
  buyer_name?: string | null;
  buyer_contact?: string | null;
  production_batch_id?: string | null;
  production_batch_code?: string | null;
  status: MixingEntrySubmissionStatus;
  entry_status?: MixingEntryStatusRecord | null;
  pyrolysis_links: MixingPyrolysisLinkRecord[];
  created_at?: string;
  updated_at?: string;
}

export interface AvailableMixingPyrolysisBatch {
  id: string;
  batch_number?: string | null;
  kontikki_id: string;
  kontikki_code: string;
  zone_id?: string | null;
  zone_name?: string | null;
  session_completed_at?: string | null;
  yield_percent?: number | null;
  production_batch_id?: string | null;
  production_batch_code?: string | null;
  /** Sticker scanned during production. Mixing stores the batch by this value. */
  sample_qr_code?: string | null;
  generated_batch_code?: string | null;
  /** Which production table this batch came from. */
  protocol?: "csi" | "rainbow";
}

/**
 * Stored ratio is biochar parts when the other material is 1 part
 * (picker labels 1:1, 1:2, 1:3). Rainbow soil mixes must stay under
 * half biochar by volume, so the ratio must be below 1.
 */
export function biocharShareOfMix(materialToBiocharRatio: number): number {
  return materialToBiocharRatio / (1 + materialToBiocharRatio);
}

export function isRainbowMixVolumeAllowed(
  ratio: number | null | undefined,
): boolean {
  const value = Number(ratio);
  if (ratio == null || Number.isNaN(value) || value < 0) return false;
  return biocharShareOfMix(value) < 0.5;
}

/** Trimmed code, or null when the field is blank. */
export function canonicalCode(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/** What a Rainbow mixing entry still needs before it can be the delivery. */
export function rainbowDeliveryProblems(input: {
  bagCode?: string | null;
  bagQrCodes?: Array<string | null | undefined>;
  biocharKg?: number | null;
  buyerName?: string | null;
  buyerContact?: string | null;
  address?: string | null;
  productionBatchIds: Array<string | null | undefined>;
}): string[] {
  const problems: string[] = [];
  const scanned = (input.bagQrCodes ?? [])
    .map((code) => canonicalCode(code))
    .filter((code): code is string => Boolean(code));
  if (scanned.length === 0 && !canonicalCode(input.bagCode)) {
    problems.push("Scan the QR on each biochar bag.");
  }
  const kg = Number(input.biocharKg);
  if (input.biocharKg == null || Number.isNaN(kg) || kg <= 0) {
    problems.push("Enter how many kilograms of biochar were delivered.");
  }
  if (!input.buyerName?.trim()) {
    problems.push("Enter the buyer or user who received the biochar.");
  }
  if (!input.buyerContact?.trim()) {
    problems.push("Enter the buyer's phone or contact.");
  }
  if (!input.address?.trim()) {
    problems.push("A delivery needs an address.");
  }
  if (input.productionBatchIds.length === 0 || input.productionBatchIds.some((id) => !id)) {
    problems.push("These kiln runs do not have a production batch yet.");
  } else if (new Set(input.productionBatchIds).size !== 1) {
    problems.push("A delivery can include kiln runs from only one production batch.");
  }
  return problems;
}

/** Mixing entry row shown on a pyrolysis batch detail page. */
export interface PyrolysisBatchMixingEntrySummary {
  id: string;
  started_at: string;
  farm_id?: string | null;
  farm_name?: string | null;
  material_type?: MixingMaterialType | null;
  material_to_biochar_ratio?: number | null;
  operator_name: string;
  review_status: MixingEntryReviewStatus;
}

export interface CreateMixingEntryPayload {
  started_at: string;
  farm_id?: string | null;
  farm_name?: string | null;
  location_lat?: number | null;
  location_lng?: number | null;
  location_address?: string | null;
  material_type: MixingMaterialType;
  material_to_biochar_ratio?: number | null;
  comment?: string | null;
  biochar_photo_url?: string | null;
  biochar_photo_metadata?: FieldPhotoMetadata | null;
  substrate_photo_url?: string | null;
  substrate_photo_metadata?: FieldPhotoMetadata | null;
  mixing_photo_url?: string | null;
  mixing_photo_metadata?: FieldPhotoMetadata | null;
  bag_code?: string | null;
  bag_qr_codes?: string[];
  biochar_kg?: number | null;
  buyer_name?: string | null;
  buyer_contact?: string | null;
  /** Mobile mixes have no batch QR. The photos are the record. */
  kiln_use?: 'hub' | 'mobile' | null;
  pyrolysis_batch_ids: string[];
}
