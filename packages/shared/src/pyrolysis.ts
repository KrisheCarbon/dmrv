import type { LocationValue } from "./index";
import type { PyrolysisBatchFlatRow } from "./pyrolysisBatchFlat";
import type { RainbowPyrolysisBatchRecord } from "./rainbowPyrolysis";
import { normalizeSampleQrCode } from "./qrCode";

export {
  SAMPLE_QR_MAX_LENGTH,
  escapeIlikeExact,
  normalizeSampleQrCode,
  sampleQrCodesMatch,
} from "./qrCode";

export const PYROLYSIS_SESSION_STATUS = [
  "active",
  "completed",
  "cancelled",
] as const;

export type PyrolysisSessionStatus = (typeof PYROLYSIS_SESSION_STATUS)[number];

export const PYROLYSIS_STEPS = [
  "select",
  "info",
  "moisture",
  "pyrolysis",
  "complete",
] as const;

export type PyrolysisStep = (typeof PYROLYSIS_STEPS)[number];

export const PYROLYSIS_STAGE_KEYS = [
  "initial",
  "middle",
  "final",
  "quenching",
] as const;

export type PyrolysisStageKey = (typeof PYROLYSIS_STAGE_KEYS)[number];

export const PYROLYSIS_KONTIKKI_SECTIONS = [
  "info",
  "moisture",
  ...PYROLYSIS_STAGE_KEYS,
  "yield",
  "sample",
] as const;

export type PyrolysisKontikkiWorkflowSection =
  (typeof PYROLYSIS_KONTIKKI_SECTIONS)[number];

export const MOISTURE_READING_COUNT = 5;

export interface FieldPhotoMetadata {
  captured_at: string;
  latitude: number;
  longitude: number;
  address?: string | null;
  device_time_iso?: string | null;
  exif?: Record<string, unknown> | null;
  /** GPS accuracy radius in metres, when a fresh fix was taken. */
  accuracy_m?: number | null;
  /**
   * Lowercase SHA-256 of the file after GPS and time were written into it.
   * The hash is of the stored bytes, so it is kept here and not inside the file.
   */
  sha256?: string | null;
  /**
   * 64-bit difference hash of the camera photo, taken before the watermark.
   * Sixteen lowercase hex characters. Kept on the photo record. Duplicate checks do not use it.
   */
  dhash?: string | null;
  /** device = phone clock. server = anchored after login. gnss = kiln GPS clock. */
  time_source?: "device" | "server" | "gnss" | null;
  /** True when the phone clock disagreed with the server or kiln GPS by more than 3 minutes. */
  clock_skew_detected?: boolean | null;
  /** Phone clock minus the trusted clock, in milliseconds, at capture. */
  device_clock_offset_ms?: number | null;
}

export interface MoistureReading {
  reading: number | null;
  photo_local_uri?: string | null;
  photo_url?: string | null;
  photo_metadata?: FieldPhotoMetadata | null;
}

export interface PyrolysisStagePhoto {
  local_uri?: string | null;
  url?: string | null;
  captured_at?: string | null;
  metadata?: FieldPhotoMetadata | null;
}

export type PyrolysisStagePhotos = Partial<
  Record<PyrolysisStageKey, PyrolysisStagePhoto>
>;

export interface PyrolysisKontikkiData {
  batch_number?: string;
  feedstock_quantity?: number | null;
  avg_feedstock_size_cm?: number | null;
  feedstock_id?: string | null;
  feedstock_name?: string | null;
  /** Farmer the biomass came from. Asked only when this kiln is mobile. */
  source_farm_id?: string | null;
  source_farm_name?: string | null;
  source_farm_field_id?: string | null;
  source_field_code?: string | null;
  /** Copied from the production batch. Woody uses 20% mean moisture, other uses 15%. */
  feedstock_class?: "woody" | "other" | null;
  location?: LocationValue | null;
  /** Photo of the kontikki, taken before anything else in this run. */
  kiln_photo_local_uri?: string | null;
  kiln_photo_url?: string | null;
  kiln_photo_metadata?: FieldPhotoMetadata | null;
  /** Biochar surface in the kiln, after the flame curtain and before quenching. */
  volume_level_photo_local_uri?: string | null;
  volume_level_photo_url?: string | null;
  volume_level_photo_metadata?: FieldPhotoMetadata | null;
  /** Percent of this kontikki filled by that surface. */
  volume_percent?: number | null;
  /** Volume of biochar produced in this kiln run, in liters. */
  biochar_volume_liters?: number | null;
  /** Mass of biochar produced in this kiln run, in kilograms. */
  biochar_mass_kg?: number | null;
  /** Mobile kiln only: biochar poured on the ground after the run. */
  ground_pour_photo_local_uri?: string | null;
  ground_pour_photo_url?: string | null;
  ground_pour_photo_metadata?: FieldPhotoMetadata | null;
  feedstock_photo_local_uri?: string | null;
  feedstock_photo_url?: string | null;
  feedstock_photo_metadata?: FieldPhotoMetadata | null;
  feedstock_size_photo_local_uri?: string | null;
  feedstock_size_photo_url?: string | null;
  feedstock_size_photo_metadata?: FieldPhotoMetadata | null;
  moisture_readings?: MoistureReading[];
  stage_photos?: PyrolysisStagePhotos;
  stage_saved_at?: Partial<Record<PyrolysisStageKey, string>>;
  yield_percent?: number | null;
  comment?: string | null;
  yield_saved_at?: string | null;
  sample_id?: string | null;
  sample_photo_local_uri?: string | null;
  sample_photo_url?: string | null;
  sample_photo_metadata?: FieldPhotoMetadata | null;
  sample_saved_at?: string | null;
  /**
   * Value read from the QR stuck on the sample packet.
   * It is the sample ID. The operator cannot type it.
   */
  sample_qr_code?: string | null;
  sample_qr_photo_local_uri?: string | null;
  sample_qr_photo_url?: string | null;
  sample_qr_photo_metadata?: FieldPhotoMetadata | null;
  /** The QR and the whole sample packet in one photo. */
  sample_packet_photo_local_uri?: string | null;
  sample_packet_photo_url?: string | null;
  sample_packet_photo_metadata?: FieldPhotoMetadata | null;
  /** The packet being placed in the drum where the batch samples are kept. */
  sample_drum_photo_local_uri?: string | null;
  sample_drum_photo_url?: string | null;
  sample_drum_photo_metadata?: FieldPhotoMetadata | null;
  /** Rainbow collect-sample: three spots from this kiln run. */
  sample_spots?: Array<{
    spot: number;
    photo_local_uri?: string | null;
    photo_url?: string | null;
    photo_metadata?: FieldPhotoMetadata | null;
  }>;
  sample_pile_photo_local_uri?: string | null;
  sample_pile_photo_url?: string | null;
  sample_pile_photo_metadata?: FieldPhotoMetadata | null;
  sample_bag_code?: string | null;
  sample_bag_photo_local_uri?: string | null;
  sample_bag_photo_url?: string | null;
  sample_bag_photo_metadata?: FieldPhotoMetadata | null;
  sample_bag_not_used?: boolean;
  sample_collected_at?: string | null;
  info_saved_at?: string | null;
  moisture_saved_at?: string | null;
  pyrolysis_saved_at?: string | null;
  /** Rainbow: the operator has photographed every biomass layer. */
  last_layer_confirmed?: boolean;
  flame_curtain_photo_local_uri?: string | null;
  flame_curtain_photo_url?: string | null;
  flame_curtain_photo_metadata?: FieldPhotoMetadata | null;
  quench_start_photo_local_uri?: string | null;
  quench_start_photo_url?: string | null;
  quench_start_photo_metadata?: FieldPhotoMetadata | null;
  quench_end_photo_local_uri?: string | null;
  quench_end_photo_url?: string | null;
  quench_end_photo_metadata?: FieldPhotoMetadata | null;
  /** Rainbow: ordered quench photos. The first and last watermark times are the quench length. */
  quench_photos?: Array<{
    id: string;
    photo_local_uri?: string | null;
    photo_url?: string | null;
    photo_metadata?: FieldPhotoMetadata | null;
  }>;
  quench_video_local_uri?: string | null;
  quench_video_url?: string | null;
  quench_video_metadata?: FieldPhotoMetadata | null;
  quench_video_duration_seconds?: number | null;
}

export interface PyrolysisKontikkiOption {
  id: string;
  kontikki_code: string;
  status: string;
  cluster_id?: string | null;
  cluster_name?: string | null;
  capacity?: number | null;
  cluster_registry?: string | null;
}

export interface StartPyrolysisSessionPayload {
  kontikki_ids: string[];
}

export const PYROLYSIS_SUBMISSION_STATUSES = ["draft", "submitted"] as const;

export type PyrolysisSubmissionStatus = (typeof PYROLYSIS_SUBMISSION_STATUSES)[number];

export interface PyrolysisBatchRecord extends PyrolysisBatchFlatRow {
  id: string;
  generated_batch_code?: string | null;
  kiln_run_code?: string | null;
  session_id: string;
  kontikki_id: string;
  kontikki_code: string;
  review_status?: string | null;
  reviewer_notes?: string | null;
  /** Whether the operator has finalized this kontikki's data for this batch.
   * Only "submitted" kontikkis are synced/reviewed; "draft" ones remain
   * local-only and keep the kontikki reserved for this session. */
  submission_status?: PyrolysisSubmissionStatus;
  /** Server time when this kiln run was first submitted. */
  uploaded_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PyrolysisSessionRecord {
  id: string;
  operator_id: string;
  status: PyrolysisSessionStatus;
  current_step: PyrolysisStep;
  batches: PyrolysisBatchRecord[];
  rainbow_batches?: RainbowPyrolysisBatchRecord[];
  uploaded_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

/** @deprecated Use PyrolysisBatchRecord — mobile offline DTO only */
export interface PyrolysisSessionKontikkiRecord {
  id: string;
  session_id: string;
  kontikki_id: string;
  kontikki_code: string;
  info_completed: boolean;
  moisture_completed: boolean;
  pyrolysis_completed: boolean;
  data: PyrolysisKontikkiData;
}

export interface PyrolysisKontikkiWorkflowFlags {
  infoCompleted: boolean;
  moistureCompleted: boolean;
  pyrolysisCompleted: boolean;
  sampleCompleted: boolean;
}

/** Sample ID from the QR, then a photo of the sample with that QR. */
export function isSamplePacketRecorded(data: {
  sample_qr_code?: string | null;
  sample_qr_photo_local_uri?: string | null;
  sample_qr_photo_url?: string | null;
  sample_packet_photo_local_uri?: string | null;
  sample_packet_photo_url?: string | null;
  sample_drum_photo_local_uri?: string | null;
  sample_drum_photo_url?: string | null;
}): boolean {
  return (
    Boolean(normalizeSampleQrCode(data.sample_qr_code)) &&
    Boolean(data.sample_packet_photo_local_uri || data.sample_packet_photo_url)
  );
}

export function emptyMoistureReadings(): MoistureReading[] {
  return Array.from({ length: MOISTURE_READING_COUNT }, () => ({
    reading: null,
    photo_local_uri: null,
    photo_url: null,
  }));
}

export function emptyPyrolysisKontikkiData(): PyrolysisKontikkiData {
  return {
    moisture_readings: emptyMoistureReadings(),
    stage_photos: {},
  };
}

export function isPyrolysisStageKey(
  value: string,
): value is PyrolysisStageKey {
  return (PYROLYSIS_STAGE_KEYS as readonly string[]).includes(value);
}

export function normalizeStagePhotos(
  photos?: PyrolysisStagePhotos | null,
): PyrolysisStagePhotos {
  if (!photos) return {};

  const normalized = { ...photos } as Record<string, PyrolysisStagePhoto | undefined>;
  if (normalized.end && !normalized.final) {
    normalized.final = normalized.end;
  }
  delete normalized.end;

  return normalized as PyrolysisStagePhotos;
}

export function normalizeStageSavedAt(
  savedAt?: Partial<Record<PyrolysisStageKey, string>> | null,
): Partial<Record<PyrolysisStageKey, string>> {
  if (!savedAt) return {};

  const normalized = { ...savedAt } as Record<string, string | undefined>;
  if (normalized.end && !normalized.final) {
    normalized.final = normalized.end;
  }
  delete normalized.end;

  return normalized as Partial<Record<PyrolysisStageKey, string>>;
}

export function pyrolysisStageLabel(stage: PyrolysisStageKey): string {
  switch (stage) {
    case "initial":
      return "Initial stage of pyrolysis";
    case "middle":
      return "Middle stage of pyrolysis";
    case "final":
      return "Final stage of pyrolysis";
    case "quenching":
      return "Quenching";
    default:
      return stage;
  }
}

export function pyrolysisWorkflowSectionLabel(
  section: PyrolysisKontikkiWorkflowSection,
): string {
  if (isPyrolysisStageKey(section)) return pyrolysisStageLabel(section);
  if (section === "info") return "Batch info";
  if (section === "moisture") return "Moisture readings";
  if (section === "yield") return "Comment";
  if (section === "sample") return "Sample";
  return section;
}

export function pyrolysisWorkflowSectionSubtitle(
  section: PyrolysisKontikkiWorkflowSection,
): string {
  if (section === "info") {
    return "Kontikki photo first, then batch number, feedstock, and location";
  }
  if (section === "moisture") {
    return "5 moisture photos with readings";
  }
  if (section === "yield") {
    return "Optional note at the end of this kiln run.";
  }
  if (section === "sample") {
    return "QR ID, then a photo of the sample with the QR";
  }
  return "Camera photo with GPS and time watermark";
}

export const PYROLYSIS_KONTIKKI_SECTION_COUNT =
  PYROLYSIS_KONTIKKI_SECTIONS.length;

export function isKontikkiWorkflowSectionCompleted(
  flags: PyrolysisKontikkiWorkflowFlags,
  data: PyrolysisKontikkiData | undefined,
  section: PyrolysisKontikkiWorkflowSection,
): boolean {
  const savedAt = normalizeStageSavedAt(data?.stage_saved_at);
  if (section === "info") {
    return (
      flags.infoCompleted ||
      Boolean(
        data?.batch_number?.trim() &&
          (data.feedstock_id || data.feedstock_name?.trim()) &&
          (data.feedstock_photo_local_uri || data.feedstock_photo_url) &&
          (data.kiln_photo_local_uri || data.kiln_photo_url) &&
          (!data.source_farm_id || data.source_farm_field_id),
      )
    );
  }
  if (section === "moisture") {
    if (flags.moistureCompleted) return true;
    const readings = data?.moisture_readings ?? [];
    return (
      readings.length >= MOISTURE_READING_COUNT &&
      readings.every(
        (item) =>
          item.reading != null &&
          !Number.isNaN(item.reading) &&
          Boolean(item.photo_local_uri || item.photo_url),
      )
    );
  }
  if (section === "yield") {
    if (data?.source_farm_id) {
      return Boolean(
        data.ground_pour_photo_local_uri || data.ground_pour_photo_url,
      );
    }
    return flags.pyrolysisCompleted || Boolean(savedAt.quenching);
  }
  if (section === "sample") {
    return flags.sampleCompleted || isSamplePacketRecorded(data ?? {});
  }

  return Boolean(savedAt[section]);
}

export function isKontikkiWorkflowSectionUnlocked(
  flags: PyrolysisKontikkiWorkflowFlags,
  data: PyrolysisKontikkiData | undefined,
  section: PyrolysisKontikkiWorkflowSection,
): boolean {
  if (section === "info") return true;
  if (section === "moisture") return flags.infoCompleted;
  if (section === "initial") return flags.moistureCompleted;

  const savedAt = normalizeStageSavedAt(data?.stage_saved_at);

  if (section === "yield") {
    return Boolean(savedAt.quenching);
  }

  if (section === "sample") {
    if (
      data?.source_farm_id &&
      !(data.ground_pour_photo_local_uri || data.ground_pour_photo_url)
    ) {
      return false;
    }
    return flags.pyrolysisCompleted || Boolean(savedAt.quenching);
  }

  if (isPyrolysisStageKey(section)) {
    const stageIndex = PYROLYSIS_STAGE_KEYS.indexOf(section);
    if (stageIndex <= 0) return flags.moistureCompleted;

    const previousStage = PYROLYSIS_STAGE_KEYS[stageIndex - 1];
    return Boolean(savedAt[previousStage]);
  }

  return false;
}

function hasText(value?: string | null): boolean {
  return Boolean(value?.trim());
}

function hasPhoto(local?: string | null, remote?: string | null): boolean {
  return Boolean(local || remote);
}

function moistureSlotFilled(item: MoistureReading | undefined): boolean {
  return Boolean(
    item &&
      item.reading != null &&
      !Number.isNaN(item.reading) &&
      hasPhoto(item.photo_local_uri, item.photo_url),
  );
}

function fillPercent(filled: number, total: number, complete: boolean): number {
  if (complete) return 100;
  if (total <= 0) return 0;
  return Math.min(99, Math.round((filled / total) * 100));
}

export function kontikkiWorkflowProgress(
  flags: PyrolysisKontikkiWorkflowFlags,
  data: PyrolysisKontikkiData | undefined,
): number {
  const payload = data ?? {};
  const requireSourceFarm = Boolean(payload.source_farm_id);
  let filled = 0;
  let total = 0;
  const add = (done: boolean) => {
    total += 1;
    if (done) filled += 1;
  };

  add(hasPhoto(payload.kiln_photo_local_uri, payload.kiln_photo_url));
  add(hasText(payload.batch_number));
  add(Boolean(payload.feedstock_id || hasText(payload.feedstock_name)));
  add(hasPhoto(payload.feedstock_photo_local_uri, payload.feedstock_photo_url));
  if (requireSourceFarm) {
    add(Boolean(payload.source_farm_id));
    add(Boolean(payload.source_farm_field_id));
  }

  const readings = payload.moisture_readings ?? [];
  for (let index = 0; index < MOISTURE_READING_COUNT; index += 1) {
    add(moistureSlotFilled(readings[index]));
  }

  const stagePhotos = payload.stage_photos ?? {};
  for (const stage of PYROLYSIS_STAGE_KEYS) {
    add(hasPhoto(stagePhotos[stage]?.local_uri, stagePhotos[stage]?.url));
  }

  if (requireSourceFarm) {
    add(hasPhoto(payload.ground_pour_photo_local_uri, payload.ground_pour_photo_url));
  }

  add(Boolean(normalizeSampleQrCode(payload.sample_qr_code)));
  add(hasPhoto(payload.sample_packet_photo_local_uri, payload.sample_packet_photo_url));

  const complete = PYROLYSIS_KONTIKKI_SECTIONS.every((section) =>
    isKontikkiWorkflowSectionCompleted(flags, payload, section),
  );
  return fillPercent(filled, total, complete);
}

export function pyrolysisStepLabel(step: PyrolysisStep): string {
  switch (step) {
    case "select":
      return "Select kontikkis";
    case "info":
      return "Batch info";
    case "moisture":
      return "Moisture readings";
    case "pyrolysis":
      return "Pyrolysis stages";
    case "complete":
      return "Complete";
    default:
      return step;
  }
}
