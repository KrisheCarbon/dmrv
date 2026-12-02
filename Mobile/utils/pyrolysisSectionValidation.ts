import {
  MOISTURE_READING_COUNT,
  isPyrolysisStageKey,
  isSamplePacketRecorded,
  type PyrolysisKontikkiData,
  type PyrolysisKontikkiWorkflowSection,
  type PyrolysisStageKey,
  type PyrolysisStagePhotos,
  type MoistureReading,
} from "@krishecarbon/shared";

export function isInfoSectionComplete(
  data: PyrolysisKontikkiData,
  requireSourceFarm = false,
): boolean {
  if (!data.kiln_photo_local_uri && !data.kiln_photo_url) return false;
  if (!data.batch_number?.trim()) return false;
  if (!data.feedstock_id && !data.feedstock_name?.trim()) return false;
  if (requireSourceFarm && (!data.source_farm_id || !data.source_farm_field_id)) return false;
  return Boolean(data.feedstock_photo_local_uri || data.feedstock_photo_url);
}

export function isMoistureSectionComplete(readings: MoistureReading[]): boolean {
  if (readings.length !== MOISTURE_READING_COUNT) return false;

  return readings.every(
    (item) =>
      item.reading != null &&
      !Number.isNaN(item.reading) &&
      Boolean(item.photo_local_uri || item.photo_url),
  );
}

export function isStageSectionComplete(
  stage: PyrolysisStageKey,
  stagePhotos: PyrolysisStagePhotos,
): boolean {
  const photo = stagePhotos[stage];
  return Boolean(photo?.local_uri || photo?.url);
}

export function isYieldSectionComplete(
  data: PyrolysisKontikkiData,
  requireGroundPour = false,
): boolean {
  if (!requireGroundPour) return true;
  return Boolean(data.ground_pour_photo_local_uri || data.ground_pour_photo_url);
}

export function isSampleSectionComplete(data: PyrolysisKontikkiData): boolean {
  return isSamplePacketRecorded(data);
}

export function sectionCompletionPayload(
  section: PyrolysisKontikkiWorkflowSection,
  data: PyrolysisKontikkiData,
  savedAt: string,
  requireSourceFarm = false,
): Partial<PyrolysisKontikkiData> {
  if (section === "info" && isInfoSectionComplete(data, requireSourceFarm)) {
    return { info_saved_at: data.info_saved_at ?? savedAt };
  }

  if (section === "moisture" && isMoistureSectionComplete(data.moisture_readings ?? [])) {
    return { moisture_saved_at: data.moisture_saved_at ?? savedAt };
  }

  if (isPyrolysisStageKey(section) && isStageSectionComplete(section, data.stage_photos ?? {})) {
    return {
      stage_saved_at: {
        ...(data.stage_saved_at ?? {}),
        [section]: data.stage_saved_at?.[section] ?? savedAt,
      },
    };
  }

  if (section === "yield" && isYieldSectionComplete(data)) {
    return {
      yield_saved_at: data.yield_saved_at ?? savedAt,
      pyrolysis_saved_at: data.pyrolysis_saved_at ?? savedAt,
    };
  }

  if (section === "sample" && isSampleSectionComplete(data)) {
    return {
      sample_saved_at: data.sample_saved_at ?? savedAt,
    };
  }

  return {};
}
