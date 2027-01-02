export {
  KRISHECARBON_OTP_DOMAIN,
  PHONE_LOGIN_EMAIL_DOMAIN,
  OTP_EMAIL_REQUIRED_ERROR,
  EMAIL_OTP_LENGTH,
  INVALID_LOGIN_IDENTIFIER_ERROR,
  PHONE_LOGIN_NOT_FOUND_ERROR,
  SIGN_IN_NOT_ALLOWED_ERROR,
  canSignIn,
  toLocalIndianMobile,
  isIndianMobileLogin,
  phoneLoginEmail,
  isPhoneLoginEmail,
  contactEmail,
  isKrishecarbonEmail,
  parseLoginIdentifier,
  findLoginEmailForPhone,
  AUTH_SESSION_MS,
  AUTH_SESSION_SECONDS,
  isAuthSessionCurrent,
  authSessionRemainingSeconds,
} from "./authLogin";
export type { LoginIdentifier } from "./authLogin";
export { createDatabaseClient } from "./databaseClient";
export type { DatabaseClient, DbError, DbQuery, DbResult } from "./databaseClient";
export {
  OBJECT_STORAGE_BUCKETS,
  isObjectStorageBucket,
  storedObjectUrl,
  storageRefFromValue,
} from "./objectStorage";
export type { ObjectStorageBucket } from "./objectStorage";
import { isHarvestAfterSowing } from "./farmersNetwork";
export {
  USER_ROLES,
  ROLE_LABELS,
  PORTAL_ROLES,
  MOBILE_APP_ROLES,
  USER_MANAGEMENT_ROLES,
  isUserRole,
  formatRoleLabel,
  canAccessWebPortal,
  canAccessMobileApp,
  isDmrvViewer,
  dmrvViewerPathAllowed,
  DMRV_VIEWER_PATHS,
  canViewVerificationReports,
  canViewNetwork,
  toDmrvViewerFarm,
  toDmrvViewerField,
  withoutPeopleForDmrvViewer,
  canManageUsers,
  FIELD_DEVICE_RECOVERY_ROLES,
  canRecoverFieldDevices,
  UPDATE_SEND_ROLES,
  canSendUpdates,
  ONLINE_TRAINING_MANAGE_ROLES,
  canManageOnlineTrainings,
  canAccessNetwork,
  NETWORK_ACCESS_ROLES,
  canAccessFarmersNetworkPortal,
  FARMERS_NETWORK_PORTAL_ROLES,
  canAccessCarbon,
  CARBON_ACCESS_ROLES,
  canManageZones,
  ZONE_MANAGEMENT_ROLES,
  canReviewPyrolysisBatches,
  canReviewMixingEntries,
  canReviewApplicationEntries,
  PYROLYSIS_APPROVAL_ROLES,
  MIXING_APPROVAL_ROLES,
  APPLICATION_APPROVAL_ROLES,
  getAssignableRoles,
  canAssignRole,
  canEditUser,
  getUserManagementHint,
  assertCanAssignRole,
  assertCanEditUser,
  canOperateKontikkis,
  isClimapreneurSupervisorSwap,
  SITE_COMPOSITE_COLLECT_ROLES,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
} from "./roles";
export type { UserRole } from "./roles";
export {
  normalizeKontikkiCode,
  normalizeKontikkiPortId,
  isKontikkiPortId,
} from "./kontikkiIds";

export {
  ONLINE_TRAINING_LANGUAGES,
  ONLINE_TRAINING_VIDEO_LIMIT,
  isOnlineTrainingLanguage,
  onlineTrainingLanguageLabel,
  progressPercent,
  videoStatusLabel,
  moduleStatusLabel,
  summarizeVideos,
  normalizeVideoUrl,
  parseVideoLink,
} from "./onlineTrainings";
export type {
  OnlineTrainingLanguage,
  OnlineTrainingVideo,
  OnlineTrainingModule,
  OnlineTrainingMark,
  OnlineTrainingPersonProgress,
  OnlineTrainingStats,
  OnlineTrainingVideoProgress,
  OnlineTrainingModuleProgress,
  OnlineTrainingPersonDetail,
  VideoLinkKind,
  ParsedVideoLink,
} from "./onlineTrainings";

export const CROP_OPTIONS = ["Cotton", "Chilli", "Corn Cobs", "Other"] as const;

export type CropName = (typeof CROP_OPTIONS)[number];

export type ParsedFieldCrop = {
  crops: string[];
  other: string;
};

/** Read a stored crop string, including a single older value such as "Cotton". */
export function parseFieldCropName(
  value: string | null | undefined,
): ParsedFieldCrop {
  const raw = (value || "").trim();
  if (!raw) return { crops: [], other: "" };

  const known = new Set<string>(CROP_OPTIONS);
  let other = "";
  let listPart = raw;
  const otherIndex = raw.search(/(?:^|,\s*)Other:\s*/);
  if (otherIndex >= 0) {
    const match = raw.slice(otherIndex).match(/^(?:,\s*)?Other:\s*([\s\S]*)$/);
    if (match) {
      other = match[1].trim();
      listPart = raw.slice(0, otherIndex).replace(/,\s*$/, "");
    }
  }

  const crops: string[] = [];
  const unknown: string[] = [];
  for (const part of listPart
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)) {
    if (part === "Other") {
      if (!crops.includes("Other")) crops.push("Other");
    } else if (known.has(part)) {
      crops.push(part);
    } else {
      unknown.push(part);
    }
  }
  if (unknown.length) {
    if (!crops.includes("Other")) crops.push("Other");
    other = [other, ...unknown].filter(Boolean).join(", ");
  }
  return { crops, other };
}

/** Store selected crops, with the typed Other name after "Other:". */
export function formatFieldCropName(crops: string[], other: string): string {
  const ordered = CROP_OPTIONS.filter(
    (crop) => crops.includes(crop) && crop !== "Other",
  );
  if (!crops.includes("Other")) return ordered.join(", ");
  const text = other.trim();
  return [...ordered, text ? `Other: ${text}` : "Other"].join(", ");
}

/** Guesstimated biomass yield in tonnes/acre for each known crop. */
export const CROP_BIOMASS_RATES: Record<string, number> = {
  Cotton: 1.5,
  Chilli: 2,
  "Corn Cobs": 0.5,
};

/** Fallback rate used only when a crop has no rate recorded (legacy data). */
export const BIOMASS_FACTOR = 2;

export interface FarmerCrop {
  crop_name: string;
  crop_area: number | string;
  sowing_date: string;
  harvest_date: string;
  /** Tonnes/acre used to estimate biomass for this crop (fixed rate, or a custom value for "Other"). */
  biomass_rate?: number | string;
}

export interface FarmerForm {
  id?: string;
  server_id?: string | null;
  farmer_name: string;
  mobile_number?: string;
  latitude?: number | string;
  longitude?: number | string;
  address?: string;
  total_land_size?: number | string;
  crops: FarmerCrop[];
  interested_in_biochar?: boolean;
  prior_biochar_exp?: boolean;
  prior_biochar_acreage?: number | string;
  estimated_biomass?: number;
  farmer_photo_uri?: string | null;
  farmer_photo_url?: string | null;
  village?: string;
  mandal?: string;
  district?: string;
  state?: string;
  cluster_id?: string | null;
  cluster_village_id?: string | null;
  sync_status?: string;
}

export interface LocationValue {
  lat: number;
  lng: number;
  address?: string;
}

export type DbRow = Record<string, unknown>;

export interface Farmer extends DbRow {
  /** Row in the `farms` table (farmer/farm registration). */
  id: string;
  farmer_name?: string;
  farmer_code?: string | null;
  father_spouse_name?: string | null;
  agri_id?: string | null;
  mobile_number?: string;
  latitude?: number;
  longitude?: number;
  address?: string;
  village?: string | null;
  mandal?: string | null;
  district?: string | null;
  state?: string | null;
  cluster_id?: string | null;
  cluster_village_id?: string | null;
  cluster?: { id: string; name: string } | null;
  total_land_size?: number;
  owned_land_size?: number | null;
  leased_land_size?: number | null;
  crops?: FarmCropRecord[];
  interested_in_biochar?: boolean;
  prior_biochar_exp?: boolean;
  prior_biochar_acreage?: number | null;
  estimated_biomass?: number;
  farmer_photo_url?: string | null;
  credit_rights_acknowledged?: boolean | null;
  created_by?: string;
  assigned_to?: string;
  created_at?: string;
  updated_at?: string;
  /** Server clock when this farmer record first arrived. */
  uploaded_at?: string | null;
  /** First and last name of the account that created this farmer. */
  entered_by_name?: string | null;
}

/** Crop row stored in farms.crops JSON (web + mobile portal). */
export interface FarmCropRecord {
  crop: string;
  acreage: number;
  sowing_date: string;
  estimated_harvest_date: string;
  /** Tonnes/acre used to estimate biomass for this crop. */
  biomass_rate?: number;
}

export interface FarmUpsertPayload {
  farmer_name: string;
  mobile_number: string;
  latitude: number;
  longitude: number;
  address: string;
  total_land_size: number;
  crops: FarmCropRecord[];
  interested_in_biochar: boolean;
  prior_biochar_exp: boolean;
  prior_biochar_acreage: number | null;
  estimated_biomass: number;
  farmer_code?: string | null;
  father_spouse_name?: string | null;
  agri_id?: string | null;
  village?: string | null;
  mandal?: string | null;
  district?: string | null;
  state?: string | null;
  cluster_id?: string | null;
  cluster_village_id?: string | null;
  owned_land_size?: number | null;
  leased_land_size?: number | null;
  farmer_photo_url?: string | null;
  /** Rainbow: the farmer agrees this project holds the sole credit right. */
  credit_rights_acknowledged?: boolean;
  /** Phone clock when the farmer record was first saved on the device. */
  created_at?: string;
}

/** Resolves the tonnes/acre rate for a crop, preferring any rate stored on the crop itself. */
export function resolveCropBiomassRate(crop: FarmerCrop): number {
  const storedRate = Number(crop.biomass_rate);
  if (!isNaN(storedRate) && storedRate > 0) return storedRate;

  const knownRate = CROP_BIOMASS_RATES[crop.crop_name];
  if (typeof knownRate === "number") return knownRate;

  return BIOMASS_FACTOR;
}

export function calculateEstimatedBiomass(crops: FarmerCrop[]): number {
  if (!Array.isArray(crops) || crops.length === 0) return 0;

  return crops.reduce(
    (sum, crop) =>
      sum + Number(crop.crop_area || 0) * resolveCropBiomassRate(crop),
    0,
  );
}

/**
 * The 10-digit Indian mobile number behind any way it was typed, or null if
 * it is not one. "+91 98765 43210", "919876543210", "09876543210" and
 * "9876543210" all give "9876543210", so they count as the same number.
 */
export function normalizeIndianMobile(mobile: string | undefined | null): string | null {
  const raw = String(mobile || "").trim();
  if (!raw || /[^\d\s()+-]/.test(raw)) return null;
  let digits = raw.replace(/\D/g, "");
  // A "+" means a country code was typed, so it must be +91 and 10 digits.
  if (raw.startsWith("+") && !(digits.length === 12 && digits.startsWith("91"))) return null;
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** True when both are the same mobile number, whatever prefix or spacing was used. */
export function isSameMobileNumber(
  a: string | undefined | null,
  b: string | undefined | null,
): boolean {
  const left = normalizeIndianMobile(a);
  return left !== null && left === normalizeIndianMobile(b);
}

/**
 * A mobile number is valid when left blank, or when it is a 10-digit
 * Indian mobile number (starting 6-9), optionally prefixed with "+91",
 * "91" or "0". E.g. "9381548046" or "+91 93815 48046" are valid, but a
 * 9-digit number is not.
 */
export function validateMobileNumber(mobile: string | undefined | null): boolean {
  if (!String(mobile || "").trim()) return true;
  return normalizeIndianMobile(mobile) !== null;
}

/** One page of a list fetched from the server, with the total for paging. */
export interface PagedResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export function validateFarmerForm(form: FarmerForm): string[] {
  const errors: string[] = [];

  if (!form.farmer_name?.trim()) {
    errors.push("Farmer name is required.");
  }

  if (form.mobile_number?.trim() && !validateMobileNumber(form.mobile_number)) {
    errors.push(
      "Enter a valid 10-digit mobile number (optionally with +91), or leave blank.",
    );
  }

  if (!form.latitude || !form.longitude) {
    errors.push("Farm location (GPS) is required.");
  }

  if (!form.address?.trim()) {
    errors.push("Address could not be resolved. Refresh location.");
  }

  if (!form.cluster_village_id?.trim() && !form.village?.trim()) {
    errors.push("Select a village from your cluster.");
  }

  const landSize = Number(form.total_land_size);
  if (!form.total_land_size || isNaN(landSize) || landSize <= 0) {
    errors.push("Total land size (acres) is required.");
  }

  if (!Array.isArray(form.crops) || form.crops.length === 0) {
    errors.push("Add at least one crop.");
  } else {
    const totalCropArea = form.crops.reduce(
      (sum, crop) => sum + (Number(crop.crop_area) || 0),
      0,
    );
    if (!isNaN(landSize) && landSize > 0 && totalCropArea > landSize) {
      errors.push(
        `Total crop area (${totalCropArea} acres) cannot exceed the total land size (${landSize} acres).`,
      );
    }

    form.crops.forEach((crop, i) => {
      const label = `Crop ${i + 1}`;
      if (!crop.crop_name?.trim()) {
        errors.push(`${label}: crop name is required.`);
      }
      const area = Number(crop.crop_area);
      if (!crop.crop_area || isNaN(area) || area <= 0) {
        errors.push(`${label}: crop area is required.`);
      }
      const isKnownCrop = crop.crop_name in CROP_BIOMASS_RATES;
      const rate = Number(crop.biomass_rate);
      if (!isKnownCrop && (!crop.biomass_rate || isNaN(rate) || rate <= 0)) {
        errors.push(`${label}: guesstimated biomass (tonnes/acre) is required.`);
      }
      if (
        crop.sowing_date &&
        crop.harvest_date &&
        !isHarvestAfterSowing(crop.sowing_date, crop.harvest_date)
      ) {
        errors.push(`${label}: harvest date must be after sowing date.`);
      }
    });
  }

  if (form.prior_biochar_exp) {
    const priorArea = Number(form.prior_biochar_acreage);
    if (
      !form.prior_biochar_acreage ||
      isNaN(priorArea) ||
      priorArea <= 0
    ) {
      errors.push(
        "Prior biochar creation area is required when experience is Yes.",
      );
    }
  }

  return errors;
}

/**
 * Normalizes a mobile number for storage: strips a leading "+91" country
 * code (if present) and any non-digit characters, leaving a plain 10-digit
 * number (or empty string when none was provided).
 */
/** Digits to store for a mobile number: the 10-digit number when it is a valid Indian mobile. */
export function normalizeMobileNumber(mobile: string | undefined | null): string {
  const indian = normalizeIndianMobile(mobile);
  if (indian) return indian;
  const trimmed = String(mobile || "").trim().replace(/[\s-]/g, "");
  const withoutCountryCode = trimmed.replace(/^\+91/, "");
  return withoutCountryCode.replace(/\D/g, "");
}

export {
  PYROLYSIS_SESSION_STATUS,
  PYROLYSIS_STEPS,
  PYROLYSIS_STAGE_KEYS,
  PYROLYSIS_KONTIKKI_SECTIONS,
  MOISTURE_READING_COUNT,
  emptyMoistureReadings,
  emptyPyrolysisKontikkiData,
  isPyrolysisStageKey,
  normalizeStagePhotos,
  normalizeStageSavedAt,
  pyrolysisStepLabel,
  pyrolysisStageLabel,
  pyrolysisWorkflowSectionLabel,
  pyrolysisWorkflowSectionSubtitle,
  PYROLYSIS_KONTIKKI_SECTION_COUNT,
  isKontikkiWorkflowSectionCompleted,
  isKontikkiWorkflowSectionUnlocked,
  kontikkiWorkflowProgress,
  normalizeSampleQrCode,
  isSamplePacketRecorded,
} from "./pyrolysis";
export {
  SAMPLE_QR_MAX_LENGTH,
  escapeIlikeExact,
  qrLookupValues,
  sampleQrCodesMatch,
} from "./qrCode";
export {
  CLUSTER_REGISTRIES,
  ASSIGNABLE_CLUSTER_REGISTRIES,
  PYROLYSIS_PROTOCOLS,
  isClusterRegistry,
  isAssignableClusterRegistry,
  pyrolysisProtocolForRegistry,
  clusterRegistryLabel,
} from "./clusterRegistry";
export type { ClusterRegistry, AssignableClusterRegistry, PyrolysisProtocol } from "./clusterRegistry";
export {
  RAINBOW_MOISTURE_READING_COUNT,
  RAINBOW_CORN_MOISTURE_READING_COUNT,
  RAINBOW_KG_PER_MOISTURE_READING,
  RAINBOW_KONTIKKI_SECTIONS,
  RAINBOW_MIN_LAYER_COUNT,
  RAINBOW_YIELD_RUNS_REQUIRED,
  rainbowRunYieldRatio,
  rainbowYieldBacktrack,
  emptyRainbowMoistureReadings,
  rainbowRequiredMoistureCount,
  rainbowMoistureMeanLimit,
  resolveRainbowFeedstockClass,
  isRainbowInfoComplete,
  isRainbowMoistureComplete,
  isRainbowLayeringComplete,
  isRainbowLayerPairComplete,
  isRainbowLayerPhotosComplete,
  isRainbowBiomassLoadComplete,
  isRainbowProductionComplete,
  isRainbowQuenchComplete,
  rainbowQuenchProofFromData,
  isRainbowSampleCollectionComplete,
  quenchDurationSeconds,
  formatQuenchDuration,
  rainbowWorkflowSectionLabel,
  rainbowWorkflowSectionSubtitle,
  isRainbowSectionCompleted,
  isRainbowSectionUnlocked,
  rainbowKontikkiWorkflowProgress,
  protocolForKontikkiRegistry,
} from "./rainbowPyrolysis";
export {
  CO2_PER_CARBON,
  BIOGENIC_METHANE_GWP_100,
  RAINBOW_BUFFER_SHARE,
  MIN_BIOMASS_SEQUESTRATION,
  RAINBOW_HCORG_MAX,
  METHANE_RUNS_REQUIRED,
  METHANE_KILNS_REQUIRED,
  permanenceCoefficients,
  fperm100,
  BULK_DENSITY_RUNS,
  BULK_DENSITY_MIN_KG_M3,
  BULK_DENSITY_MAX_KG_M3,
  conservativeDryBulkDensity,
  dryBiocharTonnes,
  sampleStandardDeviation,
  methaneEmissionFactor,
  creditYear,
  assessRainbowCredits,
  coverRunsWithFeedstockLab,
  feedstockLabNotice,
  RAINBOW_NOT_CERTIFIED_NOTICE,
  RAINBOW_LAB_BATCH_TONNES,
  RAINBOW_LAB_BATCH_TOLERANCE_TONNES,
  RAINBOW_LAB_BATCH_MONTHS,
} from "./rainbowCredits";
export type {
  RainbowCreditRun,
  RainbowCreditDelivery,
  RainbowMethaneSample,
  RainbowYearFactors,
  RainbowCreditLine,
} from "./rainbowCredits";
export {
  SITE_COMPOSITE_SAMPLE_BUCKET,
  SITE_COMPOSITE_SAMPLE_PHOTO_TYPES,
  SITE_COMPOSITE_SAMPLE_STEPS,
  isSiteCompositeSampleStep,
  siteCompositeSampleStepCopy,
  productionBatchCloseReason,
  siteCompositeSupervisorNotice,
  readSiteCompositeSamplePhotos,
  listStoredSiteCompositeSamplePhotos,
} from "./siteCompositeSample";
export type {
  SiteCompositeSampleStep,
  SiteCompositeSampleCloseReason,
  SiteCompositeSamplePhotoInput,
  SiteCompositeSamplePhotoRecord,
  SiteCompositeSampleRecord,
  SiteCompositeBatchCard,
  ReadResult,
} from "./siteCompositeSample";
export {
  PRODUCTION_BATCH_SAMPLE_BUCKET,
  PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES,
  PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES,
  PRODUCTION_BATCH_RETENTION_YEARS,
  FINAL_SAMPLE_STEPS,
  PRODUCTION_BATCH_MIX_STEPS,
  PRODUCTION_BATCH_CUSTODY_STEPS,
  productionBatchSampleSteps,
  isProductionBatchSampleStep,
  productionBatchSampleStepCopy,
  productionBatchSampleStatus,
  productionBatchSampleStatusLabel,
  productionBatchRetentionUntil,
  matchSiteSampleQrs,
  readSampleQrCode,
  readProductionBatchSamplePhotos,
  listProductionBatchSamplePhotos,
  readStoredDocument,
  readLabReport,
} from "./productionBatchSample";
export type {
  ProductionBatchMixStep,
  ProductionBatchCustodyStep,
  ProductionBatchSampleStep,
  ProductionBatchSampleStatus,
  ProductionBatchSamplePhotoInput,
  ProductionBatchSamplePhotoRecord,
  ProductionBatchDispatchRecord,
  ProductionBatchReportRecord,
  ProductionBatchSampleRecord,
  ProductionBatchSiteProgress,
  ProductionBatchSampleSummary,
  ProductionBatchSampleDetail,
  StoredDocumentInput,
} from "./productionBatchSample";
export {
  readRemainderKilograms,
  remainderBlockReason,
  remainderRemainingKg,
} from "./sampleRemainder";
export type {
  SampleRemainderSource,
  SampleRemainderApplicationRecord,
  SampleRemainderStock,
} from "./sampleRemainder";
export type {
  RainbowKontikkiWorkflowSection,
  RainbowBiomassLoad,
  RainbowFeedstockClass,
  RainbowProcessProof,
  RainbowSectionInput,
  RainbowQuenchPhoto,
  RainbowSampleSpot,
  RainbowPyrolysisBatchRecord,
  RainbowWorkflowFlags,
  RainbowYieldRun,
  RainbowYieldBacktrack,
} from "./rainbowPyrolysis";
export {
  kontikkiDataToFlatRow,
  flatRowToKontikkiData,
  moistureReadingKey,
  moisturePhotoUrlKey,
  moisturePhotoMetadataKey,
  moisturePhotoLocalUriKey,
  stagePhotoUrlKey,
  stagePhotoLocalUriKey,
  stageCapturedAtKey,
  stageSavedAtKey,
  stagePhotoMetadataKey,
} from "./pyrolysisBatchFlat";
export type {
  MoistureSlot,
  PyrolysisBatchFlatRow,
  PyrolysisBatchLocalRow,
} from "./pyrolysisBatchFlat";
export type {
  PyrolysisSessionStatus,
  PyrolysisStep,
  PyrolysisStageKey,
  PyrolysisKontikkiWorkflowSection,
  FieldPhotoMetadata,
  MoistureReading,
  PyrolysisStagePhoto,
  PyrolysisStagePhotos,
  PyrolysisKontikkiData,
  PyrolysisKontikkiOption,
  PyrolysisBatchRecord,
  StartPyrolysisSessionPayload,
  PyrolysisSessionRecord,
  PyrolysisSessionKontikkiRecord,
} from "./pyrolysis";
export {
  PYROLYSIS_BATCH_STATUS_VALUES,
  PYROLYSIS_BATCH_STATUS_FLAG_VALUES,
  PYROLYSIS_BATCH_STATUS_TARGET_TYPES,
  PYROLYSIS_BATCH_STATUS_SECTION_KEYS,
  PYROLYSIS_BATCH_STATUS_PHOTO_KEYS,
  isPyrolysisBatchStatusSectionKey,
  isPyrolysisBatchStatusPhotoKey,
  pyrolysisBatchStatusPhotoLabel,
  pyrolysisBatchStatusSectionLabel,
  pyrolysisBatchStatusValueLabel,
  pyrolysisBatchStatusFlagValueLabel,
  photosForBatchStatusSection,
} from "./pyrolysisBatchStatus";
export type {
  PyrolysisBatchStatusValue,
  PyrolysisBatchStatusFlagValue,
  PyrolysisBatchStatusTargetType,
  PyrolysisBatchStatusSectionKey,
  PyrolysisBatchStatusPhotoKey,
  PyrolysisBatchStatusFlag,
  PyrolysisBatchStatusRecord,
  SubmitPyrolysisBatchStatusPayload,
  UpdatePyrolysisBatchYieldPayload,
} from "./pyrolysisBatchStatus";
export {
  PYROLYSIS_CREDIT_MIN_TEMPERATURE_C,
  PYROLYSIS_TEMPERATURE_CREDIT_BLOCK,
  dippedAfterCreditCrossing,
  quenchStartMs,
  temperatureCreditFlag,
} from "./pyrolysisTemperature";
export type {
  TemperatureCreditReading,
  TemperatureCreditFlag,
  TemperatureDipOptions,
} from "./pyrolysisTemperature";
export {
  CAPTURE_PLACE_DECIMALS,
  DHASH_HEIGHT,
  DHASH_WIDTH,
  collectEvidenceSlots,
  differenceHashFromLuma,
  findPhotoDuplicates,
} from "./photoFingerprint";
export type {
  EvidenceRegistry,
  EvidencePhotoSlot,
  EvidenceFingerprint,
  PhotoDuplicateMatch,
} from "./photoFingerprint";
export {
  embedEvidence,
  readEmbeddedEvidence,
  readJpegGpsDecimal,
} from "./evidenceBytes";
export type { EmbeddedEvidence, EvidenceStampInput } from "./evidenceBytes";
export {
  MIXING_MATERIAL_TYPES,
  MIXING_MATERIAL_LABELS,
  MIXING_ENTRY_SUBMISSION_STATUS,
  mixingMaterialLabel,
  biocharShareOfMix,
  isRainbowMixVolumeAllowed,
  canonicalCode,
  rainbowDeliveryProblems,
} from "./mixing";
export type {
  MixingMaterialType,
  MixingEntrySubmissionStatus,
  MixingPyrolysisLinkRecord,
  MixingEntryRecord,
  AvailableMixingPyrolysisBatch,
  PyrolysisBatchMixingEntrySummary,
  CreateMixingEntryPayload,
} from "./mixing";
export {
  MIXING_ENTRY_REVIEW_STATUS_VALUES,
  MIXING_ENTRY_REVIEW_DECISION_VALUES,
  MIXING_ENTRY_PHOTO_KEYS,
  mixingEntryReviewStatusLabel,
  mixingEntryPhotoLabel,
  isMixingEntryPhotoKey,
} from "./mixingEntryStatus";
export type {
  MixingEntryReviewStatus,
  MixingEntryReviewDecision,
  MixingEntryPhotoKey,
  MixingEntryPhotoFlag,
  MixingEntryStatusRecord,
  SubmitMixingEntryStatusPayload,
} from "./mixingEntryStatus";
export {
  normalizeBagQrCode,
  packedBagWeightKg,
  packedBagExtraQrCodes,
  isPackedBagComplete,
  packableKilnRunId,
} from "./packedBags";
export type { PackedBagRecord, CreatePackedBagPayload, PackableKilnRun } from "./packedBags";
export {
  KILN_USES,
  isKilnUse,
  kilnUseLabel,
  parseKilnUseHistory,
  nextKilnUseHistory,
  openKilnUse,
} from "./kilnUse";
export type { KilnUse, KilnUsePeriod } from "./kilnUse";
export {
  APPLICATION_MEDIA_TYPES,
  APPLICATION_FARM_EDGE_TOLERANCE_M,
  APPLICATION_PHOTO_NEAR_APPLIED_M,
  applicationMediaTypeLabel,
  formatApplicationAcres,
  applicationPolygonInsideFarm,
  applicationBoundaryGeojson,
  applicationBoundaryPoints,
  applicationAreaAcres,
  checkApplicationPhoto,
  describeApplicationPhoto,
} from "./application";
export type {
  ApplicationMediaType,
  ApplicationEntrySubmissionStatus,
  ApplicationPyrolysisLinkRecord,
  ApplicationBagLinkRecord,
  ApplicationEntryRecord,
  AvailableApplicationPyrolysisBatch,
  CreateApplicationEntryPayload,
  ApplicationFarmFieldOption,
  ApplicationFarmerOption,
  ApplicationPhotoCheck,
} from "./application";
export {
  APPLICATION_ENTRY_REVIEW_STATUS_VALUES,
  APPLICATION_ENTRY_REVIEW_DECISION_VALUES,
  APPLICATION_ENTRY_MEDIA_KEYS,
  applicationEntryReviewStatusLabel,
  isApplicationEntryMediaKey,
} from "./applicationEntryStatus";
export {
  ACRES_PER_HECTARE,
  acresToHectares,
  hectaresToAcres,
  isOverOneHectare,
  formatHectaresFromAcres,
  FIELD_OWNERSHIP_TYPES,
  FIELD_STATUS_VALUES,
  FIELD_SEASONS,
  FIELD_SEASON_MONTHS,
  normalizeFieldSeason,
  fieldSeasonLabel,
  FIELD_WATER_SOURCES,
  parseFieldWaterSource,
  formatFieldWaterSource,
  SOIL_TEST_STATUS_VALUES,
  soilTestStatusLabel,
  soilSampleToneFromStatuses,
  isFarmerProfileComplete,
  parseBoundaryGeojson,
  boundaryPointsToGeojson,
  polygonAreaSquareMeters,
  polygonAreaAcres,
  polygonCentroid,
  distanceMeters,
  distanceToPolygonMeters,
  nearestBoundaryDistanceMeters,
  roundAcres,
  farmAreaToleranceAcres,
  farmAreasAreNearby,
  isHarvestAfterSowing,
  parseKmlCoordinates,
  parseBoundaryFileText,
  MIN_SOIL_SAMPLE_SITES,
  soilSampleSiteName,
  createSoilSampleSites,
  parseSoilSampleSites,
  completedSoilSampleSites,
  soilSampleSitesForApi,
  soilSampleStage,
  soilSampleStepsDone,
  SOIL_SAMPLE_TRACK_STEPS,
  isPointInPolygon,
  farmContainingPoint,
  hasMappedBoundary,
  fallbackCollectorCode,
  soilSampleVillagePart,
  formatSoilSampleCode,
  soilSampleCodeSerial,
  evidenceSha256,
  addCalendarYears,
  resolveConsentDates,
  consentEffectiveExpiry,
  consentMarkTone,
  FARMER_NETWORK_PHOTOS_BUCKET,
  SOIL_REPORTS_BUCKET,
} from "./farmersNetwork";
export type {
  FieldOwnershipType,
  FieldStatusValue,
  FieldSeason,
  SoilTestStatus,
  SoilSampleTone,
  SoilSampleStage,
  GeoPoint,
  FarmFieldRecord,
  FarmFieldUpsertPayload,
  FarmerConsentRecord,
  FarmerConsentUpsertPayload,
  ConsentMarkTone,
  ConsentPhotoCapture,
  SoilSampleSite,
  SoilReportRecord,
  SoilTestRecord,
  SoilTestUpsertPayload,
  SoilTestReviewPayload,
  SoilTestSubmitPayload,
  SoilTestReportPayload,
  SoilTestFormOptions,
} from "./farmersNetwork";
export {
  villagePlaceLine,
  villageSearchText,
  matchClusterVillage,
} from "./clusters";
export type { ClusterVillageInput, ClusterVillageRecord } from "./clusters";
export type {
  ApplicationEntryReviewStatus,
  ApplicationEntryReviewDecision,
  ApplicationEntryMediaKey,
  ApplicationEntryMediaFlag,
  ApplicationEntryStatusRecord,
  SubmitApplicationEntryStatusPayload,
} from "./applicationEntryStatus";
export {
  BIOMASS_COLLECTION_TRACTOR_NOTICE,
  BIOMASS_COLLECTION_STATUSES,
  BIOMASS_COLLECTION_MAX_DISTANCE_M,
  describeFarmPhotoDistance,
  biomassTravelSummary,
  checkLoadedPhotoNearFarm,
  parseBiomassQuantity,
  formatBiomassAcres,
  formatBiomassTonnes,
  biomassAcresLimitMessage,
} from "./biomassCollection";
export { feedstockOptionLabel, nextFeedstockName } from "./feedstock";
export { toPostgresJson } from "./postgresJson";
export { entryPersonName, clientCreatedAt } from "./entryPerson";
export type { EntryPerson } from "./entryPerson";
export type {
  BiomassCollectionStatus,
  BiomassCollectionRecord,
  CreateBiomassCollectionPayload,
  BiomassFarmOption,
  FarmPhotoDistance,
  BiomassTravelDistance,
  LoadedPhotoFarmCheck,
  BiomassCollectionSource,
} from "./biomassCollection";
