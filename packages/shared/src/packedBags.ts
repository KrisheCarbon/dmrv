import type { FieldPhotoMetadata } from "./pyrolysis";
import { normalizeSampleQrCode } from "./pyrolysis";

export const normalizeBagQrCode = normalizeSampleQrCode;

export interface PackedBagRecord {
  id: string;
  operator_id: string;
  qr_code: string;
  weight_kg: number;
  production_batch_label?: string | null;
  pyrolysis_batch_id?: string | null;
  protocol?: string | null;
  kontikki_code?: string | null;
  batch_number?: string | null;
  qr_photo_url?: string | null;
  qr_photo_metadata?: FieldPhotoMetadata | null;
  pack_photo_url?: string | null;
  pack_photo_metadata?: FieldPhotoMetadata | null;
  weigh_photo_url?: string | null;
  weigh_photo_metadata?: FieldPhotoMetadata | null;
  packed_at: string;
  created_at?: string;
  updated_at?: string;
}

export interface CreatePackedBagPayload {
  qr_code: string;
  weight_kg: number;
  production_batch_label?: string | null;
  pyrolysis_batch_id?: string | null;
  protocol?: string | null;
  kontikki_code?: string | null;
  batch_number?: string | null;
  qr_photo_url?: string | null;
  qr_photo_metadata?: FieldPhotoMetadata | null;
  pack_photo_url?: string | null;
  pack_photo_metadata?: FieldPhotoMetadata | null;
  weigh_photo_url?: string | null;
  weigh_photo_metadata?: FieldPhotoMetadata | null;
  packed_at: string;
}

export function packedBagWeightKg(value: number | null | undefined): number | null {
  if (value == null || Number.isNaN(value) || value <= 0 || value >= 10000) return null;
  return Math.round(value * 1000) / 1000;
}

export function isPackedBagComplete(bag: {
  qr_code?: string | null;
  weight_kg?: number | null;
  production_batch_label?: string | null;
  qr_photo_local_uri?: string | null;
  qr_photo_url?: string | null;
  pack_photo_local_uri?: string | null;
  pack_photo_url?: string | null;
  weigh_photo_local_uri?: string | null;
  weigh_photo_url?: string | null;
}): boolean {
  return Boolean(
    normalizeBagQrCode(bag.qr_code) &&
      bag.production_batch_label?.trim() &&
      packedBagWeightKg(bag.weight_kg) != null &&
      (bag.qr_photo_local_uri || bag.qr_photo_url) &&
      (bag.pack_photo_local_uri || bag.pack_photo_url) &&
      (bag.weigh_photo_local_uri || bag.weigh_photo_url),
  );
}
