import { RAINBOW_LAB_BATCH_TONNES } from "./rainbowCredits";

/** Private file bucket for the five Site Composite Sample photos. */
export const SITE_COMPOSITE_SAMPLE_BUCKET = "site-composite-samples";

export const SITE_COMPOSITE_SAMPLE_PHOTO_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

/**
 * One bag from the site pile, after the production batch has closed.
 * The phone keeps the mixed-pile photo, the packet photo, and the scanned QR.
 */
export const SITE_COMPOSITE_SAMPLE_STEPS = [
  {
    key: "pile",
    label: "Mixed pile",
    detail: "Photograph the mixed site pile.",
  },
  {
    key: "packet",
    label: "Packet with QR",
    detail: "Photograph the packet with the QR on it.",
  },
] as const;

/** Older samples stored the full grind-and-shovel sequence. They still display. */
const LEGACY_SITE_COMPOSITE_STEPS = [
  { key: "ground", label: "Ground under 3 mm", detail: "Earlier mixing step." },
  { key: "shovel_first", label: "Mix the ground pile", detail: "Earlier mixing step." },
  { key: "spots_first", label: "Ten spots, put back together", detail: "Earlier mixing step." },
  { key: "shovel_second", label: "Mix that pile", detail: "Earlier mixing step." },
  { key: "sample", label: "Site Composite Sample", detail: "Earlier sample bag." },
] as const;

export type SiteCompositeSampleStep =
  | (typeof SITE_COMPOSITE_SAMPLE_STEPS)[number]["key"]
  | (typeof LEGACY_SITE_COMPOSITE_STEPS)[number]["key"];

export type SiteCompositeSampleCloseReason = "200 tonnes" | "6 months";

export interface SiteCompositeSamplePhotoInput {
  step: SiteCompositeSampleStep;
  path: string;
  file_name: string;
  content_type: string;
  captured_at: string;
  latitude: number;
  longitude: number;
  address?: string | null;
}

export interface SiteCompositeSamplePhotoRecord {
  step: SiteCompositeSampleStep;
  label: string;
  detail: string;
  signed_url: string | null;
  captured_at: string;
  latitude: number;
  longitude: number;
}

export interface SiteCompositeSampleRecord {
  id: string;
  collector_name: string;
  collected_at: string;
  latitude: number;
  longitude: number;
  remainder_kg: number | null;
  sample_qr_code: string | null;
  photos: SiteCompositeSamplePhotoRecord[];
}

/** One closed production batch. The run count is a total, not a list to open. */
export interface SiteCompositeBatchCard {
  production_batch_id: string;
  batch_code: string;
  zone_site_id: string | null;
  /** `zone_site_id`, or `unassigned` when the kiln runs have no site. */
  site_key: string;
  site_name: string;
  feedstock_name: string;
  zone_name: string;
  started_on: string;
  ended_on: string;
  dry_biochar_tonnes: number;
  run_count: number;
  close_reason: SiteCompositeSampleCloseReason;
  supervisor_notice: string;
  sample: SiteCompositeSampleRecord | null;
}

export type ReadResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function isSiteCompositeSampleStep(value: string): value is "pile" | "packet" {
  return SITE_COMPOSITE_SAMPLE_STEPS.some((step) => step.key === value);
}

function isKnownSiteCompositeSampleStep(value: string): value is SiteCompositeSampleStep {
  return (
    isSiteCompositeSampleStep(value) ||
    LEGACY_SITE_COMPOSITE_STEPS.some((step) => step.key === value)
  );
}

export function siteCompositeSampleStepCopy(step: string): {
  label: string;
  detail: string;
} {
  const match = [...SITE_COMPOSITE_SAMPLE_STEPS, ...LEGACY_SITE_COMPOSITE_STEPS].find(
    (item) => item.key === step,
  );
  return match ?? { label: step, detail: "" };
}

/** A batch closes at 200 tonnes or at 6 months. The sample is taken after that. */
export function productionBatchCloseReason(dryTonnes: number): SiteCompositeSampleCloseReason {
  if (Number.isFinite(dryTonnes) && dryTonnes >= RAINBOW_LAB_BATCH_TONNES) return "200 tonnes";
  return "6 months";
}

/** What the supervisor should do once a production batch is ready for the sample. */
export function siteCompositeSupervisorNotice(
  reason: SiteCompositeSampleCloseReason,
  startedOn: string,
  tonnes: number,
): string {
  if (reason === "200 tonnes") {
    const shown = Number.isFinite(tonnes)
      ? tonnes.toLocaleString("en-IN", { maximumFractionDigits: 1 })
      : "200";
    return `This batch has reached ${shown} tonnes, using each kiln's dry bulk density. Take the site composite sample.`;
  }
  const started = startedOn.slice(0, 10);
  return `Six months have passed since this production batch started on ${started}. Take the site composite sample.`;
}

export function readSiteCompositeSamplePhotos(value: unknown): ReadResult<SiteCompositeSamplePhotoInput[]> {
  if (!Array.isArray(value)) {
    return { ok: false, error: "Add the mixed pile photo and the packet photo." };
  }

  const photos: SiteCompositeSamplePhotoInput[] = [];
  for (const item of value) {
    const read = readPhoto(item, false);
    if (read.ok === false) return { ok: false, error: read.error };
    photos.push(read.value);
  }

  const seen = new Set(photos.map((photo) => photo.step));
  if (seen.size !== photos.length) {
    return { ok: false, error: "Each photo is taken once." };
  }
  for (const step of SITE_COMPOSITE_SAMPLE_STEPS) {
    if (!seen.has(step.key)) {
      return { ok: false, error: `Add the photo for “${step.label}”.` };
    }
  }
  return { ok: true, value: photos };
}

/** Photos already stored, including the older mixing steps. */
export function listStoredSiteCompositeSamplePhotos(value: unknown): SiteCompositeSamplePhotoInput[] {
  if (!Array.isArray(value)) return [];
  const photos: SiteCompositeSamplePhotoInput[] = [];
  for (const item of value) {
    const read = readPhoto(item, true);
    if (read.ok) photos.push(read.value);
  }
  return photos;
}

function readPhoto(value: unknown, allowLegacy: boolean): ReadResult<SiteCompositeSamplePhotoInput> {
  if (!value || typeof value !== "object") {
    return { ok: false, error: "Add the mixed pile photo and the packet photo." };
  }
  const row = value as Record<string, unknown>;
  const step = typeof row.step === "string" ? row.step : "";
  const known = allowLegacy ? isKnownSiteCompositeSampleStep(step) : isSiteCompositeSampleStep(step);
  if (!known) {
    return { ok: false, error: "One photo is for an unknown step." };
  }
  const knownStep = step as SiteCompositeSampleStep;
  const path = typeof row.path === "string" ? row.path.trim() : "";
  if (!path || path.includes("..") || path.length > 400) {
    return { ok: false, error: "A photo was not stored correctly." };
  }
  const fileName = typeof row.file_name === "string" ? row.file_name.trim() : "";
  if (!fileName || fileName.length > 180) {
    return { ok: false, error: "Each photo needs a file name." };
  }
  const contentType = typeof row.content_type === "string" ? row.content_type : "";
  if (!(SITE_COMPOSITE_SAMPLE_PHOTO_TYPES as readonly string[]).includes(contentType)) {
    return { ok: false, error: "Photos must be JPEG, PNG, or WebP." };
  }
  const capturedAt = typeof row.captured_at === "string" ? row.captured_at : "";
  if (!Number.isFinite(Date.parse(capturedAt))) {
    return { ok: false, error: `The ${siteCompositeSampleStepCopy(step).label} photo has no time.` };
  }
  const latitude = readCoordinate(row.latitude, -90, 90);
  const longitude = readCoordinate(row.longitude, -180, 180);
  if (!latitude.ok || !longitude.ok) {
    return {
      ok: false,
      error: `The ${siteCompositeSampleStepCopy(step).label} photo has no GPS location.`,
    };
  }
  const address = typeof row.address === "string" && row.address.trim() ? row.address.trim() : null;
  return {
    ok: true,
    value: {
      step: knownStep,
      path,
      file_name: fileName,
      content_type: contentType,
      captured_at: new Date(capturedAt).toISOString(),
      latitude: latitude.value,
      longitude: longitude.value,
      address,
    },
  };
}

function readCoordinate(value: unknown, min: number, max: number): ReadResult<number> {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    return { ok: false, error: "Location is missing." };
  }
  return { ok: true, value: number };
}
