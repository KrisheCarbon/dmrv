import type {
  SiteCompositeSampleCloseReason,
  SiteCompositeSamplePhotoRecord,
} from "./siteCompositeSample";
import { SITE_COMPOSITE_SAMPLE_PHOTO_TYPES } from "./siteCompositeSample";
import {
  SAMPLE_QR_MAX_LENGTH,
  normalizeSampleQrCode,
  sampleQrCodesMatch,
} from "./qrCode";

/** Private file bucket for the production batch sample, its dispatch proof, and the lab report. */
export const PRODUCTION_BATCH_SAMPLE_BUCKET = "production-batch-samples";

export const PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES = SITE_COMPOSITE_SAMPLE_PHOTO_TYPES;

export const PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES = [
  ...SITE_COMPOSITE_SAMPLE_PHOTO_TYPES,
  "application/pdf",
] as const;

/**
 * Rainbow: the leftover of the Production Batch Composite Pile is the retention
 * sample. It stays in its own storage for two years.
 */
export const PRODUCTION_BATCH_RETENTION_YEARS = 2;

/**
 * The lab bag. The phone scans every site QR, photographs the mixed pile
 * and the packet, then scans the final QR.
 */
export const FINAL_SAMPLE_STEPS = [
  {
    key: "mixed",
    label: "Mixed pile",
    detail: "Photograph the pile made from the site samples.",
  },
  {
    key: "packet",
    label: "Photo of the packet with QR",
    detail: "Photograph the packet with the QR on it.",
  },
] as const;

/**
 * Used when a cluster batch has more than one site.
 * One site skips this mix: that site's bag is already the lab sample.
 */
export const PRODUCTION_BATCH_MIX_STEPS = [
  {
    key: "combine",
    label: "Combine the site samples",
    detail: "Empty every Site Composite Sample from this batch into one pile.",
  },
  {
    key: "shovel_first",
    label: "Mix the pile",
    detail: "Shovel the pile from one heap to another, three times.",
  },
  {
    key: "spots_fifteen",
    label: "Fifteen spots, put back together",
    detail: "Take a small amount from 15 different spots and put those amounts into one pile.",
  },
  {
    key: "shovel_second",
    label: "Mix that pile",
    detail: "Shovel this smaller pile from one heap to another, three times.",
  },
  {
    key: "sample",
    label: "Production batch sample",
    detail:
      "Take a small amount from 10 spots in that pile and combine them. This bag goes to the lab.",
  },
] as const;

/** The packet is labelled, then put into protected storage. Both one-site and multi-site batches do this. */
export const PRODUCTION_BATCH_CUSTODY_STEPS = [
  {
    key: "qr",
    label: "QR on the packet",
    detail: "Photograph the QR stuck on the sample packet. The scan is the sample ID.",
  },
  {
    key: "stored",
    label: "Stored",
    detail: "Photograph the packet in protected storage, separate from other batches.",
  },
] as const;

export type FinalSampleStep = (typeof FINAL_SAMPLE_STEPS)[number]["key"];
export type ProductionBatchMixStep = (typeof PRODUCTION_BATCH_MIX_STEPS)[number]["key"];
export type ProductionBatchCustodyStep = (typeof PRODUCTION_BATCH_CUSTODY_STEPS)[number]["key"];
export type ProductionBatchSampleStep =
  | FinalSampleStep
  | ProductionBatchMixStep
  | ProductionBatchCustodyStep;

export type ProductionBatchSampleStatus =
  | "waiting_for_sites"
  | "ready"
  | "collected"
  | "received"
  | "reported";

export interface ProductionBatchSamplePhotoInput {
  step: ProductionBatchSampleStep;
  path: string;
  file_name: string;
  content_type: string;
  captured_at: string;
  latitude: number;
  longitude: number;
  address?: string | null;
}

export interface ProductionBatchSamplePhotoRecord {
  step: ProductionBatchSampleStep;
  label: string;
  detail: string;
  signed_url: string | null;
  captured_at: string;
  latitude: number;
  longitude: number;
}

export interface ProductionBatchDispatchRecord {
  dispatched_at: string;
  file_name: string;
  signed_url: string | null;
}

export interface ProductionBatchReportRecord {
  analyzed_on: string;
  organic_carbon_percent: number;
  hcorg: number;
  lab_name: string;
  pollutants_tested: boolean;
  file_name: string;
  signed_url: string | null;
}

export interface ProductionBatchSampleRecord {
  id: string;
  collector_name: string;
  collected_at: string;
  latitude: number;
  longitude: number;
  sample_qr_code: string;
  retention_kg: number | null;
  retention_until: string;
  photos: ProductionBatchSamplePhotoRecord[];
  dispatch: ProductionBatchDispatchRecord | null;
  report: ProductionBatchReportRecord | null;
}

export interface ProductionBatchSiteProgress {
  cluster_site_id: string | null;
  site_key: string;
  site_name: string;
  run_count: number;
  sample_id: string | null;
  collector_name: string | null;
  collected_at: string | null;
  remainder_kg: number | null;
  sample_qr_code: string | null;
  photos: SiteCompositeSamplePhotoRecord[];
}

/** One closed production batch. The count is sites in the cluster, not kiln runs. */
export interface ProductionBatchSampleSummary {
  production_batch_id: string;
  batch_code: string;
  cluster_name: string;
  feedstock_name: string;
  started_on: string;
  ended_on: string;
  dry_biochar_tonnes: number;
  close_reason: SiteCompositeSampleCloseReason;
  site_count: number;
  sites_collected: number;
  status: ProductionBatchSampleStatus;
  single_site: boolean;
  sample_id: string | null;
  sample_qr_code: string | null;
}

export interface ProductionBatchSampleDetail extends ProductionBatchSampleSummary {
  sites: ProductionBatchSiteProgress[];
  sample: ProductionBatchSampleRecord | null;
}

export type ReadResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function productionBatchSampleSteps(_singleSite: boolean): ReadonlyArray<{
  key: ProductionBatchSampleStep;
  label: string;
  detail: string;
}> {
  return FINAL_SAMPLE_STEPS;
}

export function isProductionBatchSampleStep(
  value: string,
  _singleSite = false,
): value is ProductionBatchSampleStep {
  return [...FINAL_SAMPLE_STEPS, ...PRODUCTION_BATCH_MIX_STEPS, ...PRODUCTION_BATCH_CUSTODY_STEPS].some(
    (step) => step.key === value,
  );
}

export function productionBatchSampleStepCopy(
  step: ProductionBatchSampleStep,
): { label: string; detail: string } {
  const match = [...FINAL_SAMPLE_STEPS, ...PRODUCTION_BATCH_MIX_STEPS, ...PRODUCTION_BATCH_CUSTODY_STEPS].find(
    (item) => item.key === step,
  );
  return match ?? PRODUCTION_BATCH_CUSTODY_STEPS[0];
}

export function productionBatchSampleStatus(input: {
  sitesCollected: number;
  siteCount: number;
  /** Sites whose sample QR is stored. The final sample waits for every one. */
  sitesWithQr?: number;
  collected: boolean;
  received: boolean;
  reported: boolean;
}): ProductionBatchSampleStatus {
  const readyCount = input.sitesWithQr ?? input.sitesCollected;
  if (input.reported) return "reported";
  if (input.received) return "received";
  if (input.collected) return "collected";
  if (input.siteCount > 0 && readyCount >= input.siteCount) return "ready";
  return "waiting_for_sites";
}

export function productionBatchSampleStatusLabel(status: ProductionBatchSampleStatus): string {
  switch (status) {
    case "waiting_for_sites":
      return "Waiting for site samples";
    case "ready":
      return "Ready to collect";
    case "collected":
      return "Submitted";
    case "received":
      return "Received";
    case "reported":
      return "Report uploaded";
  }
}

/** The day the retention pile may leave storage. Two years after the sample was taken, in India. */
export function productionBatchRetentionUntil(collectedAt: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(collectedAt));
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  return `${year + PRODUCTION_BATCH_RETENTION_YEARS}-${month}-${day}`;
}

/** Every scanned code must be one stored site QR, and every site QR must be scanned once. */
export function matchSiteSampleQrs(scanned: unknown, expected: string[]): ReadResult<string[]> {
  if (!Array.isArray(scanned)) {
    return { ok: false, error: "Scan every site sample QR." };
  }
  const scans = scanned
    .map((item) => (typeof item === "string" ? normalizeSampleQrCode(item) : null))
    .filter((item): item is string => Boolean(item));
  const need = expected
    .map((code) => normalizeSampleQrCode(code))
    .filter((item): item is string => Boolean(item));
  if (need.length !== expected.length) {
    return { ok: false, error: "A site sample has no QR. Collect that site sample again." };
  }
  if (scans.length !== need.length) {
    return { ok: false, error: "Scan every site sample QR." };
  }
  const remaining = [...need];
  for (const scan of scans) {
    if (scan.length > SAMPLE_QR_MAX_LENGTH) {
      return { ok: false, error: "Scan the QR on the site sample packet." };
    }
    const index = remaining.findIndex((code) => sampleQrCodesMatch(code, scan));
    if (index < 0) {
      return { ok: false, error: `QR ${scan} is not a site sample from this batch.` };
    }
    remaining.splice(index, 1);
  }
  return { ok: true, value: scans };
}

export function readSampleQrCode(value: unknown): ReadResult<string> {
  const code = typeof value === "string" ? normalizeSampleQrCode(value) : null;
  if (!code) {
    return { ok: false, error: "Scan the QR on the sample packet." };
  }
  return { ok: true, value: code };
}

export function readProductionBatchSamplePhotos(
  value: unknown,
  singleSite: boolean,
): ReadResult<ProductionBatchSamplePhotoInput[]> {
  if (!Array.isArray(value)) {
    return { ok: false, error: "Add a photo for each step." };
  }
  const photos: ProductionBatchSamplePhotoInput[] = [];
  for (const item of value) {
    const read = readPhoto(item, singleSite);
    if (read.ok === false) return { ok: false, error: read.error };
    photos.push(read.value);
  }
  const seen = new Set(photos.map((photo) => photo.step));
  if (seen.size !== photos.length) {
    return { ok: false, error: "Each step needs one photo." };
  }
  for (const step of productionBatchSampleSteps(singleSite)) {
    if (!seen.has(step.key)) {
      return { ok: false, error: `Add the photo for “${step.label}”.` };
    }
  }
  return { ok: true, value: photos };
}

/** Photos already stored. Missing steps stay missing; they are not an error. */
export function listProductionBatchSamplePhotos(value: unknown): ProductionBatchSamplePhotoInput[] {
  if (!Array.isArray(value)) return [];
  const photos: ProductionBatchSamplePhotoInput[] = [];
  for (const item of value) {
    const read = readPhoto(item, false);
    if (read.ok) photos.push(read.value);
  }
  return photos;
}

export interface StoredDocumentInput {
  path: string;
  file_name: string;
  content_type: string;
  captured_at?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export function readStoredDocument(
  value: unknown,
  allowed: readonly string[],
): ReadResult<StoredDocumentInput> {
  if (!value || typeof value !== "object") {
    return { ok: false, error: "Attach the file." };
  }
  const row = value as Record<string, unknown>;
  const path = typeof row.path === "string" ? row.path.trim() : "";
  if (!path || path.includes("..") || path.length > 400) {
    return { ok: false, error: "The file was not stored correctly." };
  }
  const fileName = typeof row.file_name === "string" ? row.file_name.trim() : "";
  if (!fileName || fileName.length > 180) {
    return { ok: false, error: "The file needs a name." };
  }
  const contentType = typeof row.content_type === "string" ? row.content_type : "";
  if (!allowed.includes(contentType)) {
    return { ok: false, error: "Use a JPEG, PNG, WebP, or PDF." };
  }
  const capturedAt = typeof row.captured_at === "string" ? row.captured_at : null;
  if (capturedAt && !Number.isFinite(Date.parse(capturedAt))) {
    return { ok: false, error: "The file has no time." };
  }
  const latitude = readOptionalCoordinate(row.latitude, -90, 90);
  const longitude = readOptionalCoordinate(row.longitude, -180, 180);
  if (!latitude.ok || !longitude.ok) {
    return { ok: false, error: "The file location is not valid." };
  }
  return {
    ok: true,
    value: {
      path,
      file_name: fileName,
      content_type: contentType,
      captured_at: capturedAt ? new Date(capturedAt).toISOString() : null,
      latitude: latitude.value,
      longitude: longitude.value,
    },
  };
}

export function readLabReport(value: unknown): ReadResult<{
  document: StoredDocumentInput;
  analyzed_on: string;
  organic_carbon_percent: number;
  hcorg: number;
  lab_name: string;
  pollutants_tested: boolean;
}> {
  if (!value || typeof value !== "object") {
    return { ok: false, error: "The lab report is incomplete." };
  }
  const row = value as Record<string, unknown>;
  const document = readStoredDocument(row, PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES);
  if (!document.ok) return { ok: false, error: document.error };
  const analyzedOn = typeof row.analyzed_on === "string" ? row.analyzed_on.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(analyzedOn) || !Number.isFinite(Date.parse(analyzedOn))) {
    return { ok: false, error: "Enter the date the lab analysed the sample." };
  }
  const carbon = typeof row.organic_carbon_percent === "number"
    ? row.organic_carbon_percent
    : Number(row.organic_carbon_percent);
  if (!Number.isFinite(carbon) || carbon <= 0 || carbon > 100) {
    return { ok: false, error: "Enter organic carbon as a percent between 0 and 100." };
  }
  const hcorg = typeof row.hcorg === "number" ? row.hcorg : Number(row.hcorg);
  if (!Number.isFinite(hcorg) || hcorg <= 0 || hcorg >= 0.7) {
    return { ok: false, error: "Enter H/Corg. It must be above 0 and below 0.7." };
  }
  const labName = typeof row.lab_name === "string" ? row.lab_name.trim() : "";
  if (!labName || labName.length > 160) {
    return { ok: false, error: "Enter the laboratory name." };
  }
  return {
    ok: true,
    value: {
      document: document.value,
      analyzed_on: analyzedOn,
      organic_carbon_percent: carbon,
      hcorg,
      lab_name: labName,
      pollutants_tested: row.pollutants_tested === true,
    },
  };
}

function readPhoto(
  value: unknown,
  singleSite: boolean,
): ReadResult<ProductionBatchSamplePhotoInput> {
  if (!value || typeof value !== "object") {
    return { ok: false, error: "Add a photo for each step." };
  }
  const row = value as Record<string, unknown>;
  const step = typeof row.step === "string" ? row.step : "";
  if (!isProductionBatchSampleStep(step, singleSite)) {
    return { ok: false, error: "One photo is for an unknown step." };
  }
  const path = typeof row.path === "string" ? row.path.trim() : "";
  if (!path || path.includes("..") || path.length > 400) {
    return { ok: false, error: "A photo was not stored correctly." };
  }
  const fileName = typeof row.file_name === "string" ? row.file_name.trim() : "";
  if (!fileName || fileName.length > 180) {
    return { ok: false, error: "Each photo needs a file name." };
  }
  const contentType = typeof row.content_type === "string" ? row.content_type : "";
  if (!(PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES as readonly string[]).includes(contentType)) {
    return { ok: false, error: "Photos must be JPEG, PNG, or WebP." };
  }
  const capturedAt = typeof row.captured_at === "string" ? row.captured_at : "";
  if (!Number.isFinite(Date.parse(capturedAt))) {
    return { ok: false, error: `The ${productionBatchSampleStepCopy(step).label} photo has no time.` };
  }
  const latitude = readCoordinate(row.latitude, -90, 90);
  const longitude = readCoordinate(row.longitude, -180, 180);
  if (!latitude.ok || !longitude.ok) {
    return {
      ok: false,
      error: `The ${productionBatchSampleStepCopy(step).label} photo has no GPS location.`,
    };
  }
  const address = typeof row.address === "string" && row.address.trim() ? row.address.trim() : null;
  return {
    ok: true,
    value: {
      step,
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

function readOptionalCoordinate(
  value: unknown,
  min: number,
  max: number,
): ReadResult<number | null> {
  if (value == null || value === "") return { ok: true, value: null };
  return readCoordinate(value, min, max);
}
