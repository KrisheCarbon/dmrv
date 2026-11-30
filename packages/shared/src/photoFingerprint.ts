/**
 * Fingerprints for kiln evidence photos.
 * SHA-256 is the exact stored file. A near match is the same capture reused
 * on another kiln run: the same timestamp and the same place, with different bytes.
 * Kilns at one hub share a place, so the timestamp has to match exactly.
 * Looking alike is not a match. A difference hash may still be stored from the
 * camera photo, and the duplicate check does not use it.
 */

export const DHASH_WIDTH = 9;
export const DHASH_HEIGHT = 8;
/** Decimal degrees. Two readings of one spot still meet; a different place does not. */
export const CAPTURE_PLACE_DECIMALS = 5;

export type EvidenceRegistry = "csi" | "rainbow";

export type EvidencePhotoSlot = {
  photo_key: string;
  sha256: string | null;
  dhash: string | null;
  captured_at: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type EvidenceFingerprint = {
  registry: EvidenceRegistry;
  batch_id: string;
  photo_key: string;
  kontikki_id: string | null;
  kontikki_code: string | null;
  sha256: string | null;
  dhash: string | null;
  captured_at: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type PhotoDuplicateMatch = {
  photo_key: string;
  match_kind: "exact" | "near";
  distance: number | null;
  other_registry: EvidenceRegistry;
  other_batch_id: string;
  other_photo_key: string;
  other_kontikki_code: string | null;
  sha256: string | null;
};

const SCALAR_METADATA: Array<[string, string]> = [
  ["kiln_photo_metadata", "kiln"],
  ["feedstock_photo_metadata", "feedstock"],
  ["feedstock_size_photo_metadata", "feedstock_size"],
  ["sample_photo_metadata", "sample"],
  ["sample_qr_photo_metadata", "sample_qr"],
  ["sample_packet_photo_metadata", "sample_packet"],
  ["sample_drum_photo_metadata", "sample_drum"],
  ["sample_pile_photo_metadata", "sample_pile"],
  ["sample_bag_photo_metadata", "sample_bag"],
  ["flame_curtain_photo_metadata", "flame_curtain"],
  ["quench_start_photo_metadata", "quench_start"],
  ["quench_end_photo_metadata", "quench_end"],
  ["quench_video_metadata", "quench_video"],
  ["stage_initial_photo_metadata", "stage_initial"],
  ["stage_middle_photo_metadata", "stage_middle"],
  ["stage_final_photo_metadata", "stage_final"],
  ["stage_quenching_photo_metadata", "stage_quenching"],
];

/** A 16-character lowercase difference hash, or null. */
export function evidenceDhash(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().toLowerCase();
  return /^[a-f0-9]{16}$/.test(hex) ? hex : null;
}

function evidenceSha256(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(hex) ? hex : null;
}

/**
 * 64-bit difference hash. `luma` is row-major brightness for a 9×8 image.
 * Each bit says whether the pixel on the left is brighter than the one on its right.
 */
export function differenceHashFromLuma(
  luma: Uint8Array,
  width = DHASH_WIDTH,
  height = DHASH_HEIGHT,
): string {
  if (width !== DHASH_WIDTH || height !== DHASH_HEIGHT) {
    throw new Error("Difference hash needs a 9 by 8 image.");
  }
  if (luma.length < width * height) {
    throw new Error("Difference hash image is incomplete.");
  }

  let bits = 0n;
  let bit = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      if (luma[y * width + x] > luma[y * width + x + 1]) {
        bits |= 1n << BigInt(bit);
      }
      bit += 1;
    }
  }
  return bits.toString(16).padStart(16, "0");
}

export function hammingDistance(left: string, right: string): number {
  const a = evidenceDhash(left);
  const b = evidenceDhash(right);
  if (!a || !b) return 64;
  let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (xor > 0n) {
    count += Number(xor & 1n);
    xor >>= 1n;
  }
  return count;
}

function capturedAt(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function coordinate(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

/** The capture timestamp to the millisecond, or null when the time cannot be read. */
export function captureInstant(value: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString();
}

/** Place rounded to the match precision, or null for a missing or zero fix. */
export function capturePlace(latitude: number | null, longitude: number | null): string | null {
  if (latitude == null || longitude == null) return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  return `${latitude.toFixed(CAPTURE_PLACE_DECIMALS)},${longitude.toFixed(CAPTURE_PLACE_DECIMALS)}`;
}

function slotFromMetadata(photoKey: string, metadata: unknown): EvidencePhotoSlot | null {
  if (!metadata || typeof metadata !== "object") return null;
  const row = metadata as Record<string, unknown>;
  const sha256 = evidenceSha256(row.sha256);
  const dhash = evidenceDhash(row.dhash);
  const captured_at = capturedAt(row.captured_at);
  const latitude = coordinate(row.latitude);
  const longitude = coordinate(row.longitude);
  if (!sha256 && !(captureInstant(captured_at) && capturePlace(latitude, longitude))) return null;
  return {
    photo_key: photoKey,
    sha256,
    dhash,
    captured_at,
    latitude,
    longitude,
  };
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object");
}

function numberOr(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Reads every hashed photo on a CSI or Rainbow kiln-run record. */
export function collectEvidenceSlots(record: Record<string, unknown>): EvidencePhotoSlot[] {
  const slots: EvidencePhotoSlot[] = [];
  const push = (slot: EvidencePhotoSlot | null) => {
    if (slot) slots.push(slot);
  };

  for (const [field, photoKey] of SCALAR_METADATA) {
    push(slotFromMetadata(photoKey, record[field]));
  }

  const moisture = asRecords(record.moisture);
  if (moisture.length > 0) {
    moisture.forEach((item, index) => {
      push(slotFromMetadata(`moisture_${numberOr(item.slot, index + 1)}`, item.photo_metadata));
    });
  } else {
    for (let slot = 1; slot <= 10; slot += 1) {
      push(slotFromMetadata(`moisture_${slot}`, record[`moisture_photo_metadata_${slot}`]));
    }
  }

  asRecords(record.biomass_loads).forEach((item, index) => {
    push(slotFromMetadata(`biomass_${numberOr(item.sequence, index + 1)}`, item.photo_metadata));
  });

  asRecords(record.sample_spots).forEach((item, index) => {
    push(slotFromMetadata(`sample_spot_${numberOr(item.spot, index + 1)}`, item.photo_metadata));
  });

  asRecords(record.quench_photos).forEach((item, index) => {
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : String(index + 1);
    push(slotFromMetadata(`quench_${id}`, item.photo_metadata));
  });

  return slots;
}

function pairKey(match: PhotoDuplicateMatch): string {
  return [
    match.photo_key,
    match.match_kind,
    match.other_registry,
    match.other_batch_id,
    match.other_photo_key,
  ].join("|");
}

/**
 * An exact match is the same stored file, including two slots on one kiln run.
 * A near match is a different kiln run whose photo has the same capture timestamp
 * and the same place, but not the same file. A similar kontikki is not a match.
 */
export function findPhotoDuplicates(input: {
  registry: EvidenceRegistry;
  batchId: string;
  kontikkiCode?: string | null;
  slots: EvidencePhotoSlot[];
  others: EvidenceFingerprint[];
}): PhotoDuplicateMatch[] {
  const slots = input.slots.filter(
    (slot) => slot.sha256 || (captureInstant(slot.captured_at) && capturePlace(slot.latitude, slot.longitude)),
  );
  const matches: PhotoDuplicateMatch[] = [];
  const seen = new Set<string>();

  const add = (match: PhotoDuplicateMatch) => {
    const key = pairKey(match);
    if (seen.has(key)) return;
    seen.add(key);
    matches.push(match);
  };

  for (let i = 0; i < slots.length; i += 1) {
    for (let j = i + 1; j < slots.length; j += 1) {
      const left = slots[i];
      const right = slots[j];
      if (!left.sha256 || left.sha256 !== right.sha256) continue;
      add(exactMatch(input, left, right.photo_key));
      add(exactMatch(input, right, left.photo_key));
    }
  }

  for (const slot of slots) {
    for (const other of input.others) {
      if (
        other.registry === input.registry &&
        other.batch_id === input.batchId &&
        other.photo_key === slot.photo_key
      ) {
        continue;
      }
      if (slot.sha256 && slot.sha256 === other.sha256) {
        add({
          photo_key: slot.photo_key,
          match_kind: "exact",
          distance: null,
          other_registry: other.registry,
          other_batch_id: other.batch_id,
          other_photo_key: other.photo_key,
          other_kontikki_code: other.kontikki_code,
          sha256: slot.sha256,
        });
        continue;
      }
      if (other.batch_id === input.batchId && other.registry === input.registry) continue;
      const slotInstant = captureInstant(slot.captured_at);
      const otherInstant = captureInstant(other.captured_at);
      const slotPlace = capturePlace(slot.latitude, slot.longitude);
      const otherPlace = capturePlace(other.latitude, other.longitude);
      if (!slotInstant || slotInstant !== otherInstant || !slotPlace || slotPlace !== otherPlace) continue;
      add({
        photo_key: slot.photo_key,
        match_kind: "near",
        distance: null,
        other_registry: other.registry,
        other_batch_id: other.batch_id,
        other_photo_key: other.photo_key,
        other_kontikki_code: other.kontikki_code,
        sha256: slot.sha256,
      });
    }
  }

  return matches;
}

function exactMatch(
  input: { registry: EvidenceRegistry; batchId: string; kontikkiCode?: string | null },
  slot: EvidencePhotoSlot,
  otherPhotoKey: string,
): PhotoDuplicateMatch {
  return {
    photo_key: slot.photo_key,
    match_kind: "exact",
    distance: null,
    other_registry: input.registry,
    other_batch_id: input.batchId,
    other_photo_key: otherPhotoKey,
    other_kontikki_code: input.kontikkiCode ?? null,
    sha256: slot.sha256,
  };
}
