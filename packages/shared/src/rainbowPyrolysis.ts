import type { FieldPhotoMetadata, MoistureReading, PyrolysisKontikkiData } from "./pyrolysis";
import { isSamplePacketRecorded, normalizeSampleQrCode } from "./pyrolysis";
import {
  pyrolysisProtocolForRegistry,
  type PyrolysisProtocol,
} from "./clusterRegistry";

/**
 * Rainbow moisture floor: at least 10 readings, and 1 per 100 kg of biomass.
 * A full 1,000-1,099 L kiln is about 780 kg, so the floor stays 10 until the pile is over 1,000 kg.
 */
export const RAINBOW_MOISTURE_READING_COUNT = 10;
/** Corn cobs use the same moisture floor as cotton. */
export const RAINBOW_CORN_MOISTURE_READING_COUNT = 10;
export const RAINBOW_KG_PER_MOISTURE_READING = 100;
export const RAINBOW_MOISTURE_READING_MAX = 25;
export const RAINBOW_WOODY_MOISTURE_MEAN_MAX = 20;
export const RAINBOW_OTHER_MOISTURE_MEAN_MAX = 15;

/** A kiln run needs at least five photographed biomass layers. Extra layers can be added. */
export const RAINBOW_MIN_LAYER_COUNT = 5;

/**
 * Rainbow biomass amount: weigh each run, or divide dry biochar by a
 * feedstock-specific yield ratio. If no secondary ratio exists, measure the
 * ratio across at least three representative kiln runs.
 */
export const RAINBOW_YIELD_RUNS_REQUIRED = 3;

export type RainbowYieldRun = {
  biomassKg?: number | null;
  biocharKg?: number | null;
};

export type RainbowYieldBacktrack = {
  yieldRatio: number | null;
  yieldRunCount: number;
  yieldReady: boolean;
  backtrackedBiomassKg: number | null;
};

function positiveKg(value?: number | null): number | null {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/** Yield ratio for one kiln run: dry biochar kg ÷ fresh biomass kg. */
export function rainbowRunYieldRatio(
  biomassKg?: number | null,
  biocharKg?: number | null,
): number | null {
  const biomass = positiveKg(biomassKg);
  const biochar = positiveKg(biocharKg);
  if (biomass == null || biochar == null) return null;
  return biochar / biomass;
}

/**
 * Average the yield ratio across kiln runs that recorded both weights.
 * Backtracked biomass = total dry biochar ÷ that ratio, once three runs exist.
 */
export function rainbowYieldBacktrack(
  runs: RainbowYieldRun[],
  totalBiocharKg?: number | null,
  feedstockYieldRatio?: number | null,
): RainbowYieldBacktrack {
  const ratios = runs
    .map((run) => rainbowRunYieldRatio(run.biomassKg, run.biocharKg))
    .filter((ratio): ratio is number => ratio != null);
  const yieldRunCount = ratios.length;
  const measuredRatio =
    yieldRunCount > 0 ? ratios.reduce((sum, ratio) => sum + ratio, 0) / yieldRunCount : null;
  const savedRatio = positiveKg(feedstockYieldRatio);
  const yieldRatio = savedRatio ?? measuredRatio;
  const yieldReady =
    (savedRatio != null && savedRatio <= 1) ||
    (yieldRunCount >= RAINBOW_YIELD_RUNS_REQUIRED && measuredRatio != null && measuredRatio > 0);
  const biochar = positiveKg(totalBiocharKg);
  return {
    yieldRatio,
    yieldRunCount,
    yieldReady,
    backtrackedBiomassKg:
      yieldReady && biochar != null && yieldRatio != null ? biochar / yieldRatio : null,
  };
}

export const RAINBOW_FEEDSTOCK_CLASSES = ["woody", "other"] as const;
export type RainbowFeedstockClass = (typeof RAINBOW_FEEDSTOCK_CLASSES)[number];

/** Use the saved class, or read woody vs other from the feedstock name. */
export function resolveRainbowFeedstockClass(
  feedstockClass?: string | null,
  feedstockName?: string | null,
): RainbowFeedstockClass | null {
  if (feedstockClass === "woody" || feedstockClass === "other") return feedstockClass;
  const name = (feedstockName ?? "").trim().toLowerCase();
  if (!name) return null;
  if (
    name.includes("wood") ||
    name.includes("woody") ||
    name.includes("acacia") ||
    name.includes("prosopis") ||
    name.includes("juliflora") ||
    name.includes("timber") ||
    name.includes("bamboo")
  ) {
    return "woody";
  }
  return "other";
}

export type RainbowProcessProof = {
  lastLayerConfirmed: boolean;
  flameCurtainPhoto?: string | null;
  /** Biochar surface in the kiln, after the flame curtain and before water. */
  volumeLevelPhoto?: string | null;
  /** Percent of the kontikki that surface fills. Entered in the admin portal, not on the kiln run. */
  volumePercent?: number | null;
  /** Volume of biochar produced in this kiln run, in liters. */
  biocharVolumeLiters?: number | null;
  /** Mass of biochar produced in this kiln run, in kilograms. */
  biocharMassKg?: number | null;
  quenchStartPhoto?: string | null;
  quenchEndPhoto?: string | null;
  quenchVideo?: string | null;
  quenchPhotoCount?: number;
};

/** Level is the photo of the biochar surface. Liters and kilograms are not entered on the kiln run. */
export function isRainbowVolumeRecorded(proof?: RainbowProcessProof | null): boolean {
  return Boolean(proof?.volumeLevelPhoto);
}

export interface RainbowQuenchPhoto {
  id: string;
  photo_local_uri?: string | null;
  photo_url?: string | null;
  photo_metadata?: FieldPhotoMetadata | null;
}

/** Clock printed on the watermark. Quench length is the gap between the first and last of these. */
export function quenchDurationSeconds(
  photos: Array<{ photo_metadata?: { captured_at?: string | null } | null }>,
): number | null {
  const times = photos
    .map((photo) => Date.parse(photo.photo_metadata?.captured_at ?? ""))
    .filter((value) => Number.isFinite(value))
    .sort((left, right) => left - right);
  if (times.length < 2) return null;
  return Math.max(0, Math.round((times[times.length - 1] - times[0]) / 1000));
}

export function formatQuenchDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (minutes <= 0) return `${rest} sec`;
  return `${minutes} min ${rest} sec`;
}

function quenchPhotoKey(
  local?: string | null,
  remote?: string | null,
): string | null {
  return local || remote || null;
}

export function isRainbowQuenchComplete(proof?: RainbowProcessProof | null): boolean {
  if (!proof) return false;
  if (proof.quenchVideo) return true;
  if ((proof.quenchPhotoCount ?? 0) >= 2) return true;
  return Boolean(
    proof.quenchStartPhoto &&
      proof.quenchEndPhoto &&
      proof.quenchStartPhoto !== proof.quenchEndPhoto,
  );
}

/** Start and end photos count even when they were saved outside the quench photo list. */
export function rainbowQuenchProofFromData(data: {
  last_layer_confirmed?: boolean | null;
  quench_photos?: Array<{ photo_local_uri?: string | null; photo_url?: string | null }> | null;
  quench_start_photo_local_uri?: string | null;
  quench_start_photo_url?: string | null;
  quench_end_photo_local_uri?: string | null;
  quench_end_photo_url?: string | null;
  quench_video_local_uri?: string | null;
  quench_video_url?: string | null;
}): Pick<
  RainbowProcessProof,
  "lastLayerConfirmed" | "quenchStartPhoto" | "quenchEndPhoto" | "quenchVideo" | "quenchPhotoCount"
> {
  const photos = (data.quench_photos ?? []).filter(
    (photo) => photo.photo_local_uri || photo.photo_url,
  );
  const photoKeys = photos
    .map((photo) => quenchPhotoKey(photo.photo_local_uri, photo.photo_url))
    .filter((key): key is string => Boolean(key));
  const end =
    quenchPhotoKey(data.quench_end_photo_local_uri, data.quench_end_photo_url) ||
    (photoKeys.length >= 2 ? photoKeys[photoKeys.length - 1] : null);
  const startFromSlot = quenchPhotoKey(
    data.quench_start_photo_local_uri,
    data.quench_start_photo_url,
  );
  const startFromList = photoKeys.find((key) => key !== end) ?? null;
  const start = startFromSlot || startFromList;
  const distinct = new Set(
    [...photoKeys, start, end].filter((key): key is string => Boolean(key)),
  );
  return {
    lastLayerConfirmed: Boolean(data.last_layer_confirmed),
    quenchStartPhoto: start,
    quenchEndPhoto: end,
    quenchVideo: data.quench_video_local_uri || data.quench_video_url,
    quenchPhotoCount: distinct.size,
  };
}

export function rainbowRequiredMoistureCount(
  feedstockName?: string | null,
  feedstockKg?: number | null,
): number {
  const name = (feedstockName ?? "").toLowerCase();
  const floor =
    name.includes("corn") || name.includes("maize")
      ? RAINBOW_CORN_MOISTURE_READING_COUNT
      : RAINBOW_MOISTURE_READING_COUNT;
  const kg = Number(feedstockKg);
  if (!Number.isFinite(kg) || kg <= 0) return floor;
  return Math.max(floor, Math.ceil(kg / RAINBOW_KG_PER_MOISTURE_READING));
}

export function rainbowMoistureMeanLimit(
  feedstockClass: RainbowFeedstockClass | null | undefined,
): number | null {
  if (feedstockClass === "woody") return RAINBOW_WOODY_MOISTURE_MEAN_MAX;
  if (feedstockClass === "other") return RAINBOW_OTHER_MOISTURE_MEAN_MAX;
  return null;
}

export const RAINBOW_KONTIKKI_SECTIONS = [
  "info",
  "moisture",
  "layers",
  "volume",
  "quench",
  "yield",
  "sample",
] as const;

export type RainbowKontikkiWorkflowSection =
  (typeof RAINBOW_KONTIKKI_SECTIONS)[number];

export interface RainbowBiomassLoad {
  id: string;
  sequence: number;
  photo_local_uri?: string | null;
  photo_url?: string | null;
  photo_metadata?: FieldPhotoMetadata | null;
  captured_at?: string | null;
  note?: string | null;
}

export interface RainbowSampleSpot {
  spot: number;
  photo_url?: string | null;
  photo_local_uri?: string | null;
  photo_metadata?: FieldPhotoMetadata | null;
}

/** Kiln-run sample: scan the sample QR, then photograph the sample with that QR. */
export function isRainbowSampleCollectionComplete(input: {
  spots?: RainbowSampleSpot[] | null;
  pilePhotoUrl?: string | null;
  pilePhotoLocalUri?: string | null;
  sample_qr_code?: string | null;
  sample_qr_photo_local_uri?: string | null;
  sample_qr_photo_url?: string | null;
  sample_packet_photo_local_uri?: string | null;
  sample_packet_photo_url?: string | null;
  sample_drum_photo_local_uri?: string | null;
  sample_drum_photo_url?: string | null;
  bagNotUsed?: boolean | null;
  bagCode?: string | null;
  bagPhotoUrl?: string | null;
  bagPhotoLocalUri?: string | null;
}): boolean {
  return isSamplePacketRecorded(input);
}

export interface RainbowPyrolysisBatchRecord {
  id: string;
  session_id: string;
  kontikki_id: string;
  kontikki_code: string;
  cluster_id?: string | null;
  cluster_name?: string | null;
  protocol: "rainbow";
  batch_number?: string | null;
  generated_batch_code?: string | null;
  kiln_run_code?: string | null;
  feedstock_quantity?: number | null;
  avg_feedstock_size_cm?: number | null;
  feedstock_id?: string | null;
  feedstock_name?: string | null;
  source_farm_id?: string | null;
  source_farm_name?: string | null;
  source_farm_field_id?: string | null;
  source_field_code?: string | null;
  feedstock_class?: RainbowFeedstockClass | null;
  location_lat?: number | null;
  location_lng?: number | null;
  location_address?: string | null;
  kiln_photo_url?: string | null;
  ground_pour_photo_url?: string | null;
  ground_pour_photo_metadata?: FieldPhotoMetadata | null;
  volume_level_photo_url?: string | null;
  volume_level_photo_metadata?: FieldPhotoMetadata | null;
  volume_percent?: number | null;
  biochar_volume_liters?: number | null;
  biochar_mass_kg?: number | null;
  kiln_photo_metadata?: FieldPhotoMetadata | null;
  feedstock_photo_url?: string | null;
  feedstock_size_photo_url?: string | null;
  feedstock_photo_metadata?: FieldPhotoMetadata | null;
  feedstock_size_photo_metadata?: FieldPhotoMetadata | null;
  moisture: MoistureReading[];
  biomass_loads: RainbowBiomassLoad[];
  info_completed: boolean;
  moisture_completed: boolean;
  production_completed: boolean;
  yield_completed: boolean;
  sample_completed: boolean;
  info_saved_at?: string | null;
  moisture_saved_at?: string | null;
  production_saved_at?: string | null;
  yield_saved_at?: string | null;
  yield_percent?: number | null;
  comment?: string | null;
  sample_id?: string | null;
  sample_photo_url?: string | null;
  sample_photo_metadata?: FieldPhotoMetadata | null;
  sample_saved_at?: string | null;
  sample_qr_code?: string | null;
  sample_qr_photo_url?: string | null;
  sample_qr_photo_metadata?: FieldPhotoMetadata | null;
  sample_packet_photo_url?: string | null;
  sample_packet_photo_metadata?: FieldPhotoMetadata | null;
  sample_drum_photo_url?: string | null;
  sample_drum_photo_metadata?: FieldPhotoMetadata | null;
  sample_spots?: RainbowSampleSpot[];
  sample_pile_photo_url?: string | null;
  sample_pile_photo_metadata?: FieldPhotoMetadata | null;
  sample_bag_code?: string | null;
  sample_bag_photo_url?: string | null;
  sample_bag_photo_metadata?: FieldPhotoMetadata | null;
  sample_bag_not_used?: boolean;
  sample_collected_at?: string | null;
  last_layer_confirmed?: boolean;
  flame_curtain_photo_url?: string | null;
  flame_curtain_photo_metadata?: FieldPhotoMetadata | null;
  quench_start_photo_url?: string | null;
  quench_start_photo_metadata?: FieldPhotoMetadata | null;
  quench_end_photo_url?: string | null;
  quench_end_photo_metadata?: FieldPhotoMetadata | null;
  quench_photos?: RainbowQuenchPhoto[];
  quench_video_url?: string | null;
  quench_video_metadata?: FieldPhotoMetadata | null;
  quench_video_duration_seconds?: number | null;
  submission_status?: "draft" | "submitted";
  review_status?: string | null;
  reviewer_notes?: string | null;
  /** Server time when this kiln run was first submitted. */
  uploaded_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export function emptyRainbowMoistureReadings(
  count = RAINBOW_MOISTURE_READING_COUNT,
): MoistureReading[] {
  const length = Math.max(RAINBOW_MOISTURE_READING_COUNT, count);
  return Array.from({ length }, () => ({
    reading: null,
    photo_local_uri: null,
    photo_url: null,
  }));
}

function moistureSlotFilled(item: MoistureReading | undefined): boolean {
  return Boolean(
    item &&
      item.reading != null &&
      !Number.isNaN(item.reading) &&
      (item.photo_local_uri || item.photo_url),
  );
}

export function isRainbowMoistureComplete(
  readings: MoistureReading[],
  feedstockName?: string | null,
  feedstockClass?: RainbowFeedstockClass | null,
  feedstockKg?: number | null,
): boolean {
  const required = rainbowRequiredMoistureCount(feedstockName, feedstockKg);
  if (readings.length < required) return false;
  if (!readings.every(moistureSlotFilled)) return false;
  const limit = rainbowMoistureMeanLimit(
    resolveRainbowFeedstockClass(feedstockClass, feedstockName),
  );
  if (limit == null) return false;
  const values = readings.map((item) => Number(item.reading));
  if (values.some((value) => value > RAINBOW_MOISTURE_READING_MAX)) return false;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return mean <= limit;
}

/** @deprecated Moisture and layers are recorded as separate steps; kept for older callers. */
export function isRainbowLayerPairComplete(
  reading: MoistureReading | undefined,
  load: RainbowBiomassLoad | undefined,
): boolean {
  if (!load) return false;
  return moistureSlotFilled(reading) && isRainbowBiomassLoadComplete(load);
}

/** Layer photos only: at least five layers photographed, then the flame curtain after the last one. */
export function isRainbowLayerPhotosComplete(
  loads: RainbowBiomassLoad[],
  proof?: Pick<RainbowProcessProof, "lastLayerConfirmed" | "flameCurtainPhoto"> | null,
): boolean {
  if (loads.length < RAINBOW_MIN_LAYER_COUNT || !loads.every(isRainbowBiomassLoadComplete)) {
    return false;
  }
  return Boolean(proof?.flameCurtainPhoto);
}

/** Moisture, then every layer and the flame curtain. The biochar level is its own step. */
export function isRainbowLayeringComplete(
  readings: MoistureReading[],
  loads: RainbowBiomassLoad[],
  feedstockName?: string | null,
  feedstockClass?: RainbowFeedstockClass | null,
  proof?: RainbowProcessProof | null,
  feedstockKg?: number | null,
): boolean {
  if (!isRainbowMoistureComplete(readings, feedstockName, feedstockClass, feedstockKg)) {
    return false;
  }
  return isRainbowLayerPhotosComplete(loads, proof);
}

export function isRainbowInfoComplete(input: {
  batchNumber?: string | null;
  feedstockId?: string | null;
  feedstockName?: string | null;
  feedstockClass?: RainbowFeedstockClass | null;
  feedstockPhoto?: string | null;
  feedstockQuantity?: number | null;
  kilnPhoto?: string | null;
  requireSourceFarm?: boolean;
  sourceFarmId?: string | null;
  sourceFarmFieldId?: string | null;
}): boolean {
  if (!input.batchNumber?.trim()) return false;
  if (!input.feedstockId && !input.feedstockName?.trim()) return false;
  if (!resolveRainbowFeedstockClass(input.feedstockClass, input.feedstockName)) return false;
  if (!input.feedstockPhoto) return false;
  if (input.requireSourceFarm && (!input.sourceFarmId || !input.sourceFarmFieldId)) return false;
  return Boolean(input.kilnPhoto);
}

export function isRainbowBiomassLoadComplete(load: RainbowBiomassLoad): boolean {
  return Boolean(load.photo_local_uri || load.photo_url);
}

export function isRainbowProductionComplete(
  loads: RainbowBiomassLoad[],
  proof?: RainbowProcessProof | null,
  readings?: MoistureReading[] | null,
  feedstockName?: string | null,
  feedstockClass?: RainbowFeedstockClass | null,
  feedstockKg?: number | null,
): boolean {
  if (readings && readings.length > 0) {
    if (
      !isRainbowLayeringComplete(
        readings,
        loads,
        feedstockName,
        feedstockClass,
        proof,
        feedstockKg,
      )
    ) {
      return false;
    }
  } else if (!isRainbowLayerPhotosComplete(loads, proof)) {
    return false;
  }
  if (!isRainbowVolumeRecorded(proof)) return false;
  return isRainbowQuenchComplete(proof);
}

export function rainbowWorkflowSectionLabel(
  section: RainbowKontikkiWorkflowSection,
): string {
  if (section === "info") return "Batch info";
  if (section === "moisture") return "Moisture readings";
  if (section === "layers") return "Pyrolysis layers";
  if (section === "volume") return "Biochar level";
  if (section === "quench") return "Quenching";
  if (section === "yield") return "Biochar on the ground";
  if (section === "sample") return "Sample";
  return section;
}

export function rainbowWorkflowSectionSubtitle(
  section: RainbowKontikkiWorkflowSection,
): string {
  if (section === "info") {
    return "Kiln photo, batch number, feedstock, and feedstock photo.";
  }
  if (section === "moisture") {
    return "At least 10 readings, and 1 per 100 kg, each with a meter photo.";
  }
  if (section === "layers") {
    return "Photograph at least 5 layers, then the flame curtain after the last layer.";
  }
  if (section === "volume") {
    return "Photograph the biochar surface in the kiln before quenching.";
  }
  if (section === "quench") {
    return "Start and end photos, or one video.";
  }
  if (section === "yield") {
    return "One photo of the biochar after it is poured on the ground.";
  }
  if (section === "sample") {
    return "QR ID, then a photo of the sample with the QR";
  }
  return "";
}

export type RainbowWorkflowFlags = {
  infoCompleted: boolean;
  moistureCompleted: boolean;
  productionCompleted: boolean;
  yieldCompleted: boolean;
  sampleCompleted: boolean;
};

export type RainbowSectionInput = {
  readings?: MoistureReading[];
  feedstockName?: string | null;
  feedstockClass?: RainbowFeedstockClass | null;
  feedstockKg?: number | null;
  requireGroundPour?: boolean;
  groundPourPhoto?: boolean;
  /** Live Info completeness from the draft on screen, so the tick appears as soon as it is filled. */
  infoComplete?: boolean;
  /** Live Sample completeness from the draft on screen. */
  sampleComplete?: boolean;
};

function moistureSectionDone(input?: RainbowSectionInput | null): boolean {
  return isRainbowMoistureComplete(
    input?.readings ?? [],
    input?.feedstockName,
    input?.feedstockClass,
    input?.feedstockKg,
  );
}

function layeringSectionDone(
  loads: RainbowBiomassLoad[],
  proof?: RainbowProcessProof | null,
  input?: RainbowSectionInput | null,
): boolean {
  return isRainbowLayeringComplete(
    input?.readings ?? [],
    loads,
    input?.feedstockName,
    input?.feedstockClass,
    proof,
    input?.feedstockKg,
  );
}

export function isRainbowSectionCompleted(
  flags: RainbowWorkflowFlags,
  loads: RainbowBiomassLoad[],
  section: RainbowKontikkiWorkflowSection,
  proof?: RainbowProcessProof | null,
  input?: RainbowSectionInput | null,
): boolean {
  if (section === "info") return Boolean(input?.infoComplete) || flags.infoCompleted;
  if (section === "moisture") return moistureSectionDone(input);
  if (section === "layers") return layeringSectionDone(loads, proof, input);
  if (section === "volume") return isRainbowVolumeRecorded(proof);
  if (section === "quench") return isRainbowQuenchComplete(proof);
  if (section === "yield") {
    if (input?.requireGroundPour) return Boolean(input.groundPourPhoto);
    return (
      flags.yieldCompleted ||
      (layeringSectionDone(loads, proof, input) &&
        isRainbowVolumeRecorded(proof) &&
        isRainbowQuenchComplete(proof))
    );
  }
  if (section === "sample") {
    return flags.sampleCompleted || Boolean(input?.sampleComplete);
  }
  return false;
}

export function isRainbowSectionUnlocked(
  flags: RainbowWorkflowFlags,
  section: RainbowKontikkiWorkflowSection,
  loads: RainbowBiomassLoad[] = [],
  proof?: RainbowProcessProof | null,
  input?: RainbowSectionInput | null,
): boolean {
  if (section === "info") return true;
  if (section === "moisture") return Boolean(input?.infoComplete) || flags.infoCompleted;
  if (section === "layers") {
    return (Boolean(input?.infoComplete) || flags.infoCompleted) && moistureSectionDone(input);
  }
  if (section === "volume") return layeringSectionDone(loads, proof, input);
  if (section === "quench") {
    return layeringSectionDone(loads, proof, input) && isRainbowVolumeRecorded(proof);
  }
  if (section === "yield") {
    return (
      layeringSectionDone(loads, proof, input) &&
      isRainbowVolumeRecorded(proof) &&
      isRainbowQuenchComplete(proof)
    );
  }
  if (section === "sample") {
    if (input?.requireGroundPour && !input.groundPourPhoto) return false;
    return (
      flags.yieldCompleted ||
      (layeringSectionDone(loads, proof, input) &&
        isRainbowVolumeRecorded(proof) &&
        isRainbowQuenchComplete(proof))
    );
  }
  return false;
}

function hasText(value?: string | null): boolean {
  return Boolean(value?.trim());
}

function hasPhoto(local?: string | null, remote?: string | null): boolean {
  return Boolean(local || remote);
}

function fillPercent(filled: number, total: number, complete: boolean): number {
  if (complete) return 100;
  if (total <= 0) return 0;
  return Math.min(99, Math.round((filled / total) * 100));
}

export function rainbowKontikkiWorkflowProgress(
  flags: RainbowWorkflowFlags,
  loads: RainbowBiomassLoad[],
  proof?: RainbowProcessProof | null,
  input?: RainbowSectionInput | null,
  payload?: PyrolysisKontikkiData | null,
): number {
  const data = payload ?? {};
  const requireSourceFarm = Boolean(input?.requireGroundPour || data.source_farm_id);
  let filled = 0;
  let total = 0;
  const add = (done: boolean) => {
    total += 1;
    if (done) filled += 1;
  };

  add(hasPhoto(data.kiln_photo_local_uri, data.kiln_photo_url));
  add(hasText(data.batch_number));
  add(Boolean(data.feedstock_id || hasText(data.feedstock_name) || hasText(input?.feedstockName)));
  add(
    Boolean(
      resolveRainbowFeedstockClass(
        data.feedstock_class ?? input?.feedstockClass,
        data.feedstock_name ?? input?.feedstockName,
      ),
    ),
  );
  add(hasPhoto(data.feedstock_photo_local_uri, data.feedstock_photo_url));
  if (requireSourceFarm) {
    add(Boolean(data.source_farm_id));
    add(Boolean(data.source_farm_field_id));
  }

  const readings = input?.readings ?? data.moisture_readings ?? [];
  const requiredMoisture = rainbowRequiredMoistureCount(
    input?.feedstockName ?? data.feedstock_name,
    input?.feedstockKg ?? data.feedstock_quantity,
  );
  for (let index = 0; index < requiredMoisture; index += 1) {
    add(moistureSlotFilled(readings[index]));
  }

  const layerSlots = Math.max(loads.length, RAINBOW_MIN_LAYER_COUNT);
  for (let index = 0; index < layerSlots; index += 1) {
    add(isRainbowBiomassLoadComplete(loads[index] ?? { id: "", sequence: index + 1 }));
  }
  add(hasPhoto(data.flame_curtain_photo_local_uri, data.flame_curtain_photo_url) || Boolean(proof?.flameCurtainPhoto));
  add(hasPhoto(data.volume_level_photo_local_uri, data.volume_level_photo_url) || Boolean(proof?.volumeLevelPhoto));

  if (proof?.quenchVideo || data.quench_video_local_uri || data.quench_video_url) {
    add(true);
    add(true);
  } else {
    const quenchPhotos = rainbowQuenchProofFromData({
      quench_photos: data.quench_photos,
      quench_start_photo_local_uri:
        data.quench_start_photo_local_uri || proof?.quenchStartPhoto,
      quench_start_photo_url: data.quench_start_photo_url,
      quench_end_photo_local_uri:
        data.quench_end_photo_local_uri || proof?.quenchEndPhoto,
      quench_end_photo_url: data.quench_end_photo_url,
      quench_video_local_uri: data.quench_video_local_uri,
      quench_video_url: data.quench_video_url,
    }).quenchPhotoCount ?? 0;
    add(quenchPhotos >= 1);
    add(quenchPhotos >= 2);
  }

  if (requireSourceFarm) {
    add(Boolean(input?.groundPourPhoto) || hasPhoto(data.ground_pour_photo_local_uri, data.ground_pour_photo_url));
  }

  add(Boolean(normalizeSampleQrCode(data.sample_qr_code)));
  add(
    hasPhoto(data.sample_packet_photo_local_uri, data.sample_packet_photo_url) ||
      isSamplePacketRecorded(data),
  );

  const sections = RAINBOW_KONTIKKI_SECTIONS.filter(
    (section) => !(section === "yield" && !requireSourceFarm),
  );
  const complete = sections.every((section) =>
    isRainbowSectionCompleted(flags, loads, section, proof, input),
  );
  return fillPercent(filled, total, complete);
}

export function protocolForKontikkiRegistry(
  registry?: string | null,
): PyrolysisProtocol {
  return pyrolysisProtocolForRegistry(registry);
}
