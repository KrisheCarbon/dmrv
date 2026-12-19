import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
  Keyboard,
} from "react-native";
import {
  MOISTURE_READING_COUNT,
  PYROLYSIS_KONTIKKI_SECTIONS,
  RAINBOW_KONTIKKI_SECTIONS,
  feedstockOptionLabel,
  rainbowRequiredMoistureCount,
  RAINBOW_MOISTURE_READING_COUNT,
  RAINBOW_CORN_MOISTURE_READING_COUNT,
  emptyMoistureReadings,
  emptyRainbowMoistureReadings,
  isKontikkiWorkflowSectionCompleted,
  isKontikkiWorkflowSectionUnlocked,
  isPyrolysisStageKey,
  isRainbowSectionCompleted,
  isRainbowSectionUnlocked,
  kontikkiWorkflowProgress,
  normalizeStagePhotos,
  normalizeStageSavedAt,
  pyrolysisWorkflowSectionLabel,
  rainbowKontikkiWorkflowProgress,
  rainbowWorkflowSectionLabel,
  rainbowWorkflowSectionSubtitle,
  type FieldPhotoMetadata,
  type MoistureReading,
  type RainbowProcessProof,
  type RainbowSectionInput,
  type PyrolysisKontikkiData,
  type PyrolysisKontikkiWorkflowSection,
  type PyrolysisStageKey,
  type PyrolysisStagePhotos,
  type RainbowBiomassLoad,
  type RainbowKontikkiWorkflowSection,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import FormInput from "../components/FormInput";
import FormPicker from "../components/FormPicker";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import PyrolysisCollapsibleSection from "../components/PyrolysisCollapsibleSection";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import { captureApplicationVideo, LocationUnavailableError } from "../services/fieldPhoto";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import {
  autoSaveKontikkiSectionLocal,
  getSessionKontikkis,
  isKontikkiReadyToSubmit,
  kontikkiAsksForFarmer,
  submitSelectedKontikkisLocal,
} from "../services/pyrolysisService";
import {
  loadBiomassFarmerFields,
  loadBiomassFarmerNames,
  type BiomassFarmerName,
} from "../services/biomassCollectionService";
import type { ApplicationFarmFieldOption } from "@krishecarbon/shared";
import {
  saveRainbowBiomassLoadsLocal,
  saveRainbowInfoLocal,
  saveRainbowMoistureLocal,
  saveRainbowSampleLocal,
  saveRainbowYieldLocal,
} from "../services/rainbowPyrolysisService";
import { generateId } from "../database/sqlHelpers";
import { waitForLocation } from "../services/locationCache";
import {
  fetchMobileNetworkOverview,
  type NetworkFeedstock,
} from "../services/backendApi";
import { fetchKilnFeedstock, type KilnFeedstock } from "../services/productionBatchDesk";
import type { SessionKontikkiView } from "../services/pyrolysisService";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import { readQrCodeFromPhoto } from "../utils/readQrCode";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";

function kontikkiFlags(row: SessionKontikkiView) {
  return {
    infoCompleted: row.infoCompleted,
    moistureCompleted: row.moistureCompleted,
    pyrolysisCompleted: row.pyrolysisCompleted,
    sampleCompleted: row.sampleCompleted,
  };
}

function rainbowFlags(row: SessionKontikkiView) {
  return {
    infoCompleted: row.infoCompleted,
    moistureCompleted: row.moistureCompleted,
    productionCompleted: Boolean(row.productionCompleted),
    yieldCompleted: Boolean(row.yieldCompleted),
    sampleCompleted: row.sampleCompleted,
  };
}

function fittedRainbowMoisture<T extends { reading: number | null; photo_local_uri?: string | null; photo_url?: string | null }>(
  stored: T[],
  feedstockName: string | null | undefined,
): T[] {
  const required = rainbowRequiredMoistureCount(feedstockName);
  const blanks = emptyRainbowMoistureReadings(required);
  const base = blanks.map((empty, index) => stored[index] ?? (empty as T));
  const extras = stored.slice(required).filter(
    (item) => item.reading != null || item.photo_local_uri || item.photo_url,
  );
  return [...base, ...extras];
}

function draftProof(data: PyrolysisKontikkiData): RainbowProcessProof {
  const photos = (data.quench_photos ?? []).filter(
    (photo) => photo.photo_local_uri || photo.photo_url,
  );
  const first = photos[0];
  const last = photos.length >= 2 ? photos[photos.length - 1] : undefined;
  return {
    lastLayerConfirmed: Boolean(data.last_layer_confirmed),
    flameCurtainPhoto: data.flame_curtain_photo_local_uri || data.flame_curtain_photo_url,
    volumeLevelPhoto: data.volume_level_photo_local_uri || data.volume_level_photo_url,
    volumePercent: data.volume_percent ?? null,
    quenchStartPhoto:
      first?.photo_local_uri ||
      first?.photo_url ||
      data.quench_start_photo_local_uri ||
      data.quench_start_photo_url,
    quenchEndPhoto:
      last?.photo_local_uri ||
      last?.photo_url ||
      data.quench_end_photo_local_uri ||
      data.quench_end_photo_url,
    quenchVideo: data.quench_video_local_uri || data.quench_video_url,
    quenchPhotoCount: photos.length,
  };
}

function rainbowInput(data: PyrolysisKontikkiData, readings: MoistureReading[]): RainbowSectionInput {
  return {
    readings,
    feedstockName: data.feedstock_name,
    feedstockClass:
      data.feedstock_class === "woody" || data.feedstock_class === "other"
        ? data.feedstock_class
        : null,
    requireGroundPour: Boolean(data.source_farm_id),
    groundPourPhoto: Boolean(
      data.ground_pour_photo_local_uri || data.ground_pour_photo_url,
    ),
  };
}

function fitLayerLoads(loads: RainbowBiomassLoad[], count: number): RainbowBiomassLoad[] {
  const next = loads.slice(0, count).map((load, index) => ({ ...load, sequence: index + 1 }));
  while (next.length < count) {
    next.push({
      id: generateId(),
      sequence: next.length + 1,
      photo_local_uri: null,
      photo_url: null,
      note: "",
    });
  }
  return next;
}

function firstOpenSection(row: SessionKontikkiView): PyrolysisKontikkiWorkflowSection | RainbowKontikkiWorkflowSection {
  if (row.standard === "rainbow") {
    const payload = row.payload ?? {};
    const loads = row.biomassLoads ?? [];
    const proof = draftProof(payload);
    const input = rainbowInput(payload, payload.moisture_readings ?? []);
    for (const section of RAINBOW_KONTIKKI_SECTIONS) {
      if (
        isRainbowSectionUnlocked(rainbowFlags(row), section, loads, proof, input) &&
        !isRainbowSectionCompleted(rainbowFlags(row), loads, section, proof, input)
      ) {
        return section;
      }
    }
    return "info";
  }
  for (const section of PYROLYSIS_KONTIKKI_SECTIONS) {
    if (
      isKontikkiWorkflowSectionUnlocked(kontikkiFlags(row), row.payload, section) &&
      !isKontikkiWorkflowSectionCompleted(kontikkiFlags(row), row.payload, section)
    ) {
      return section;
    }
  }
  return "info";
}

const MAX_MOISTURE_READING = 25;

function isMoistureReadingCompleted(reading: {
  reading: number | null;
  photo_local_uri?: string | null;
  photo_url?: string | null;
}): boolean {
  return (
    reading.reading != null &&
    !Number.isNaN(reading.reading) &&
    Boolean(reading.photo_local_uri || reading.photo_url)
  );
}

function isMoistureAboveLimit(text: string): boolean {
  if (!text) return false;
  const value = Number(text);
  return Number.isFinite(value) && value > MAX_MOISTURE_READING;
}

function emptyInfoDraft(): PyrolysisKontikkiData {
  return {
    batch_number: "",
    feedstock_quantity: null,
    avg_feedstock_size_cm: null,
    feedstock_id: null,
    feedstock_name: "",
    kiln_photo_local_uri: null,
    kiln_photo_url: null,
    kiln_photo_metadata: null,
    feedstock_photo_local_uri: null,
    feedstock_photo_url: null,
    feedstock_photo_metadata: null,
    feedstock_size_photo_local_uri: null,
    feedstock_size_photo_url: null,
    feedstock_size_photo_metadata: null,
  };
}

export default function PyrolysisKontikkiWorkflowScreen({ route, navigation }) {
  const { sessionId, kontikkiRowId, kontikkiCode } = route.params ?? {};
  const [kontikki, setKontikki] = useState<SessionKontikkiView | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedSection, setExpandedSection] = useState<
    PyrolysisKontikkiWorkflowSection | RainbowKontikkiWorkflowSection | null
  >("info");
  const [savingSection, setSavingSection] =
    useState<PyrolysisKontikkiWorkflowSection | RainbowKontikkiWorkflowSection | null>(null);
  const [capturingKey, setCapturingKey] = useState<string | null>(null);
  const { qrNotice, showQrScanned } = useQrScannedNotice();
  const [submitting, setSubmitting] = useState(false);
  const [feedstockOptions, setFeedstockOptions] = useState<NetworkFeedstock[]>([]);
  const [lockedFeedstock, setLockedFeedstock] = useState<KilnFeedstock | null>(null);
  const lockedFeedstockRef = useRef<KilnFeedstock | null>(null);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [asksForFarmer, setAsksForFarmer] = useState(false);
  const [farmerNames, setFarmerNames] = useState<BiomassFarmerName[]>([]);
  const [farmerFields, setFarmerFields] = useState<ApplicationFarmFieldOption[]>([]);
  const [farmersLoading, setFarmersLoading] = useState(false);
  const [fieldsLoading, setFieldsLoading] = useState(false);

  const [infoDraft, setInfoDraft] = useState(emptyInfoDraft());
  const [moistureDraft, setMoistureDraft] = useState(emptyMoistureReadings());
  const [moistureText, setMoistureText] = useState<Record<number, string>>({});
  const [expandedMoistureIndex, setExpandedMoistureIndex] = useState(0);
  const [expandedLayerIndex, setExpandedLayerIndex] = useState(0);
  const [locationLoading, setLocationLoading] = useState(false);
  const [stagePhotos, setStagePhotos] = useState<PyrolysisStagePhotos>({});
  const [biomassLoads, setBiomassLoads] = useState<RainbowBiomassLoad[]>([]);
  const [quenchMode, setQuenchMode] = useState<"photos" | "video">("photos");
  const [yieldDraft, setYieldDraft] = useState({
    yield_percent: null as number | null,
    comment: "",
    ground_pour_photo_local_uri: null as string | null,
    ground_pour_photo_url: null as string | null,
    ground_pour_photo_metadata: null as FieldPhotoMetadata | null,
  });
  const [sampleDraft, setSampleDraft] = useState({
    sample_id: "",
    sample_qr_code: "",
    sample_qr_photo_local_uri: null as string | null,
    sample_qr_photo_url: null as string | null,
    sample_qr_photo_metadata: null as FieldPhotoMetadata | null,
    sample_packet_photo_local_uri: null as string | null,
    sample_packet_photo_url: null as string | null,
    sample_packet_photo_metadata: null as FieldPhotoMetadata | null,
    sample_drum_photo_local_uri: null as string | null,
    sample_drum_photo_url: null as string | null,
    sample_drum_photo_metadata: null as FieldPhotoMetadata | null,
  });

  const draftLoadedFor = useRef<string | null>(null);
  const submittedLockRef = useRef(false);
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pendingPersist = useRef<Record<string, () => Promise<void>>>({});
  const inflightSaves = useRef<Promise<void>[]>([]);
  const scrollRef = useRef<ScrollView>(null);
  const sectionHostOffset = useRef(0);
  const moistureEditingRef = useRef(false);
  const moistureFinishRef = useRef(false);
  const moistureHoldRef = useRef(false);
  const moistureRowTouchRef = useRef<number | null>(null);
  const moistureRowTouchAt = useRef(0);
  const moistureDraftRef = useRef(moistureDraft);
  moistureDraftRef.current = moistureDraft;
  const sampleDraftRef = useRef(sampleDraft);
  sampleDraftRef.current = sampleDraft;
  const leavingRef = useRef(false);
  const loadKontikki = useCallback(async () => {
    if (!sessionId || !kontikkiRowId) return null;
    const rows = await getSessionKontikkis(sessionId);
    const row = rows.find((item) => item.id === kontikkiRowId) ?? null;
    setKontikki(row);
    return row;
  }, [sessionId, kontikkiRowId]);

  const loadData = useCallback(async () => {
    if (!sessionId || !kontikkiRowId) {
      setLoading(false);
      Alert.alert("Batch not found", "This kontikki batch is missing.", [
        { text: "OK", onPress: () => navigation.goBack() }
      ]);
      return;
    }
    try {
      await loadKontikki();
    } finally {
      setLoading(false);
    }
  }, [loadKontikki, sessionId, kontikkiRowId, navigation]);

  useEffect(() => {
    const unsubscribe = navigation.addListener("focus", loadData);
    return unsubscribe;
  }, [navigation, loadData]);

  useEffect(() => {
    let cancelled = false;

    async function loadOptions() {
      if (!kontikki?.kontikkiId) {
        setOptionsLoading(false);
        return;
      }
      try {
        if (kontikki.standard !== "rainbow") {
          const overview = await fetchMobileNetworkOverview();
          if (cancelled) return;
          setLockedFeedstock(null);
          lockedFeedstockRef.current = null;
          setFeedstockOptions(overview.feedstock ?? []);
          return;
        }
        const assigned = await fetchKilnFeedstock(kontikki.kontikkiId);
        if (cancelled) return;
        lockedFeedstockRef.current = assigned;
        setLockedFeedstock(assigned);
        if (!assigned) return;
        setInfoDraft((prev) =>
          prev.feedstock_id === assigned.feedstock_id
            ? prev
            : {
                ...prev,
                feedstock_id: assigned.feedstock_id,
                feedstock_name: assigned.feedstock_name,
              },
        );
      } catch {
        if (!cancelled) {
          setLockedFeedstock(null);
          lockedFeedstockRef.current = null;
          setFeedstockOptions([]);
        }
      } finally {
        if (!cancelled) setOptionsLoading(false);
      }
    }

    void loadOptions();
    return () => {
      cancelled = true;
    };
  }, [kontikki?.kontikkiId, kontikki?.standard]);

  useEffect(() => {
    if (!kontikki || draftLoadedFor.current === kontikki.id) return;

    const payload = kontikki.payload ?? {};
    setInfoDraft({
      batch_number: payload.batch_number ?? "",
      feedstock_quantity: payload.feedstock_quantity ?? null,
      avg_feedstock_size_cm: payload.avg_feedstock_size_cm ?? null,
      feedstock_id:
        kontikki.standard === "rainbow"
          ? lockedFeedstockRef.current?.feedstock_id ?? payload.feedstock_id ?? null
          : payload.feedstock_id ?? null,
      feedstock_name:
        kontikki.standard === "rainbow"
          ? lockedFeedstockRef.current?.feedstock_name ?? payload.feedstock_name ?? ""
          : payload.feedstock_name ?? "",
      source_farm_id: payload.source_farm_id ?? null,
      source_farm_name: payload.source_farm_name ?? null,
      source_farm_field_id: payload.source_farm_field_id ?? null,
      source_field_code: payload.source_field_code ?? null,
      feedstock_class: payload.feedstock_class ?? null,
      last_layer_confirmed: Boolean(payload.last_layer_confirmed),
      flame_curtain_photo_local_uri: payload.flame_curtain_photo_local_uri ?? null,
      flame_curtain_photo_url: payload.flame_curtain_photo_url ?? null,
      flame_curtain_photo_metadata: payload.flame_curtain_photo_metadata ?? null,
      volume_level_photo_local_uri: payload.volume_level_photo_local_uri ?? null,
      volume_level_photo_url: payload.volume_level_photo_url ?? null,
      volume_level_photo_metadata: payload.volume_level_photo_metadata ?? null,
      volume_percent: payload.volume_percent ?? null,
      quench_start_photo_local_uri: payload.quench_start_photo_local_uri ?? null,
      quench_start_photo_url: payload.quench_start_photo_url ?? null,
      quench_start_photo_metadata: payload.quench_start_photo_metadata ?? null,
      quench_end_photo_local_uri: payload.quench_end_photo_local_uri ?? null,
      quench_end_photo_url: payload.quench_end_photo_url ?? null,
      quench_end_photo_metadata: payload.quench_end_photo_metadata ?? null,
      quench_photos: payload.quench_photos?.length
        ? payload.quench_photos
        : [
            payload.quench_start_photo_local_uri || payload.quench_start_photo_url
              ? {
                  id: "quench-start",
                  photo_local_uri: payload.quench_start_photo_local_uri,
                  photo_url: payload.quench_start_photo_url,
                  photo_metadata: payload.quench_start_photo_metadata,
                }
              : null,
            payload.quench_end_photo_local_uri || payload.quench_end_photo_url
              ? {
                  id: "quench-end",
                  photo_local_uri: payload.quench_end_photo_local_uri,
                  photo_url: payload.quench_end_photo_url,
                  photo_metadata: payload.quench_end_photo_metadata,
                }
              : null,
          ].filter((photo) => photo != null),
      quench_video_local_uri: payload.quench_video_local_uri ?? null,
      quench_video_url: payload.quench_video_url ?? null,
      quench_video_metadata: payload.quench_video_metadata ?? null,
      quench_video_duration_seconds: payload.quench_video_duration_seconds ?? null,
      location: payload.location ?? null,
      kiln_photo_local_uri: payload.kiln_photo_local_uri ?? null,
      kiln_photo_url: payload.kiln_photo_url ?? null,
      kiln_photo_metadata: payload.kiln_photo_metadata ?? null,
      feedstock_photo_local_uri: payload.feedstock_photo_local_uri ?? null,
      feedstock_photo_url: payload.feedstock_photo_url ?? null,
      feedstock_photo_metadata: payload.feedstock_photo_metadata ?? null,
      feedstock_size_photo_local_uri: payload.feedstock_size_photo_local_uri ?? null,
      feedstock_size_photo_url: payload.feedstock_size_photo_url ?? null,
      feedstock_size_photo_metadata: payload.feedstock_size_photo_metadata ?? null,
      info_saved_at: payload.info_saved_at ?? null,
    });
    setQuenchMode(
      payload.quench_video_local_uri || payload.quench_video_url ? "video" : "photos",
    );
    const storedMoisture = payload.moisture_readings ?? [];
    const moisture =
      kontikki.standard === "rainbow"
        ? fittedRainbowMoisture(storedMoisture, payload.feedstock_name)
        : storedMoisture.length === MOISTURE_READING_COUNT
          ? storedMoisture
          : emptyMoistureReadings();
    setMoistureDraft(moisture);
    const firstIncompleteMoisture = moisture.findIndex(
      (reading) => !isMoistureReadingCompleted(reading),
    );
    setExpandedMoistureIndex(
      firstIncompleteMoisture === -1 ? moisture.length - 1 : firstIncompleteMoisture,
    );
    setStagePhotos(normalizeStagePhotos(payload.stage_photos));
    const loads =
      kontikki.standard === "rainbow"
        ? fitLayerLoads(kontikki.biomassLoads ?? [], Math.max(kontikki.biomassLoads?.length ?? 0, 1))
        : (kontikki.biomassLoads ?? []);
    setBiomassLoads(loads);
    const firstIncompleteLayer = loads.findIndex(
      (load) => !(load.photo_local_uri || load.photo_url),
    );
    setExpandedLayerIndex(firstIncompleteLayer === -1 ? loads.length - 1 : firstIncompleteLayer);
    setYieldDraft({
      yield_percent: payload.yield_percent ?? null,
      comment: payload.comment ?? "",
      ground_pour_photo_local_uri: payload.ground_pour_photo_local_uri ?? null,
      ground_pour_photo_url: payload.ground_pour_photo_url ?? null,
      ground_pour_photo_metadata: payload.ground_pour_photo_metadata ?? null,
    });
    const scannedCode =
      payload.sample_qr_code?.trim() || payload.sample_id?.trim() || "";
    const nextSampleDraft = {
      sample_id: scannedCode,
      sample_qr_code: scannedCode,
      sample_qr_photo_local_uri: payload.sample_qr_photo_local_uri ?? null,
      sample_qr_photo_url: payload.sample_qr_photo_url ?? null,
      sample_qr_photo_metadata: payload.sample_qr_photo_metadata ?? null,
      sample_packet_photo_local_uri: payload.sample_packet_photo_local_uri ?? null,
      sample_packet_photo_url: payload.sample_packet_photo_url ?? null,
      sample_packet_photo_metadata: payload.sample_packet_photo_metadata ?? null,
      sample_drum_photo_local_uri: payload.sample_drum_photo_local_uri ?? null,
      sample_drum_photo_url: payload.sample_drum_photo_url ?? null,
      sample_drum_photo_metadata: payload.sample_drum_photo_metadata ?? null,
    };
    sampleDraftRef.current = nextSampleDraft;
    setSampleDraft(nextSampleDraft);
    setExpandedSection(route.params?.openSection ?? firstOpenSection(kontikki));
    draftLoadedFor.current = kontikki.id;
  }, [kontikki?.id]);

  useEffect(() => {
    if (!kontikki) return;
    let cancelled = false;
    kontikkiAsksForFarmer(kontikki.kontikkiId).then((mobile) => {
      if (!cancelled) setAsksForFarmer(mobile);
    });
    return () => {
      cancelled = true;
    };
  }, [kontikki?.kontikkiId]);

  useEffect(() => {
    if (!asksForFarmer) return;
    let cancelled = false;
    setFarmersLoading(true);
    loadBiomassFarmerNames()
      .then((names) => {
        if (!cancelled) setFarmerNames(names);
      })
      .catch(() => {
        if (!cancelled) setFarmerNames([]);
      })
      .finally(() => {
        if (!cancelled) setFarmersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [asksForFarmer]);

  useEffect(() => {
    const farmId = infoDraft.source_farm_id;
    if (!asksForFarmer || !farmId) {
      setFarmerFields([]);
      return;
    }
    let cancelled = false;
    setFieldsLoading(true);
    loadBiomassFarmerFields(farmId)
      .then((fields) => {
        if (!cancelled) setFarmerFields(fields);
      })
      .catch(() => {
        if (!cancelled) setFarmerFields([]);
      })
      .finally(() => {
        if (!cancelled) setFieldsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [asksForFarmer, infoDraft.source_farm_id]);

  useEffect(() => {
    if (!kontikki) return;
    if (kontikki.submissionStatus === "submitted") return;
    if (kontikki.payload?.location) return;

    let cancelled = false;
    setLocationLoading(true);
    waitForLocation()
      .then((location) => {
        if (cancelled || !location) return;
        updateInfoDraft({ location });
      })
      .finally(() => {
        if (!cancelled) setLocationLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [kontikki?.id]);

  useEffect(() => {
    return () => {
      Object.values(saveTimers.current).forEach(clearTimeout);
      const jobs = Object.values(pendingPersist.current);
      pendingPersist.current = {};
      jobs.forEach((job) => {
        void job();
      });
    };
  }, []);

  const feedstockPickerOptions = useMemo(
    () =>
      feedstockOptions.map((item) => ({
        value: item.id,
        label: item.zone?.name
          ? `${feedstockOptionLabel(item)} (${item.zone.name})`
          : feedstockOptionLabel(item),
      })),
    [feedstockOptions],
  );

  const isRainbow = kontikki?.standard === "rainbow";
  const progress = useMemo(() => {
    if (!kontikki) return 0;
    if (kontikki.standard === "rainbow") {
      return rainbowKontikkiWorkflowProgress(
        rainbowFlags(kontikki),
        biomassLoads,
        draftProof(infoDraft),
        rainbowInput(infoDraft, moistureDraft),
      );
    }
    return kontikkiWorkflowProgress(kontikkiFlags(kontikki), kontikki.payload);
  }, [kontikki, biomassLoads, infoDraft, moistureDraft]);

  submittedLockRef.current = kontikki?.submissionStatus === "submitted";

  const queueAutoSave = useCallback(
    (
      section: PyrolysisKontikkiWorkflowSection | RainbowKontikkiWorkflowSection,
      payload: Partial<PyrolysisKontikkiData>,
      loads?: RainbowBiomassLoad[],
    ) => {
      if (submittedLockRef.current) return;
      if (saveTimers.current[section]) {
        clearTimeout(saveTimers.current[section]);
      }

      const run = async () => {
        try {
          setSavingSection(section);
          if (isRainbow) {
            if (section === "info") await saveRainbowInfoLocal(kontikkiRowId, { ...infoDraft, ...payload });
            else if (
              section === "moisture" ||
              section === "layers" ||
              section === "volume" ||
              section === "quench"
            ) {
              const readings = payload.moisture_readings ?? moistureDraft;
              await saveRainbowMoistureLocal(kontikkiRowId, readings);
              await saveRainbowBiomassLoadsLocal(kontikkiRowId, loads ?? biomassLoads, {
                ...infoDraft,
                ...payload,
                moisture_readings: readings,
              });
            } else if (section === "yield") {
              await saveRainbowYieldLocal(kontikkiRowId, { ...yieldDraft, ...payload });
            } else if (section === "sample") {
              await saveRainbowSampleLocal(kontikkiRowId, {
                ...sampleDraftRef.current,
                ...payload,
              });
            }
          } else if (section !== "biomass_loads") {
            await autoSaveKontikkiSectionLocal(sessionId, kontikkiRowId, section, payload);
          }
          const refreshed = await loadKontikki();
          if (refreshed) {
            if (refreshed.standard === "rainbow") {
              const flags = rainbowFlags(refreshed);
              const refreshedPayload = refreshed.payload ?? {};
              const refreshedLoads = refreshed.biomassLoads ?? [];
              const proof = draftProof(refreshedPayload);
              const input = rainbowInput(refreshedPayload, refreshedPayload.moisture_readings ?? []);
              const completed = isRainbowSectionCompleted(
                flags,
                refreshedLoads,
                section as RainbowKontikkiWorkflowSection,
                proof,
                input,
              );
              if (completed && moistureSectionMayAdvance(section)) {
                const next = RAINBOW_KONTIKKI_SECTIONS.find(
                  (item) =>
                    item !== section &&
                    isRainbowSectionUnlocked(flags, item, refreshedLoads, proof, input) &&
                    !isRainbowSectionCompleted(flags, refreshedLoads, item, proof, input),
                );
                if (next) setExpandedSection(next);
              }
            } else if (section !== "biomass_loads") {
              const flags = kontikkiFlags(refreshed);
              const completed = isKontikkiWorkflowSectionCompleted(
                flags,
                refreshed.payload,
                section,
              );
              if (completed && moistureSectionMayAdvance(section)) {
                const next = PYROLYSIS_KONTIKKI_SECTIONS.find(
                  (item) =>
                    item !== section &&
                    isKontikkiWorkflowSectionUnlocked(flags, refreshed.payload, item) &&
                    !isKontikkiWorkflowSectionCompleted(flags, refreshed.payload, item),
                );
                if (next) setExpandedSection(next);
              }
            }
          }
        } catch (err) {
          Alert.alert(
            "Save failed",
            err instanceof Error ? err.message : "Could not save changes locally.",
          );
        } finally {
          setSavingSection((current) => (current === section ? null : current));
        }
      };

      pendingPersist.current[section] = run;
      saveTimers.current[section] = setTimeout(() => {
        delete pendingPersist.current[section];
        const job = run();
        inflightSaves.current.push(job);
        void job.finally(() => {
          inflightSaves.current = inflightSaves.current.filter((item) => item !== job);
        });
      }, 450);
    },
    [
      sessionId,
      kontikkiRowId,
      loadKontikki,
      isRainbow,
      infoDraft,
      moistureDraft,
      biomassLoads,
      yieldDraft,
      sampleDraft,
    ],
  );

  function moistureSectionMayAdvance(section: string) {
    if (section !== "moisture") return true;
    if (!moistureFinishRef.current || moistureEditingRef.current) return false;
    moistureFinishRef.current = false;
    return true;
  }

  function commitMoistureReading(index: number) {
    const readings = moistureDraftRef.current;
    const reading = readings[index];
    if (!reading || !isMoistureReadingCompleted(reading)) return;
    const later = readings.findIndex(
      (item, itemIndex) => itemIndex > index && !isMoistureReadingCompleted(item),
    );
    if (later !== -1) {
      setExpandedMoistureIndex(later);
      return;
    }
    const earlier = readings.findIndex(
      (item, itemIndex) => itemIndex < index && !isMoistureReadingCompleted(item),
    );
    if (earlier !== -1) {
      setExpandedMoistureIndex(earlier);
      return;
    }
    moistureEditingRef.current = false;
    moistureFinishRef.current = true;
    setExpandedMoistureIndex(-1);
    queueAutoSave("moisture", { moisture_readings: readings }, biomassLoads);
  }

  function finishMoistureReading(index: number) {
    Keyboard.dismiss();
    moistureEditingRef.current = false;
    moistureHoldRef.current = false;
    commitMoistureReading(index);
  }

  function noteMoistureRowTouch(index: number) {
    moistureRowTouchRef.current = index;
    moistureRowTouchAt.current = Date.now();
  }

  function releaseMoistureReading(index: number) {
    moistureEditingRef.current = false;
    setMoistureText((current) => {
      if (current[index] == null) return current;
      const next = { ...current };
      delete next[index];
      return next;
    });
    setTimeout(() => {
      const touchedThisRow =
        moistureRowTouchRef.current === index &&
        Date.now() - moistureRowTouchAt.current < 400;
      if (touchedThisRow || moistureHoldRef.current || moistureEditingRef.current) {
        moistureHoldRef.current = false;
        return;
      }
      commitMoistureReading(index);
    }, 200);
  }

  async function flushPendingSaves() {
    const timers = saveTimers.current;
    saveTimers.current = {};
    Object.values(timers).forEach((timer) => clearTimeout(timer));
    const jobs = Object.values(pendingPersist.current);
    pendingPersist.current = {};
    const previous = [...inflightSaves.current];
    const started = jobs.map((job) => {
      const promise = job();
      inflightSaves.current.push(promise);
      void promise.finally(() => {
        inflightSaves.current = inflightSaves.current.filter((item) => item !== promise);
      });
      return promise;
    });
    await Promise.all([...previous, ...started]);
  }

  const flushPendingSavesRef = useRef(flushPendingSaves);
  flushPendingSavesRef.current = flushPendingSaves;

  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (leavingRef.current) return;
      event.preventDefault();
      leavingRef.current = true;
      void (async () => {
        try {
          await flushPendingSavesRef.current();
        } catch (err) {
          console.warn("[pyrolysis] leave save failed:", err);
        }
        navigation.dispatch(event.data.action);
      })();
    });
    return unsubscribe;
  }, [navigation]);

  function commitSampleDraft(next: typeof sampleDraft) {
    sampleDraftRef.current = next;
    setSampleDraft(next);
  }

  async function persistSampleDraft(next: typeof sampleDraft) {
    commitSampleDraft(next);
    if (submittedLockRef.current) return;
    if (saveTimers.current.sample) {
      clearTimeout(saveTimers.current.sample);
      delete saveTimers.current.sample;
    }
    delete pendingPersist.current.sample;
    setSavingSection("sample");
    try {
      if (isRainbow) {
        await saveRainbowSampleLocal(kontikkiRowId, next);
      } else {
        await autoSaveKontikkiSectionLocal(sessionId, kontikkiRowId, "sample", next);
      }
      await loadKontikki();
    } catch (err) {
      Alert.alert(
        "Save failed",
        err instanceof Error ? err.message : "Could not save changes locally.",
      );
    } finally {
      setSavingSection((current) => (current === "sample" ? null : current));
    }
  }

  async function confirmSubmitSession() {
    try {
      setSubmitting(true);
      await flushPendingSaves();
      const rows = await getSessionKontikkis(sessionId);
      const draftIds = rows
        .filter((row) => row.submissionStatus !== "submitted")
        .map((row) => row.id);
      if (draftIds.length === 0) return;
      await submitSelectedKontikkisLocal(sessionId, draftIds);
      Alert.alert(
        "Session submitted",
        "This session is saved on your device and will sync to the cloud when online. The entries can no longer be changed.",
        [{ text: "OK", onPress: () => navigation.navigate("PyrolysisDashboard") }],
      );
    } catch (err) {
      Alert.alert(
        "Cannot submit",
        err instanceof Error ? err.message : "Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmitSession() {
    void (async () => {
      const rows = await getSessionKontikkis(sessionId);
      const startedCount = rows.length;
      const completedCount = rows.filter(
        (row) => row.submissionStatus === "submitted" || isKontikkiReadyToSubmit(row),
      ).length;
      const batchWord = startedCount === 1 ? "batch" : "batches";
      const completedVerb = completedCount === 1 ? "is" : "are";
      const allComplete = startedCount > 0 && completedCount === startedCount;
      const message = allComplete
        ? `You have started ${startedCount} ${batchWord} in this session and all of them are fully completed. Submit keeps every run on record. Once submitted, the entries cannot be changed.`
        : `You have started ${startedCount} ${batchWord} in this session. Only ${completedCount} of them ${completedVerb} fully completed. Incomplete and failed runs are submitted with the rest. Once submitted, the entries cannot be changed.`;
      Alert.alert("Submit", message, [
        { text: "Cancel", style: "cancel" },
        { text: "Submit", onPress: () => void confirmSubmitSession() },
      ]);
    })();
  }

  const reviewCapturedPhoto = useCallback(
    async (
      captureKey: string,
      onAccepted: (photo: { uri: string; metadata: FieldPhotoMetadata }) => Promise<void>,
    ) => {
      try {
        setCapturingKey(captureKey);
        const captured = await captureAndSaveFieldPhoto();
        if (!captured) return;
        await onAccepted(captured);
      } catch (err) {
        if (err instanceof LocationUnavailableError) {
          Alert.alert("Location error", err.message);
          return;
        }
        Alert.alert(
          "Camera",
          err instanceof Error ? err.message : "Could not capture photo.",
        );
      } finally {
        setCapturingKey(null);
      }
    },
    [],
  );

  async function handleKilnPhoto() {
    await reviewCapturedPhoto("kiln", async (photo) => {
      const nextInfo = {
        ...infoDraft,
        kiln_photo_local_uri: photo.uri,
        kiln_photo_metadata: photo.metadata,
      };
      setInfoDraft(nextInfo);
      queueAutoSave("info", nextInfo);
    });
  }

  async function handleGroundPourPhoto() {
    await reviewCapturedPhoto("ground-pour", async (photo) => {
      const next = {
        ...yieldDraft,
        ground_pour_photo_local_uri: photo.uri,
        ground_pour_photo_metadata: photo.metadata,
        ground_pour_photo_url: null,
      };
      setYieldDraft(next);
      queueAutoSave("yield", next);
    });
  }

  function handleRemoveGroundPourPhoto() {
    const next = {
      ...yieldDraft,
      ground_pour_photo_local_uri: null,
      ground_pour_photo_url: null,
      ground_pour_photo_metadata: null,
    };
    setYieldDraft(next);
    queueAutoSave("yield", next);
  }

  function handleRemoveKilnPhoto() {
    const nextInfo = {
      ...infoDraft,
      kiln_photo_local_uri: null,
      kiln_photo_url: null,
      kiln_photo_metadata: null,
    };
    setInfoDraft(nextInfo);
    queueAutoSave("info", nextInfo);
  }

  async function handleFeedstockPhoto(kind: "feedstock" | "feedstock_size") {
    await reviewCapturedPhoto(kind, async (photo) => {
      if (kind === "feedstock") {
        const nextInfo = {
          ...infoDraft,
          feedstock_photo_local_uri: photo.uri,
          feedstock_photo_metadata: photo.metadata,
          location:
            photo.metadata.latitude || photo.metadata.longitude
              ? {
                  lat: photo.metadata.latitude,
                  lng: photo.metadata.longitude,
                  address: photo.metadata.address ?? undefined,
                }
              : infoDraft.location,
        };
        setInfoDraft(nextInfo);
        queueAutoSave("info", nextInfo);
      } else {
        const nextInfo = {
          ...infoDraft,
          feedstock_size_photo_local_uri: photo.uri,
          feedstock_size_photo_metadata: photo.metadata,
        };
        setInfoDraft(nextInfo);
        queueAutoSave("info", nextInfo);
      }
    });
  }

  function saveProcessDraft(
    patch: Partial<PyrolysisKontikkiData>,
    section: "layers" | "volume" | "quench" = "layers",
  ) {
    setInfoDraft((prev) => {
      const next = { ...prev, ...patch };
      queueAutoSave(section, next, biomassLoads);
      return next;
    });
  }

  function applyQuenchPhotos(
    photos: NonNullable<PyrolysisKontikkiData["quench_photos"]>,
  ) {
    const filled = photos.filter((photo) => photo.photo_local_uri || photo.photo_url);
    const first = filled[0];
    const last = filled.length >= 2 ? filled[filled.length - 1] : undefined;
    saveProcessDraft({
      quench_photos: photos,
      quench_start_photo_local_uri: first?.photo_local_uri ?? null,
      quench_start_photo_url: first?.photo_url ?? null,
      quench_start_photo_metadata: first?.photo_metadata ?? null,
      quench_end_photo_local_uri: last?.photo_local_uri ?? null,
      quench_end_photo_url: last?.photo_url ?? null,
      quench_end_photo_metadata: last?.photo_metadata ?? null,
    });
  }

  async function retakeQuenchPhoto(id: string) {
    await reviewCapturedPhoto(id, async (photo) => {
      const current = infoDraft.quench_photos ?? [];
      applyQuenchPhotos(
        current.map((item) =>
          item.id === id
            ? {
                ...item,
                photo_local_uri: photo.uri,
                photo_url: null,
                photo_metadata: photo.metadata,
              }
            : item,
        ),
      );
    });
  }

  async function handleAddQuenchPhoto() {
    await reviewCapturedPhoto(`quench-${Date.now()}`, async (photo) => {
      const current = infoDraft.quench_photos ?? [];
      applyQuenchPhotos([
        ...current,
        {
          id: `quench-${Date.now()}`,
          photo_local_uri: photo.uri,
          photo_metadata: photo.metadata,
        },
      ]);
    });
  }

  async function handleQuenchVideo() {
    try {
      setCapturingKey("quench-video");
      const captured = await captureApplicationVideo({
        requireLocation: true,
        maxDurationSeconds: 90,
      });
      if (!captured) return;
      saveProcessDraft({
        quench_video_local_uri: captured.uri,
        quench_video_metadata: captured.metadata,
        quench_video_duration_seconds: captured.durationSeconds,
      });
    } catch (err) {
      if (err instanceof LocationUnavailableError) {
        Alert.alert("Location error", err.message);
        return;
      }
      Alert.alert(
        "Camera",
        err instanceof Error ? err.message : "Could not record the quench video.",
      );
    } finally {
      setCapturingKey(null);
    }
  }

  async function handleProcessPhoto(kind: "flame" | "volume" | "quench-start" | "quench-end") {
    await reviewCapturedPhoto(kind, async (photo) => {
      if (kind === "flame") {
        saveProcessDraft({
          flame_curtain_photo_local_uri: photo.uri,
          flame_curtain_photo_metadata: photo.metadata,
        });
      } else if (kind === "volume") {
        saveProcessDraft(
          {
            volume_level_photo_local_uri: photo.uri,
            volume_level_photo_metadata: photo.metadata,
            volume_level_photo_url: null,
          },
          "volume",
        );
      } else if (kind === "quench-start") {
        saveProcessDraft({
          quench_start_photo_local_uri: photo.uri,
          quench_start_photo_metadata: photo.metadata,
        });
      } else {
        saveProcessDraft({
          quench_end_photo_local_uri: photo.uri,
          quench_end_photo_metadata: photo.metadata,
        });
      }
    });
  }

  function handleRemoveProcessPhoto(kind: "flame" | "volume" | "quench-start" | "quench-end") {
    if (kind === "flame") {
      saveProcessDraft({
        flame_curtain_photo_local_uri: null,
        flame_curtain_photo_url: null,
        flame_curtain_photo_metadata: null,
        volume_level_photo_local_uri: null,
        volume_level_photo_url: null,
        volume_level_photo_metadata: null,
      });
    } else if (kind === "volume") {
      saveProcessDraft(
        {
          volume_level_photo_local_uri: null,
          volume_level_photo_url: null,
          volume_level_photo_metadata: null,
        },
        "volume",
      );
    } else if (kind === "quench-start") {
      saveProcessDraft({
        quench_start_photo_local_uri: null,
        quench_start_photo_url: null,
        quench_start_photo_metadata: null,
      });
    } else {
      saveProcessDraft({
        quench_end_photo_local_uri: null,
        quench_end_photo_url: null,
        quench_end_photo_metadata: null,
      });
    }
  }

  async function handleMoisturePhoto(index: number) {
    await reviewCapturedPhoto(`moisture-${index}`, async (photo) => {
      const next = [...moistureDraft];
      next[index] = {
        ...next[index],
        photo_local_uri: photo.uri,
        photo_metadata: photo.metadata,
      };
      moistureDraftRef.current = next;
      setMoistureDraft(next);
      queueAutoSave("moisture", { moisture_readings: next }, biomassLoads);
    });
  }

  async function handleStagePhoto(stage: PyrolysisStageKey) {
    await reviewCapturedPhoto(`stage-${stage}`, async (photo) => {
      const nextStagePhotos = {
        ...stagePhotos,
        [stage]: {
          local_uri: photo.uri,
          captured_at: photo.metadata.captured_at,
          metadata: photo.metadata,
        },
      };
      setStagePhotos(nextStagePhotos);
      queueAutoSave(stage, {
        stage_photos: nextStagePhotos,
      });
    });
  }

  async function handleLayerPhoto(index: number) {
    const load = biomassLoads[index];
    if (!load) return;
    await reviewCapturedPhoto(`biomass-${load.id}`, async (photo) => {
      const next = biomassLoads.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              photo_local_uri: photo.uri,
              photo_metadata: photo.metadata,
              captured_at: photo.metadata.captured_at,
            }
          : item,
      );
      setBiomassLoads(next);
      queueAutoSave("layers", { moisture_readings: moistureDraft }, next);
      if (index < next.length - 1) setExpandedLayerIndex(index + 1);
    });
  }

  function addMoistureReading() {
    const nextReadings = [
      ...moistureDraft,
      { reading: null, photo_local_uri: null, photo_url: null },
    ];
    moistureDraftRef.current = nextReadings;
    setMoistureDraft(nextReadings);
    setMoistureText({});
    setExpandedMoistureIndex(nextReadings.length - 1);
    queueAutoSave("moisture", { moisture_readings: nextReadings }, biomassLoads);
  }

  function removeMoistureReading(index: number) {
    const required = rainbowRequiredMoistureCount(infoDraft.feedstock_name);
    if (index < required) return;
    const nextReadings = moistureDraft.filter((_, itemIndex) => itemIndex !== index);
    moistureDraftRef.current = nextReadings;
    setMoistureDraft(nextReadings);
    setMoistureText({});
    queueAutoSave("moisture", { moisture_readings: nextReadings }, biomassLoads);
  }

  function addLayer() {
    const nextLoads = [
      ...biomassLoads,
      {
        id: generateId(),
        sequence: biomassLoads.length + 1,
        photo_local_uri: null,
        photo_url: null,
        note: "",
      },
    ];
    const hadLastLayer = Boolean(
      infoDraft.last_layer_confirmed ||
        infoDraft.flame_curtain_photo_local_uri ||
        infoDraft.flame_curtain_photo_url,
    );
    setBiomassLoads(nextLoads);
    setExpandedLayerIndex(nextLoads.length - 1);
    if (hadLastLayer) {
      const cleared = {
        ...infoDraft,
        last_layer_confirmed: false,
        flame_curtain_photo_local_uri: null,
        flame_curtain_photo_url: null,
        flame_curtain_photo_metadata: null,
        volume_level_photo_local_uri: null,
        volume_level_photo_url: null,
        volume_level_photo_metadata: null,
      };
      setInfoDraft(cleared);
      queueAutoSave("layers", { ...cleared, moisture_readings: moistureDraft }, nextLoads);
      Alert.alert(
        "Last layer cleared",
        "Photograph the flame curtain again after this new layer.",
      );
      return;
    }
    queueAutoSave("layers", { moisture_readings: moistureDraft }, nextLoads);
  }

  function removeLayer(index: number) {
    if (biomassLoads.length <= 1) return;
    const nextLoads = biomassLoads
      .filter((_, itemIndex) => itemIndex !== index)
      .map((load, itemIndex) => ({ ...load, sequence: itemIndex + 1 }));
    setBiomassLoads(nextLoads);
    setExpandedLayerIndex(Math.min(index, nextLoads.length - 1));
    queueAutoSave("layers", { moisture_readings: moistureDraft }, nextLoads);
  }

  function emptySampleQrSection(current: typeof sampleDraft): typeof sampleDraft {
    return {
      ...current,
      sample_qr_code: "",
      sample_id: "",
      sample_qr_photo_local_uri: null,
      sample_qr_photo_url: null,
      sample_qr_photo_metadata: null,
      sample_packet_photo_local_uri: null,
      sample_packet_photo_url: null,
      sample_packet_photo_metadata: null,
      sample_drum_photo_local_uri: null,
      sample_drum_photo_url: null,
      sample_drum_photo_metadata: null,
    };
  }

  async function resetSampleQrSection() {
    await persistSampleDraft(emptySampleQrSection(sampleDraftRef.current));
  }

  async function handleScanSampleQr() {
    try {
      const current = sampleDraftRef.current;
      const retaking = Boolean(
        current.sample_qr_code.trim() ||
          current.sample_qr_photo_local_uri ||
          current.sample_qr_photo_url,
      );
      if (retaking) {
        await resetSampleQrSection();
      }
      setCapturingKey("sample-qr");
      let code = "";
      const photo = await captureAndSaveFieldPhoto({
        inspectRaw: async (uri) => {
          const value = await readQrCodeFromPhoto(uri);
          if (!value) {
            throw new Error(
              "No QR code is in this photo. Hold the sticker on the packet steady and scan again.",
            );
          }
          code = value;
        },
      });
      if (!photo || !code) return;
      const next = {
        ...sampleDraftRef.current,
        sample_qr_code: code,
        sample_id: code,
        sample_qr_photo_local_uri: photo.uri,
        sample_qr_photo_url: null,
        sample_qr_photo_metadata: photo.metadata,
      };
      await persistSampleDraft(next);
      showQrScanned(code);
    } catch (err) {
      if (err instanceof LocationUnavailableError) {
        Alert.alert("Location error", err.message);
        return;
      }
      Alert.alert(
        "Sample QR",
        err instanceof Error ? err.message : "Could not read the sample QR.",
      );
    } finally {
      setCapturingKey(null);
    }
  }

  async function handleSamplePacketPhoto() {
    try {
      setCapturingKey("sample-packet");
      let packetCode = "";
      const photo = await captureAndSaveFieldPhoto({
        inspectRaw: async (uri) => {
          packetCode = (await readQrCodeFromPhoto(uri)) ?? "";
        },
      });
      if (!photo) return;
      const current = sampleDraftRef.current;
      const stored = current.sample_qr_code.trim();
      if (packetCode && stored && packetCode.toLowerCase() !== stored.toLowerCase()) {
        Alert.alert(
          "Different QR",
          `This packet shows ${packetCode}, but the stored sample ID is ${stored}. Scan the sticker on this packet again if the ID is wrong.`,
        );
      }
      const code = stored || packetCode;
      const next = {
        ...current,
        sample_qr_code: code,
        sample_id: code,
        sample_packet_photo_local_uri: photo.uri,
        sample_packet_photo_url: null,
        sample_packet_photo_metadata: photo.metadata,
      };
      await persistSampleDraft(next);
      if (packetCode && !stored) showQrScanned(packetCode);
    } catch (err) {
      if (err instanceof LocationUnavailableError) {
        Alert.alert("Location error", err.message);
        return;
      }
      Alert.alert(
        "Sample packet",
        err instanceof Error ? err.message : "Could not save the packet photo.",
      );
    } finally {
      setCapturingKey(null);
    }
  }

  async function handleSampleDrumPhoto() {
    await reviewCapturedPhoto("sample-drum", async (photo) => {
      const next = {
        ...sampleDraftRef.current,
        sample_drum_photo_local_uri: photo.uri,
        sample_drum_photo_url: null,
        sample_drum_photo_metadata: photo.metadata,
      };
      await persistSampleDraft(next);
    });
  }

  function handleRemoveFeedstockPhoto(kind: "feedstock" | "feedstock_size") {
    if (kind === "feedstock") {
      const nextInfo = {
        ...infoDraft,
        feedstock_photo_local_uri: null,
        feedstock_photo_url: null,
        feedstock_photo_metadata: null,
      };
      setInfoDraft(nextInfo);
      queueAutoSave("info", nextInfo);
    } else {
      const nextInfo = {
        ...infoDraft,
        feedstock_size_photo_local_uri: null,
        feedstock_size_photo_url: null,
        feedstock_size_photo_metadata: null,
      };
      setInfoDraft(nextInfo);
      queueAutoSave("info", nextInfo);
    }
  }

  function handleRemoveMoisturePhoto(index: number) {
    const next = [...moistureDraft];
    next[index] = {
      ...next[index],
      photo_local_uri: null,
      photo_url: null,
      photo_metadata: null,
    };
    moistureDraftRef.current = next;
    setMoistureDraft(next);
    queueAutoSave("moisture", { moisture_readings: next }, biomassLoads);
  }

  function handleRemoveStagePhoto(stage: PyrolysisStageKey) {
    const nextStagePhotos = {
      ...stagePhotos,
      [stage]: {
        local_uri: null,
        url: null,
        captured_at: null,
        metadata: null,
      },
    };
    setStagePhotos(nextStagePhotos);
    queueAutoSave(stage, {
      stage_photos: nextStagePhotos,
    });
  }

  function updateInfoDraft(patch: Partial<PyrolysisKontikkiData>) {
    if (submittedLockRef.current) return;
    setInfoDraft((prev) => {
      const next = { ...prev, ...patch };
      queueAutoSave("info", next);
      return next;
    });

    if (isRainbow && patch.feedstock_name !== undefined) {
      const nextReadings = fittedRainbowMoisture(moistureDraft, patch.feedstock_name);
      setMoistureDraft(nextReadings);
      queueAutoSave("moisture", { moisture_readings: nextReadings }, biomassLoads);
    }

  }

  function handleFeedstockChange(feedstockId: string) {
    const feedstock = feedstockOptions.find((item) => item.id === feedstockId);
    updateInfoDraft({
      feedstock_id: feedstockId || null,
      feedstock_name: feedstock ? feedstockOptionLabel(feedstock) : "",
    });
  }

  function sectionSavedAt(section: PyrolysisKontikkiWorkflowSection): string | null {
    if (!kontikki) return null;
    const payload = kontikki.payload ?? {};

    if (section === "info") return payload.info_saved_at ?? null;
    if (section === "moisture") return payload.moisture_saved_at ?? null;
    if (section === "yield") return payload.yield_saved_at ?? null;
    if (section === "sample") return payload.sample_saved_at ?? null;
    if (isPyrolysisStageKey(section)) {
      return normalizeStageSavedAt(payload.stage_saved_at)[section] ?? null;
    }
    return null;
  }

  if (loading || !kontikki) {
    return (
      <ScreenShell>
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      </ScreenShell>
    );
  }

  const flags = kontikkiFlags(kontikki);

  return (
    <ScreenShell>
      <ScreenHeader
        title={kontikkiCode ?? kontikki.kontikkiCode}
        subtitle={
          kontikki.submissionStatus === "submitted"
            ? "Submitted · cannot be changed"
            : `${progress}% complete for this kontikki`
        }
        onBack={() => navigation.goBack()}
      />

      <QrScannedNotice code={qrNotice} />
      <KeyboardSafeScroll
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
      >
        {kontikki.submissionStatus === "submitted" ? (
          <View style={styles.lockedBanner}>
            <Text style={styles.lockedBannerText}>
              This batch has been submitted and can no longer be changed.
            </Text>
          </View>
        ) : null}
        <View
          pointerEvents={kontikki.submissionStatus === "submitted" ? "none" : "auto"}
          style={styles.formLock}
          onLayout={(event) => {
            sectionHostOffset.current = event.nativeEvent.layout.y;
          }}
        >
        <View style={styles.metaCard}>
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Date & time</Text>
            <Text style={styles.metaValue}>
              {new Date(kontikki.createdAt).toLocaleString()}
            </Text>
          </View>
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Location</Text>
            {locationLoading && !infoDraft.location ? (
              <View style={styles.metaLocationLoading}>
                <ActivityIndicator size="small" color={colors.brunswick} />
                <Text style={styles.metaValue}>Fetching GPS…</Text>
              </View>
            ) : infoDraft.location ? (
              <View style={styles.metaLocationValue}>
                <Text style={styles.metaValue}>
                  {infoDraft.location.lat.toFixed(4)}, {infoDraft.location.lng.toFixed(4)}
                </Text>
                {infoDraft.location.address ? (
                  <Text style={styles.metaSubValue} numberOfLines={1}>
                    {infoDraft.location.address}
                  </Text>
                ) : null}
              </View>
            ) : (
              <TouchableOpacity
                onPress={() => {
                  setLocationLoading(true);
                  waitForLocation()
                    .then((location) => {
                      if (location) updateInfoDraft({ location });
                    })
                    .finally(() => setLocationLoading(false));
                }}
              >
                <Text style={styles.metaRetry}>Tap to fetch location</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {optionsLoading ? (
          <View style={styles.optionsLoading}>
            <ActivityIndicator size="small" color={colors.brunswick} />
            <Text style={styles.optionsLoadingText}>Loading feedstock list…</Text>
          </View>
        ) : null}

        {(isRainbow ? RAINBOW_KONTIKKI_SECTIONS : PYROLYSIS_KONTIKKI_SECTIONS).map((section) => {
          if (isRainbow && section === "yield" && !asksForFarmer) return null;
          const rainbowProof = draftProof(infoDraft);
          const rainbowContext = rainbowInput(infoDraft, moistureDraft);
          const completed = isRainbow
            ? isRainbowSectionCompleted(
                rainbowFlags(kontikki),
                biomassLoads,
                section as RainbowKontikkiWorkflowSection,
                rainbowProof,
                rainbowContext,
              )
            : isKontikkiWorkflowSectionCompleted(
                flags,
                kontikki.payload,
                section as PyrolysisKontikkiWorkflowSection,
              );
          const unlocked = isRainbow
            ? isRainbowSectionUnlocked(
                rainbowFlags(kontikki),
                section as RainbowKontikkiWorkflowSection,
                biomassLoads,
                rainbowProof,
                rainbowContext,
              )
            : isKontikkiWorkflowSectionUnlocked(
                flags,
                kontikki.payload,
                section as PyrolysisKontikkiWorkflowSection,
              );
          const savedAt =
            section === "layers" || section === "volume" || section === "quench"
              ? null
              : sectionSavedAt(section as PyrolysisKontikkiWorkflowSection);
          const title = isRainbow
            ? rainbowWorkflowSectionLabel(section as RainbowKontikkiWorkflowSection)
            : pyrolysisWorkflowSectionLabel(section as PyrolysisKontikkiWorkflowSection);
          const subtitle = isRainbow
            ? rainbowWorkflowSectionSubtitle(section as RainbowKontikkiWorkflowSection)
            : undefined;

          return (
            <View
              key={section}
              onLayout={(event) => {
                if (route.params?.openSection !== section) return;
                const y = sectionHostOffset.current + event.nativeEvent.layout.y;
                setTimeout(() => scrollRef.current?.scrollTo({ y, animated: false }), 60);
              }}
            >
            <PyrolysisCollapsibleSection
              title={title}
              subtitle={subtitle}
              expanded={expandedSection === section}
              unlocked={unlocked}
              completed={completed}
              savedLocally={completed}
              saving={savingSection === section}
              onToggle={() => {
                if (!unlocked) return;
                moistureHoldRef.current = true;
                setExpandedSection((current) => (current === section ? null : section));
              }}
            >
              {section === "info" ? (
                <View style={styles.form}>
                  <PyrolysisPhotoSlot
                    label="Kontikki photo"
                    required
                    localUri={infoDraft.kiln_photo_local_uri}
                    remoteUrl={infoDraft.kiln_photo_url}
                    metadata={infoDraft.kiln_photo_metadata}
                    capturing={capturingKey === "kiln"}
                    onCapture={() => void handleKilnPhoto()}
                    onRemove={handleRemoveKilnPhoto}
                  />
                  <FormInput
                    label="Batch number"
                    value={infoDraft.batch_number ?? ""}
                    onChangeText={(text) => updateInfoDraft({ batch_number: text })}
                  />
                  <FormInput
                    label="Feedstock quantity (kg)"
                    keyboardType="decimal-pad"
                    value={
                      infoDraft.feedstock_quantity != null
                        ? String(infoDraft.feedstock_quantity)
                        : ""
                    }
                    onChangeText={(text) =>
                      updateInfoDraft({
                        feedstock_quantity: text ? Number(text) : null,
                      })
                    }
                  />
                  <FormInput
                    label="Average feedstock size (cm)"
                    keyboardType="decimal-pad"
                    value={
                      infoDraft.avg_feedstock_size_cm != null
                        ? String(infoDraft.avg_feedstock_size_cm)
                        : ""
                    }
                    onChangeText={(text) =>
                      updateInfoDraft({
                        avg_feedstock_size_cm: text ? Number(text) : null,
                      })
                    }
                  />
                  {asksForFarmer ? (
                    <>
                      <FormPicker
                        label="Farmer *"
                        placeholder="Select the farmer"
                        value={infoDraft.source_farm_id ?? ""}
                        options={farmerNames.map((farmer) => ({
                          value: farmer.id,
                          label: farmer.village
                            ? `${farmer.farmer_name} · ${farmer.village}`
                            : farmer.farmer_name,
                        }))}
                        searchable
                        searchPlaceholder="Search farmer or village"
                        loading={farmersLoading && farmerNames.length === 0}
                        emptyText="No farmers are linked to your clusters."
                        onValueChange={(farmerId) => {
                          const farmer = farmerNames.find((item) => item.id === farmerId);
                          updateInfoDraft({
                            source_farm_id: farmerId || null,
                            source_farm_name: farmer?.farmer_name ?? null,
                            source_farm_field_id: null,
                            source_field_code: null,
                          });
                        }}
                      />
                      <FormPicker
                        label="Farm plot *"
                        placeholder="Select the farm plot"
                        value={infoDraft.source_farm_field_id ?? ""}
                        options={farmerFields.map((field) => ({
                          value: field.id,
                          label: field.field_code || "Farm plot",
                        }))}
                        searchable
                        searchPlaceholder="Search farm"
                        enabled={Boolean(infoDraft.source_farm_id)}
                        loading={fieldsLoading}
                        emptyText="This farmer has no mapped farm."
                        onValueChange={(fieldId) => {
                          const field = farmerFields.find((item) => item.id === fieldId);
                          updateInfoDraft({
                            source_farm_field_id: fieldId || null,
                            source_field_code: field?.field_code ?? null,
                          });
                        }}
                      />
                    </>
                  ) : null}
                  {isRainbow ? (
                    lockedFeedstock ? (
                      <View style={styles.fieldBlock}>
                        <Text style={styles.fieldLabel}>Feedstock</Text>
                        <Text style={styles.fieldValue}>{lockedFeedstock.feedstock_name}</Text>
                      </View>
                    ) : (
                      <Text style={styles.fieldHint}>
                        {optionsLoading
                          ? "Checking this kiln’s production batch…"
                          : "This kiln is not on a production batch, so it has no feedstock yet."}
                      </Text>
                    )
                  ) : (
                    <FormPicker
                      label="Feedstock type"
                      placeholder="Select feedstock"
                      value={infoDraft.feedstock_id ?? ""}
                      options={feedstockPickerOptions}
                      onValueChange={handleFeedstockChange}
                      enabled={!optionsLoading}
                    />
                  )}
                  {isRainbow ? (
                    <FormPicker
                      label="Feedstock class *"
                      placeholder="Woody or other"
                      value={infoDraft.feedstock_class ?? ""}
                      options={[
                        { value: "woody", label: "Woody" },
                        { value: "other", label: "Other or mixed" },
                      ]}
                      onValueChange={(value) =>
                        updateInfoDraft({
                          feedstock_class: value === "woody" || value === "other" ? value : null,
                        })
                      }
                    />
                  ) : null}

                  <PyrolysisPhotoSlot
                    label="Feedstock photo"
                    required
                    localUri={infoDraft.feedstock_photo_local_uri}
                    remoteUrl={infoDraft.feedstock_photo_url}
                    metadata={infoDraft.feedstock_photo_metadata}
                    capturing={capturingKey === "feedstock"}
                    onCapture={() => handleFeedstockPhoto("feedstock")}
                    onRemove={() => handleRemoveFeedstockPhoto("feedstock")}
                  />

                  <PyrolysisPhotoSlot
                    label="Feedstock size measurement photo"
                    localUri={infoDraft.feedstock_size_photo_local_uri}
                    remoteUrl={infoDraft.feedstock_size_photo_url}
                    metadata={infoDraft.feedstock_size_photo_metadata}
                    capturing={capturingKey === "feedstock_size"}
                    onCapture={() => handleFeedstockPhoto("feedstock_size")}
                    onRemove={() => handleRemoveFeedstockPhoto("feedstock_size")}
                  />

                  {infoDraft.location ? (
                    <Text style={styles.locationMeta}>
                      Location:{" "}
                      {infoDraft.location.address ??
                        `${infoDraft.location.lat.toFixed(6)}, ${infoDraft.location.lng.toFixed(6)}`}
                    </Text>
                  ) : null}

                  {savedAt ? (
                    <Text style={styles.savedAt}>
                      Last saved {savedAt.slice(0, 19).replace("T", " ")} IST
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {section === "moisture" ? (
                <View style={styles.form}>
                  <Text style={styles.pairHint}>
                    Take the photo first, then enter the reading. The row stays open while you
                    type. When the number is finished, the next reading opens. Tap a reading to
                    open or close it.
                    {isRainbow
                      ? ` Cotton needs at least ${RAINBOW_MOISTURE_READING_COUNT} and corn cobs at least ${RAINBOW_CORN_MOISTURE_READING_COUNT} for a 1,000-1,099 L kiln.`
                      : ""}
                  </Text>
                  {moistureDraft.map((reading, index) => {
                    const readingCompleted = isMoistureReadingCompleted(reading);
                    const readingUnlocked =
                      index === 0 || isMoistureReadingCompleted(moistureDraft[index - 1]);
                    const hasPhoto = Boolean(reading.photo_local_uri || reading.photo_url);
                    const hasReading = reading.reading != null && !Number.isNaN(reading.reading);
                    const anotherReadingLeft = moistureDraft.some(
                      (item, itemIndex) =>
                        itemIndex !== index && !isMoistureReadingCompleted(item),
                    );
                    return (
                      <PyrolysisCollapsibleSection
                        key={`moisture-${index}`}
                        title={`Moisture reading ${index + 1}`}
                        detail={hasReading ? `${reading.reading}%` : undefined}
                        expanded={expandedMoistureIndex === index}
                        unlocked={readingUnlocked}
                        completed={readingCompleted}
                        savedLocally={readingCompleted}
                        onToggle={() => {
                          if (!readingUnlocked) return;
                          moistureHoldRef.current = true;
                          setExpandedMoistureIndex((current) =>
                            current === index ? -1 : index,
                          );
                        }}
                      >
                        <View
                          style={styles.form}
                          onTouchStart={() => noteMoistureRowTouch(index)}
                        >
                        <PyrolysisPhotoSlot
                          label={isRainbow ? "Moisture photo, before loading" : "Moisture photo"}
                          required
                          localUri={reading.photo_local_uri}
                          remoteUrl={reading.photo_url}
                          metadata={reading.photo_metadata}
                          capturing={capturingKey === `moisture-${index}`}
                          onCapture={() => handleMoisturePhoto(index)}
                          onRemove={() => handleRemoveMoisturePhoto(index)}
                        />
                        {hasPhoto || hasReading ? (
                          <FormInput
                            label="Moisture value"
                            keyboardType="decimal-pad"
                            value={
                              moistureText[index] ??
                              (hasReading ? String(reading.reading) : "")
                            }
                            onFocus={() => {
                              moistureEditingRef.current = true;
                            }}
                            onBlur={() => releaseMoistureReading(index)}
                            onSubmitEditing={() => finishMoistureReading(index)}
                            onChangeText={(text) => {
                              const cleaned = text.replace(/[^0-9.]/g, "");
                              const parts = cleaned.split(".");
                              const normalized =
                                parts.length <= 1
                                  ? cleaned
                                  : `${parts[0]}.${parts.slice(1).join("")}`;
                              if (isMoistureAboveLimit(normalized)) {
                                Alert.alert(
                                  "Moisture not allowed",
                                  "Moisture more than 25 is not allowed.",
                                );
                                return;
                              }
                              setMoistureText((current) => ({
                                ...current,
                                [index]: normalized,
                              }));
                              const parsed =
                                normalized === "" || normalized === "."
                                  ? null
                                  : Number(normalized);
                              const next = [...moistureDraft];
                              next[index] = {
                                ...next[index],
                                reading: parsed != null && Number.isNaN(parsed) ? null : parsed,
                              };
                              moistureDraftRef.current = next;
                              setMoistureDraft(next);
                              queueAutoSave(
                                "moisture",
                                { moisture_readings: next },
                                biomassLoads,
                              );
                            }}
                          />
                        ) : (
                          <Text style={styles.pairHint}>
                            Take the photo, then write the moisture reading.
                          </Text>
                        )}
                        {readingCompleted ? (
                          <PrimaryButton
                            title={anotherReadingLeft ? "Next reading" : "Moisture done"}
                            variant="outline"
                            onPress={() => finishMoistureReading(index)}
                          />
                        ) : null}
                        {isRainbow &&
                        index >= rainbowRequiredMoistureCount(infoDraft.feedstock_name) ? (
                          <TouchableOpacity
                            onPress={() => removeMoistureReading(index)}
                            style={styles.metaRetryWrap}
                          >
                            <Text style={styles.metaRetry}>Remove this extra reading</Text>
                          </TouchableOpacity>
                        ) : null}
                        </View>
                      </PyrolysisCollapsibleSection>
                    );
                  })}
                  {isRainbow ? (
                    <TouchableOpacity onPress={addMoistureReading} style={styles.metaRetryWrap}>
                      <Text style={styles.metaRetry}>+ Add another moisture reading</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}

              {section === "layers" ? (
                <View style={styles.form}>
                  <Text style={styles.pairHint}>
                    Photograph each layer of biomass as it goes into the kiln.
                  </Text>
                  {biomassLoads.map((load, index) => {
                    const layerDone = Boolean(load.photo_local_uri || load.photo_url);
                    const layerUnlocked =
                      index === 0 ||
                      Boolean(
                        biomassLoads[index - 1]?.photo_local_uri ||
                          biomassLoads[index - 1]?.photo_url,
                      );
                    return (
                      <PyrolysisCollapsibleSection
                        key={`layer-${load.id}`}
                        title={`Layer ${index + 1}`}
                        expanded={expandedLayerIndex === index}
                        unlocked={layerUnlocked}
                        completed={layerDone}
                        savedLocally={layerDone}
                        onToggle={() => {
                          if (!layerUnlocked) return;
                          setExpandedLayerIndex(index);
                        }}
                      >
                        <PyrolysisPhotoSlot
                          label="Layer in the kiln"
                          required
                          localUri={load.photo_local_uri}
                          remoteUrl={load.photo_url}
                          metadata={load.photo_metadata}
                          capturing={capturingKey === `biomass-${load.id}`}
                          onCapture={() => handleLayerPhoto(index)}
                          onRemove={() => {
                            const next = biomassLoads.map((item, itemIndex) =>
                              itemIndex === index
                                ? {
                                    ...item,
                                    photo_local_uri: null,
                                    photo_url: null,
                                    photo_metadata: null,
                                  }
                                : item,
                            );
                            setBiomassLoads(next);
                            queueAutoSave("layers", { moisture_readings: moistureDraft }, next);
                          }}
                        />
                        {biomassLoads.length > 1 && !layerDone ? (
                          <TouchableOpacity
                            onPress={() => removeLayer(index)}
                            style={styles.metaRetryWrap}
                          >
                            <Text style={styles.metaRetry}>Remove this layer</Text>
                          </TouchableOpacity>
                        ) : null}
                      </PyrolysisCollapsibleSection>
                    );
                  })}
                  <TouchableOpacity onPress={addLayer} style={styles.metaRetryWrap}>
                    <Text style={styles.metaRetry}>+ Add another layer</Text>
                  </TouchableOpacity>
                  {biomassLoads.every((load) => Boolean(load.photo_local_uri || load.photo_url)) ? (
                    <TouchableOpacity
                      onPress={() =>
                        saveProcessDraft({
                          last_layer_confirmed: !infoDraft.last_layer_confirmed,
                        })
                      }
                      style={styles.metaRetryWrap}
                    >
                      <Text style={styles.metaRetry}>
                        {infoDraft.last_layer_confirmed
                          ? "Last layer recorded"
                          : "Mark the last layer"}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {infoDraft.last_layer_confirmed ? (
                    <PyrolysisPhotoSlot
                      label="Flame curtain after the last layer"
                      required
                      localUri={infoDraft.flame_curtain_photo_local_uri}
                      remoteUrl={infoDraft.flame_curtain_photo_url}
                      metadata={infoDraft.flame_curtain_photo_metadata}
                      capturing={capturingKey === "flame"}
                      onCapture={() => handleProcessPhoto("flame")}
                      onRemove={() => handleRemoveProcessPhoto("flame")}
                    />
                  ) : null}
                </View>
              ) : null}

              {section === "volume" ? (
                <View style={styles.form}>
                  <PyrolysisPhotoSlot
                    label="Biochar level in the kiln"
                    required
                    hint="This photo is the pile. Take it before any water, with the biochar surface against the kiln wall."
                    localUri={infoDraft.volume_level_photo_local_uri}
                    remoteUrl={infoDraft.volume_level_photo_url}
                    metadata={infoDraft.volume_level_photo_metadata}
                    capturing={capturingKey === "volume"}
                    onCapture={() => handleProcessPhoto("volume")}
                    onRemove={() => handleRemoveProcessPhoto("volume")}
                  />
                </View>
              ) : null}

              {section === "quench" ? (
                <View style={styles.form}>
                  <View style={styles.quenchModeRow}>
                    <TouchableOpacity
                      style={[
                        styles.quenchModeButton,
                        quenchMode === "photos" ? styles.quenchModeButtonOn : null,
                      ]}
                      onPress={() => setQuenchMode("photos")}
                    >
                      <Text style={styles.quenchModeText}>Quench photos</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.quenchModeButton,
                        quenchMode === "video" ? styles.quenchModeButtonOn : null,
                      ]}
                      onPress={() => setQuenchMode("video")}
                    >
                      <Text style={styles.quenchModeText}>Short video</Text>
                    </TouchableOpacity>
                  </View>
                  {quenchMode === "photos" ? (
                    <>
                      {(infoDraft.quench_photos ?? []).map((photo, index, list) => (
                        <PyrolysisPhotoSlot
                          key={photo.id}
                          label={
                            index === 0
                              ? "Quenching start"
                              : index === list.length - 1 && list.length > 1
                                ? "Quenching end"
                                : `Quenching photo ${index + 1}`
                          }
                          required={index === 0 || index === list.length - 1}
                          localUri={photo.photo_local_uri}
                          remoteUrl={photo.photo_url}
                          metadata={photo.photo_metadata}
                          capturing={capturingKey === photo.id}
                          onCapture={() => retakeQuenchPhoto(photo.id)}
                          onRemove={() =>
                            applyQuenchPhotos(list.filter((item) => item.id !== photo.id))
                          }
                        />
                      ))}
                      <TouchableOpacity onPress={handleAddQuenchPhoto} style={styles.metaRetryWrap}>
                        <Text style={styles.metaRetry}>
                          {(infoDraft.quench_photos ?? []).length === 0
                            ? "+ Photograph quenching start"
                            : "+ Add quench photo"}
                        </Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <TouchableOpacity onPress={handleQuenchVideo} style={styles.metaRetryWrap}>
                      <Text style={styles.metaRetry}>
                        {infoDraft.quench_video_local_uri || infoDraft.quench_video_url
                          ? "Retake quench video"
                          : "Record quench video"}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              ) : null}

              {isPyrolysisStageKey(section) ? (
                <View style={styles.form}>
                  <PyrolysisPhotoSlot
                    label={pyrolysisWorkflowSectionLabel(section)}
                    required
                    localUri={stagePhotos[section]?.local_uri}
                    remoteUrl={stagePhotos[section]?.url}
                    metadata={stagePhotos[section]?.metadata}
                    capturing={capturingKey === `stage-${section}`}
                    onCapture={() => handleStagePhoto(section)}
                    onRemove={() => handleRemoveStagePhoto(section)}
                  />

                  {savedAt ? (
                    <Text style={styles.savedAt}>
                      Last saved {savedAt.slice(0, 19).replace("T", " ")} IST
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {section === "yield" ? (
                <View style={styles.form}>
                  {asksForFarmer ? (
                    <PyrolysisPhotoSlot
                      label="Biochar poured on the ground"
                      required
                      hint="One photo of the biochar after it is poured on the ground."
                      localUri={yieldDraft.ground_pour_photo_local_uri}
                      remoteUrl={yieldDraft.ground_pour_photo_url}
                      metadata={yieldDraft.ground_pour_photo_metadata}
                      capturing={capturingKey === "ground-pour"}
                      onCapture={() => void handleGroundPourPhoto()}
                      onRemove={handleRemoveGroundPourPhoto}
                    />
                  ) : null}

                  {savedAt ? (
                    <Text style={styles.savedAt}>
                      Last saved {savedAt.slice(0, 19).replace("T", " ")} IST
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {section === "sample" ? (
                <View style={styles.form}>
                  <Text style={styles.sampleIntro}>
                    Stick a QR on the sample packet. Scan that sticker first. The code becomes the sample ID and cannot be typed.
                  </Text>
                  <PyrolysisPhotoSlot
                    label="QR on the packet"
                    required
                    hint="Photograph the QR. Scan again to clear this QR section and start over."
                    captureLabel="Scan sample QR"
                    retakeLabel="Scan again"
                    localUri={sampleDraft.sample_qr_photo_local_uri}
                    remoteUrl={sampleDraft.sample_qr_photo_url}
                    metadata={sampleDraft.sample_qr_photo_metadata}
                    capturing={capturingKey === "sample-qr"}
                    onCapture={() => void handleScanSampleQr()}
                    onRemove={() => {
                      void resetSampleQrSection();
                    }}
                  />
                  <View style={styles.sampleIdCard}>
                    <Text style={styles.sampleIdLabel}>Sample ID</Text>
                    <Text style={styles.sampleIdValue} selectable>
                      {sampleDraft.sample_qr_code || "Scan the QR to store the ID"}
                    </Text>
                  </View>
                  <PyrolysisPhotoSlot
                    label="QR and sample packet"
                    required
                    hint="The QR and the whole packet in one photo."
                    localUri={sampleDraft.sample_packet_photo_local_uri}
                    remoteUrl={sampleDraft.sample_packet_photo_url}
                    metadata={sampleDraft.sample_packet_photo_metadata}
                    capturing={capturingKey === "sample-packet"}
                    onCapture={() => void handleSamplePacketPhoto()}
                    onRemove={() => {
                      const next = {
                        ...sampleDraftRef.current,
                        sample_packet_photo_local_uri: null,
                        sample_packet_photo_url: null,
                        sample_packet_photo_metadata: null,
                      };
                      void persistSampleDraft(next);
                    }}
                  />
                  <PyrolysisPhotoSlot
                    label="Packet in the drum"
                    required
                    hint="The packet going into the drum where this run's samples are kept."
                    localUri={sampleDraft.sample_drum_photo_local_uri}
                    remoteUrl={sampleDraft.sample_drum_photo_url}
                    metadata={sampleDraft.sample_drum_photo_metadata}
                    capturing={capturingKey === "sample-drum"}
                    onCapture={() => void handleSampleDrumPhoto()}
                    onRemove={() => {
                      const next = {
                        ...sampleDraftRef.current,
                        sample_drum_photo_local_uri: null,
                        sample_drum_photo_url: null,
                        sample_drum_photo_metadata: null,
                      };
                      void persistSampleDraft(next);
                    }}
                  />
                  <FormInput
                    label="Comment"
                    value={yieldDraft.comment ?? ""}
                    placeholder="Optional note for this kiln run"
                    onChangeText={(text) => {
                      const next = { ...yieldDraft, comment: text, yield_percent: null };
                      setYieldDraft(next);
                      queueAutoSave("yield", next);
                    }}
                    multiline
                    onFocus={() => {
                      setTimeout(() => {
                        scrollRef.current?.scrollToEnd({ animated: true });
                      }, 250);
                    }}
                  />

                  {savedAt ? (
                    <Text style={styles.savedAt}>
                      Last saved {savedAt.slice(0, 19).replace("T", " ")} IST
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </PyrolysisCollapsibleSection>
            </View>
          );
        })}
        </View>
      </KeyboardSafeScroll>

      {kontikki.submissionStatus !== "submitted" ? (
        <View style={styles.footer}>
          <PrimaryButton
            title="Submit"
            onPress={handleSubmitSession}
            loading={submitting}
          />
        </View>
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  fieldBlock: { gap: spacing.xs },
  fieldLabel: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  fieldValue: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.text,
  },
  fieldHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.textSecondary,
  },
  scroll: { flex: 1 },
  formLock: { gap: spacing.sm },
  lockedBanner: {
    backgroundColor: colors.warningBg,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  lockedBannerText: {
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 18,
    color: colors.warning,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.white,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  metaCard: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.chartreuseMuted,
    padding: spacing.md,
    gap: spacing.xs,
  },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  metaLabel: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.brunswick,
    flexShrink: 0,
  },
  metaValue: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.brunswick,
    flexShrink: 1,
    textAlign: "right",
  },
  metaLocationValue: {
    flexShrink: 1,
    maxWidth: "62%",
    alignItems: "flex-end",
  },
  metaSubValue: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: "right",
  },
  metaLocationLoading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  metaRetry: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.brunswick,
    textDecorationLine: "underline",
  },
  metaRetryWrap: {
    minHeight: 48,
    justifyContent: "center",
    paddingVertical: spacing.sm,
  },
  quenchModeRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  quenchModeButton: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.white,
  },
  quenchModeButtonOn: {
    backgroundColor: colors.chalk,
    borderColor: colors.brunswick,
  },
  quenchModeText: {
    fontFamily: fonts.medium,
    fontSize: 16,
    color: colors.brunswick,
  },
  pairHint: {
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.textSecondary,
    lineHeight: 22,
  },
  optionsLoading: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  optionsLoadingText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textSecondary,
  },
  form: { gap: spacing.sm },
  locationMeta: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  savedAt: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  sampleIntro: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    lineHeight: 22,
    color: colors.text,
  },
  sampleIdCard: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  sampleIdLabel: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  sampleIdValue: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.text,
  },
});
