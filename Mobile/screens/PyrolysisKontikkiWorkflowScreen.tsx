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
  RAINBOW_MIN_LAYER_COUNT,
  feedstockOptionLabel,
  formatQuenchDuration,
  rainbowRequiredMoistureCount,
  emptyMoistureReadings,
  emptyRainbowMoistureReadings,
  isKontikkiWorkflowSectionCompleted,
  isKontikkiWorkflowSectionUnlocked,
  isPyrolysisStageKey,
  isRainbowInfoComplete,
  isRainbowSampleCollectionComplete,
  isRainbowSectionCompleted,
  isRainbowSectionUnlocked,
  resolveRainbowFeedstockClass,
  kontikkiWorkflowProgress,
  normalizeStagePhotos,
  normalizeStageSavedAt,
  pyrolysisWorkflowSectionLabel,
  rainbowKontikkiWorkflowProgress,
  rainbowWorkflowSectionLabel,
  sampleQrCodesMatch,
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
  type RainbowQuenchPhoto,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import SyncStatusBadge, { syncBadgeState } from "../components/SyncStatusBadge";
import FormInput from "../components/FormInput";
import FormPicker from "../components/FormPicker";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import PyrolysisCollapsibleSection from "../components/PyrolysisCollapsibleSection";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import { captureApplicationVideo, LocationUnavailableError } from "../services/fieldPhoto";
import {
  captureAndSaveFieldPhoto,
  captureRawFieldPhoto,
  saveCapturedFieldPhoto,
} from "../services/photoWatermark";
import {
  ALLOW_EDIT_SYNCED_KILN_RUNS,
  autoSaveKontikkiSectionLocal,
  getSessionKontikkis,
  isKilnRunLockedOnPhone,
  kontikkiAsksForFarmer,
  queueKilnRunSync,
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
import {
  isPyrolysisSessionSyncing,
  subscribeSyncEvents,
} from "../services/syncService";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import { readQrCodeFromPhoto } from "../utils/readQrCode";
import { persistPyrolysisPhoto } from "../utils/pyrolysisLocalPhotos";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";
import { useQrScanner } from "../hooks/useQrScanner";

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
  feedstockKg?: number | null,
): T[] {
  const required = rainbowRequiredMoistureCount(feedstockName, feedstockKg);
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
    biocharVolumeLiters: data.biochar_volume_liters ?? null,
    biocharMassKg: data.biochar_mass_kg ?? null,
    quenchStartPhoto:
      data.quench_start_photo_local_uri ||
      data.quench_start_photo_url ||
      first?.photo_local_uri ||
      first?.photo_url,
    quenchEndPhoto:
      data.quench_end_photo_local_uri ||
      data.quench_end_photo_url ||
      last?.photo_local_uri ||
      last?.photo_url,
    quenchVideo: data.quench_video_local_uri || data.quench_video_url,
    quenchPhotoCount: Math.max(
      photos.length,
      Number(
        Boolean(data.quench_start_photo_local_uri || data.quench_start_photo_url),
      ) + Number(Boolean(data.quench_end_photo_local_uri || data.quench_end_photo_url)),
    ),
  };
}

function quenchPhotoFilled(photo?: RainbowQuenchPhoto | null): boolean {
  return Boolean(photo?.photo_local_uri || photo?.photo_url);
}

function quenchStartSlot(data: PyrolysisKontikkiData): RainbowQuenchPhoto {
  if (data.quench_start_photo_local_uri || data.quench_start_photo_url) {
    return {
      id: "quench-start",
      photo_local_uri: data.quench_start_photo_local_uri,
      photo_url: data.quench_start_photo_url,
      photo_metadata: data.quench_start_photo_metadata,
    };
  }
  const first = (data.quench_photos ?? []).find(quenchPhotoFilled);
  return first ?? { id: "quench-start" };
}

function quenchEndSlot(data: PyrolysisKontikkiData): RainbowQuenchPhoto {
  if (data.quench_end_photo_local_uri || data.quench_end_photo_url) {
    return {
      id: "quench-end",
      photo_local_uri: data.quench_end_photo_local_uri,
      photo_url: data.quench_end_photo_url,
      photo_metadata: data.quench_end_photo_metadata,
    };
  }
  const filled = (data.quench_photos ?? []).filter(quenchPhotoFilled);
  return filled.length >= 2 ? filled[filled.length - 1] : { id: "quench-end" };
}

function rainbowInput(
  data: PyrolysisKontikkiData,
  readings: MoistureReading[],
  requireSourceFarm = false,
  sample?: {
    sample_qr_code?: string | null;
    sample_packet_photo_local_uri?: string | null;
    sample_packet_photo_url?: string | null;
  },
): RainbowSectionInput {
  const feedstockClass = resolveRainbowFeedstockClass(
    data.feedstock_class,
    data.feedstock_name,
  );
  return {
    readings,
    feedstockName: data.feedstock_name,
    feedstockClass,
    feedstockKg: data.feedstock_quantity,
    requireGroundPour: Boolean(data.source_farm_id),
    groundPourPhoto: Boolean(
      data.ground_pour_photo_local_uri || data.ground_pour_photo_url,
    ),
    infoComplete: isRainbowInfoComplete({
      batchNumber: data.batch_number,
      feedstockId: data.feedstock_id,
      feedstockName: data.feedstock_name,
      feedstockClass,
      feedstockPhoto: data.feedstock_photo_local_uri || data.feedstock_photo_url,
      feedstockQuantity: data.feedstock_quantity,
      kilnPhoto: data.kiln_photo_local_uri || data.kiln_photo_url,
      requireSourceFarm,
      sourceFarmId: data.source_farm_id,
      sourceFarmFieldId: data.source_farm_field_id,
    }),
    sampleComplete: isRainbowSampleCollectionComplete({
      sample_qr_code: sample?.sample_qr_code ?? data.sample_qr_code,
      sample_packet_photo_local_uri:
        sample?.sample_packet_photo_local_uri ?? data.sample_packet_photo_local_uri,
      sample_packet_photo_url:
        sample?.sample_packet_photo_url ?? data.sample_packet_photo_url,
    }),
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
    const input = rainbowInput(
      payload,
      payload.moisture_readings ?? [],
      Boolean(payload.source_farm_id || payload.source_farm_field_id),
    );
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

function workflowStepLabel(section: string) {
  switch (section) {
    case "info":
      return "Info";
    case "moisture":
      return "Moisture";
    case "layers":
      return "Layers";
    case "volume":
      return "Level";
    case "quench":
    case "quenching":
      return "Quenching";
    case "yield":
      return "Yield";
    case "sample":
      return "Sample";
    case "initial":
      return "Init";
    case "middle":
      return "Mid";
    case "final":
      return "Fin";
    default:
      return section;
  }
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
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedSection, setExpandedSection] = useState<
    PyrolysisKontikkiWorkflowSection | RainbowKontikkiWorkflowSection | null
  >("info");
  const [savingSection, setSavingSection] =
    useState<PyrolysisKontikkiWorkflowSection | RainbowKontikkiWorkflowSection | null>(null);
  const [capturingKey, setCapturingKey] = useState<string | null>(null);
  const { qrNotice, showQrScanned } = useQrScannedNotice();
  const { scanQr, scanner } = useQrScanner({
    title: "Scan the sample QR",
    hint: "Hold the sticker inside the frame. The ID is read as soon as the QR is clear.",
  });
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
  const infoDraftRef = useRef(infoDraft);
  infoDraftRef.current = infoDraft;
  const biomassLoadsRef = useRef(biomassLoads);
  biomassLoadsRef.current = biomassLoads;
  const yieldDraftRef = useRef(yieldDraft);
  yieldDraftRef.current = yieldDraft;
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
      const row = await loadKontikki();
      if (!row) {
        setLoadError("This kiln run is not on this phone.");
      } else {
        setLoadError(null);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Could not open this kiln run.",
      );
    } finally {
      setLoading(false);
    }
  }, [loadKontikki, sessionId, kontikkiRowId, navigation]);

  useEffect(() => {
    const unsubscribe = navigation.addListener("focus", loadData);
    const unsubscribeSync = subscribeSyncEvents((event) => {
      if (event.type === "pyrolysisSyncStart" && String(event.sessionId) === String(sessionId)) {
        setSyncing(true);
      }
      if (event.type === "pyrolysisSyncComplete" && String(event.sessionId) === String(sessionId)) {
        setSyncing(false);
        void loadData();
      }
      if (event.type === "syncEnd") {
        void loadData();
      }
    });
    return () => {
      unsubscribe();
      unsubscribeSync();
    };
  }, [navigation, loadData, sessionId]);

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
        const assignedClass = resolveRainbowFeedstockClass(
          assigned.feedstock_class,
          assigned.feedstock_name,
        );
        setInfoDraft((prev) => {
          const nextClass = assignedClass ?? prev.feedstock_class;
          if (
            prev.feedstock_id === assigned.feedstock_id &&
            prev.feedstock_name === assigned.feedstock_name &&
            prev.feedstock_class === nextClass
          ) {
            return prev;
          }
          const next = {
            ...prev,
            feedstock_id: assigned.feedstock_id,
            feedstock_name: assigned.feedstock_name,
            feedstock_class: nextClass,
          };
          if (!submittedLockRef.current && draftLoadedFor.current === kontikkiRowId) {
            void saveRainbowInfoLocal(kontikkiRowId, next).catch(() => undefined);
          }
          return next;
        });
      } catch {
        if (!cancelled) {
          const fallbackName = infoDraftRef.current.feedstock_name;
          const fallbackId = infoDraftRef.current.feedstock_id;
          if (fallbackId || fallbackName?.trim()) {
            const fallback: KilnFeedstock = {
              production_batch_id: "",
              batch_code: "",
              feedstock_id: fallbackId ?? "",
              feedstock_name: fallbackName ?? "",
              feedstock_class: resolveRainbowFeedstockClass(
                infoDraftRef.current.feedstock_class,
                fallbackName,
              ),
            };
            lockedFeedstockRef.current = fallback;
            setLockedFeedstock(fallback);
          } else {
            setLockedFeedstock(null);
            lockedFeedstockRef.current = null;
          }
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
  }, [kontikki?.kontikkiId, kontikki?.standard, kontikkiRowId]);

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
      feedstock_class:
        kontikki.standard === "rainbow"
          ? resolveRainbowFeedstockClass(
              lockedFeedstockRef.current?.feedstock_class ?? payload.feedstock_class,
              lockedFeedstockRef.current?.feedstock_name ?? payload.feedstock_name,
            )
          : payload.feedstock_class ?? null,
      last_layer_confirmed: Boolean(payload.last_layer_confirmed),
      flame_curtain_photo_local_uri: payload.flame_curtain_photo_local_uri ?? null,
      flame_curtain_photo_url: payload.flame_curtain_photo_url ?? null,
      flame_curtain_photo_metadata: payload.flame_curtain_photo_metadata ?? null,
      volume_level_photo_local_uri: payload.volume_level_photo_local_uri ?? null,
      volume_level_photo_url: payload.volume_level_photo_url ?? null,
      volume_level_photo_metadata: payload.volume_level_photo_metadata ?? null,
      volume_percent: payload.volume_percent ?? null,
      biochar_volume_liters: payload.biochar_volume_liters ?? null,
      biochar_mass_kg: payload.biochar_mass_kg ?? null,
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
        ? fittedRainbowMoisture(
            storedMoisture,
            payload.feedstock_name,
            payload.feedstock_quantity,
          )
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
        ? fitLayerLoads(
            kontikki.biomassLoads ?? [],
            Math.max(kontikki.biomassLoads?.length ?? 0, RAINBOW_MIN_LAYER_COUNT),
          )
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
    if (
      kontikki.standard === "rainbow" &&
      !lockedFeedstockRef.current &&
      (payload.feedstock_id || payload.feedstock_name?.trim())
    ) {
      const fallback: KilnFeedstock = {
        production_batch_id: "",
        batch_code: "",
        feedstock_id: payload.feedstock_id ?? "",
        feedstock_name: payload.feedstock_name ?? "",
        feedstock_class: resolveRainbowFeedstockClass(
          payload.feedstock_class,
          payload.feedstock_name,
        ),
      };
      lockedFeedstockRef.current = fallback;
      setLockedFeedstock(fallback);
    }
    const lockedClass = resolveRainbowFeedstockClass(
      lockedFeedstockRef.current?.feedstock_class,
      lockedFeedstockRef.current?.feedstock_name ?? payload.feedstock_name,
    );
    if (
      kontikki.standard === "rainbow" &&
      (lockedClass === "woody" || lockedClass === "other") &&
      payload.feedstock_class !== lockedClass &&
      !submittedLockRef.current
    ) {
      void saveRainbowInfoLocal(kontikki.id, {
        ...payload,
        feedstock_id: lockedFeedstockRef.current?.feedstock_id ?? payload.feedstock_id,
        feedstock_name: lockedFeedstockRef.current?.feedstock_name ?? payload.feedstock_name,
        feedstock_class: lockedClass,
      }).catch(() => undefined);
    }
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
    if (
      isKilnRunLockedOnPhone(kontikki.submissionStatus, kontikki.uploadStatus)
    ) {
      return;
    }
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
        label: item.cluster?.name
          ? `${feedstockOptionLabel(item)} (${item.cluster.name})`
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
        rainbowInput(infoDraft, moistureDraft, asksForFarmer, sampleDraft),
        { ...infoDraft, ...sampleDraft, moisture_readings: moistureDraft },
      );
    }
    return kontikkiWorkflowProgress(kontikkiFlags(kontikki), {
      ...kontikki.payload,
      ...infoDraft,
      ...sampleDraft,
      moisture_readings: moistureDraft,
    });
  }, [kontikki, biomassLoads, infoDraft, moistureDraft, sampleDraft]);

  submittedLockRef.current =
    isKilnRunLockedOnPhone(kontikki?.submissionStatus, kontikki?.uploadStatus);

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
            if (section === "info") {
              await saveRainbowInfoLocal(kontikkiRowId, {
                ...infoDraftRef.current,
                ...payload,
              });
            } else if (
              section === "moisture" ||
              section === "layers" ||
              section === "volume" ||
              section === "quench"
            ) {
              const readings = payload.moisture_readings ?? moistureDraftRef.current;
              await saveRainbowMoistureLocal(kontikkiRowId, readings);
              await saveRainbowBiomassLoadsLocal(
                kontikkiRowId,
                loads ?? biomassLoadsRef.current,
                {
                  ...infoDraftRef.current,
                  ...payload,
                  moisture_readings: readings,
                },
              );
            } else if (section === "yield") {
              await saveRainbowYieldLocal(kontikkiRowId, {
                ...yieldDraftRef.current,
                ...payload,
              });
            } else if (section === "sample") {
              await saveRainbowSampleLocal(kontikkiRowId, {
                ...sampleDraftRef.current,
                ...payload,
              });
            }
          } else if (!isRainbow) {
            await autoSaveKontikkiSectionLocal(
              sessionId,
              kontikkiRowId,
              section as PyrolysisKontikkiWorkflowSection,
              payload,
            );
          }
          const refreshed = await loadKontikki();
          if (
            refreshed?.submissionStatus === "submitted" &&
            !isKilnRunLockedOnPhone(refreshed.submissionStatus, refreshed.uploadStatus)
          ) {
            await queueKilnRunSync(sessionId);
          }
          if (refreshed) {
            if (refreshed.standard === "rainbow") {
              const flags = rainbowFlags(refreshed);
              const refreshedPayload = refreshed.payload ?? {};
              const refreshedLoads = refreshed.biomassLoads ?? [];
              const proof = draftProof(refreshedPayload);
              const input = rainbowInput(
                refreshedPayload,
                refreshedPayload.moisture_readings ?? [],
                asksForFarmer,
              );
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
            } else if (!isRainbow) {
              const flags = kontikkiFlags(refreshed);
              const completed = isKontikkiWorkflowSectionCompleted(
                flags,
                refreshed.payload,
                section as PyrolysisKontikkiWorkflowSection,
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
        ...infoDraftRef.current,
        kiln_photo_local_uri: photo.uri,
        kiln_photo_metadata: photo.metadata,
      };
      infoDraftRef.current = nextInfo;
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

  async function handleFeedstockPhoto() {
    await reviewCapturedPhoto("feedstock", async (photo) => {
      const nextInfo = {
        ...infoDraftRef.current,
        feedstock_photo_local_uri: photo.uri,
        feedstock_photo_metadata: photo.metadata,
        location:
          photo.metadata.latitude || photo.metadata.longitude
            ? {
                lat: photo.metadata.latitude,
                lng: photo.metadata.longitude,
                address: photo.metadata.address ?? undefined,
              }
            : infoDraftRef.current.location,
      };
      infoDraftRef.current = nextInfo;
      setInfoDraft(nextInfo);
      queueAutoSave("info", nextInfo);
    });
  }

  function saveProcessDraft(
    patch: Partial<PyrolysisKontikkiData>,
    section: "layers" | "volume" | "quench" = "layers",
  ) {
    setInfoDraft((prev) => {
      const next = { ...prev, ...patch };
      infoDraftRef.current = next;
      queueAutoSave(section, next, biomassLoadsRef.current);
      return next;
    });
  }

  function saveQuenchSlots(
    start: RainbowQuenchPhoto | null,
    end: RainbowQuenchPhoto | null,
  ) {
    const photos = [start, end].filter((photo) => quenchPhotoFilled(photo)) as RainbowQuenchPhoto[];
    saveProcessDraft(
      {
        quench_photos: photos,
        quench_start_photo_local_uri: start?.photo_local_uri ?? null,
        quench_start_photo_url: start?.photo_url ?? null,
        quench_start_photo_metadata: start?.photo_metadata ?? null,
        quench_end_photo_local_uri: end?.photo_local_uri ?? null,
        quench_end_photo_url: end?.photo_url ?? null,
        quench_end_photo_metadata: end?.photo_metadata ?? null,
      },
      "quench",
    );
  }

  async function handleQuenchSlotPhoto(slot: "start" | "end") {
    await reviewCapturedPhoto(`quench-${slot}`, async (photo) => {
      const next: RainbowQuenchPhoto = {
        id: slot === "start" ? "quench-start" : "quench-end",
        photo_local_uri: photo.uri,
        photo_url: null,
        photo_metadata: photo.metadata,
      };
      const start = slot === "start" ? next : quenchStartSlot(infoDraft);
      const end = slot === "end" ? next : quenchEndSlot(infoDraft);
      saveQuenchSlots(
        quenchPhotoFilled(start) ? start : null,
        quenchPhotoFilled(end) ? end : null,
      );
    });
  }

  function handleRemoveQuenchSlot(slot: "start" | "end") {
    const start = slot === "start" ? null : quenchStartSlot(infoDraft);
    const end = slot === "end" ? null : quenchEndSlot(infoDraft);
    saveQuenchSlots(
      quenchPhotoFilled(start) ? start : null,
      quenchPhotoFilled(end) ? end : null,
    );
  }

  function handleRemoveQuenchVideo() {
    saveProcessDraft(
      {
        quench_video_local_uri: null,
        quench_video_url: null,
        quench_video_metadata: null,
        quench_video_duration_seconds: null,
      },
      "quench",
    );
  }

  async function handleQuenchVideo() {
    try {
      setCapturingKey("quench-video");
      const captured = await captureApplicationVideo({
        requireLocation: true,
        maxDurationSeconds: 90,
      });
      if (!captured) return;
      saveProcessDraft(
        {
          quench_video_local_uri: captured.uri,
          quench_video_metadata: captured.metadata,
          quench_video_duration_seconds: captured.durationSeconds,
        },
        "quench",
      );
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
      const next = [...moistureDraftRef.current];
      next[index] = {
        ...next[index],
        photo_local_uri: photo.uri,
        photo_metadata: photo.metadata,
      };
      moistureDraftRef.current = next;
      setMoistureDraft(next);
      queueAutoSave("moisture", { moisture_readings: next }, biomassLoadsRef.current);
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
    const required = rainbowRequiredMoistureCount(
      infoDraft.feedstock_name,
      infoDraft.feedstock_quantity,
    );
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
    const hadFlameCurtain = Boolean(
      infoDraft.flame_curtain_photo_local_uri || infoDraft.flame_curtain_photo_url,
    );
    setBiomassLoads(nextLoads);
    setExpandedLayerIndex(nextLoads.length - 1);
    if (hadFlameCurtain) {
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
        "Flame curtain cleared",
        "Photograph the flame curtain again after this new layer.",
      );
      return;
    }
    queueAutoSave("layers", { moisture_readings: moistureDraft }, nextLoads);
  }

  function removeLayer(index: number) {
    if (biomassLoads.length <= RAINBOW_MIN_LAYER_COUNT) return;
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
      setCapturingKey("sample-qr");
      const code = await scanQr();
      if (!code) {
        return;
      }
      const previousCode = sampleDraftRef.current.sample_qr_code.trim();
      await persistSampleDraft({
        ...sampleDraftRef.current,
        sample_qr_code: code,
        sample_id: code,
        ...(previousCode && previousCode !== code
          ? {
              sample_packet_photo_local_uri: null,
              sample_packet_photo_url: null,
              sample_packet_photo_metadata: null,
            }
          : {}),
      });
    } catch (err) {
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
      const raw = await captureRawFieldPhoto({ includeBase64: true });
      if (!raw) return;
      const packetCode = (await readQrCodeFromPhoto(raw.uri, raw.base64)) ?? "";
      const current = sampleDraftRef.current;
      const stored = current.sample_qr_code.trim();
      if (packetCode && stored && !sampleQrCodesMatch(packetCode, stored)) {
        Alert.alert(
          "Different QR",
          `This packet shows ${packetCode}, but the stored sample ID is ${stored}. Scan the sticker on this packet again if the ID is wrong.`,
        );
      }
      const code = stored || packetCode;
      let photoUri = raw.uri;
      let photoMetadata: FieldPhotoMetadata | null = null;
      try {
        const photo = await saveCapturedFieldPhoto(raw.uri, { exif: raw.exif });
        photoUri = photo.uri;
        photoMetadata = photo.metadata;
      } catch (photoErr) {
        photoUri = await persistPyrolysisPhoto(raw.uri);
        if (photoErr instanceof LocationUnavailableError) {
          Alert.alert(
            "Sample photo saved",
            `${photoErr.message} The photo is stored on this phone.`,
          );
        }
      }
      const next = {
        ...current,
        sample_qr_code: code,
        sample_id: code,
        sample_packet_photo_local_uri: photoUri,
        sample_packet_photo_url: null,
        sample_packet_photo_metadata: photoMetadata,
      };
      await persistSampleDraft(next);
      if (packetCode && !stored) showQrScanned(packetCode);
    } catch (err) {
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

  function handleRemoveFeedstockPhoto() {
    const nextInfo = {
      ...infoDraft,
      feedstock_photo_local_uri: null,
      feedstock_photo_url: null,
      feedstock_photo_metadata: null,
    };
    setInfoDraft(nextInfo);
    queueAutoSave("info", nextInfo);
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
      infoDraftRef.current = next;
      queueAutoSave("info", next);
      return next;
    });

    if (
      isRainbow &&
      (patch.feedstock_name !== undefined || patch.feedstock_quantity !== undefined)
    ) {
      const nextName = patch.feedstock_name ?? infoDraft.feedstock_name;
      const nextKg =
        patch.feedstock_quantity !== undefined
          ? patch.feedstock_quantity
          : infoDraft.feedstock_quantity;
      const nextReadings = fittedRainbowMoisture(moistureDraft, nextName, nextKg);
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

  if (loading) {
    return (
      <ScreenShell style={styles.shell}>
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      </ScreenShell>
    );
  }

  if (!kontikki) {
    return (
      <ScreenShell style={styles.shell}>
        <ScreenHeader
          title={kontikkiCode ?? "Kiln run"}
          onBack={() => navigation.goBack()}
        />
        <View style={styles.centered}>
          <Text style={styles.loadError}>
            {loadError ?? "This kiln run is not on this phone."}
          </Text>
          <PrimaryButton title="Try again" onPress={() => void loadData()} />
        </View>
      </ScreenShell>
    );
  }

  const flags = kontikkiFlags(kontikki);
  const rainbowProof = draftProof(infoDraft);
  const rainbowContext = rainbowInput(infoDraft, moistureDraft, asksForFarmer, sampleDraft);
  const livePayload = {
    ...kontikki.payload,
    ...infoDraft,
    ...sampleDraft,
    moisture_readings: moistureDraft,
  };
  const visibleSections = (
    isRainbow ? RAINBOW_KONTIKKI_SECTIONS : PYROLYSIS_KONTIKKI_SECTIONS
  ).filter((section) => !(isRainbow && section === "yield" && !asksForFarmer));
  const completedSectionCount = visibleSections.filter((section) =>
    isRainbow
      ? isRainbowSectionCompleted(
          rainbowFlags(kontikki),
          biomassLoads,
          section as RainbowKontikkiWorkflowSection,
          rainbowProof,
          rainbowContext,
        )
      : isKontikkiWorkflowSectionCompleted(
          flags,
          livePayload,
          section as PyrolysisKontikkiWorkflowSection,
        ),
  ).length;

  return (
    <ScreenShell style={styles.shell}>
      <ScreenHeader
        title={kontikkiCode ?? kontikki.kontikkiCode}
        subtitle={
          kontikki.submissionStatus === "submitted"
            ? isKilnRunLockedOnPhone(kontikki.submissionStatus, kontikki.uploadStatus)
              ? "Submitted · cannot be changed"
              : "Submitted · retake any missing photo, then Retry"
            : `${progress}% complete for this kontikki`
        }
        onBack={() => navigation.goBack()}
      />

      <View style={styles.stepBar}>
        <Text style={styles.stepBarMeta}>
          {completedSectionCount} of {visibleSections.length} sections done
        </Text>
        {[visibleSections.slice(0, 3), visibleSections.slice(3, 6), visibleSections.slice(6)]
          .filter((row) => row.length > 0)
          .map((row, rowIndex) => (
            <View key={`step-row-${rowIndex}`} style={styles.stepRow}>
              {row.map((section) => {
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
                      livePayload,
                      section as PyrolysisKontikkiWorkflowSection,
                    );
                const active = expandedSection === section;
                return (
                  <TouchableOpacity
                    key={section}
                    style={[
                      styles.stepChip,
                      completed && styles.stepChipDone,
                      active && !completed && styles.stepChipActive,
                      active && completed && styles.stepChipDoneActive,
                    ]}
                    onPress={() => {
                      moistureHoldRef.current = true;
                      setExpandedSection(section);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`${workflowStepLabel(section)}${completed ? ", done" : ""}`}
                  >
                    <Text
                      style={[
                        styles.stepChipText,
                        completed && styles.stepChipTextDone,
                        active && !completed && styles.stepChipTextActive,
                        active && completed && styles.stepChipTextDone,
                      ]}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                      numberOfLines={1}
                    >
                      {workflowStepLabel(section)}
                      {completed ? " ✓" : ""}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              {row.length < 3
                ? Array.from({ length: 3 - row.length }).map((_, padIndex) => (
                    <View key={`step-pad-${rowIndex}-${padIndex}`} style={styles.stepChipPad} />
                  ))
                : null}
            </View>
          ))}
      </View>

      <QrScannedNotice code={qrNotice} />
      {scanner}
      <KeyboardSafeScroll
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
      >
        {kontikki.submissionStatus === "submitted" ? (
          <View style={styles.lockedBanner}>
            <SyncStatusBadge
              state={syncBadgeState({
                submitted: true,
                uploadStatus: kontikki.uploadStatus,
                syncing: syncing || isPyrolysisSessionSyncing(sessionId),
              })}
            />
            <Text style={styles.lockedBannerText}>
              {isKilnRunLockedOnPhone(kontikki.submissionStatus, kontikki.uploadStatus)
                ? "Submitted"
                : "Sync failed · retake missing photos"}
            </Text>
          </View>
        ) : null}
        <View
          pointerEvents={
            isKilnRunLockedOnPhone(kontikki.submissionStatus, kontikki.uploadStatus)
              ? "none"
              : "auto"
          }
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
          const rainbowContext = rainbowInput(infoDraft, moistureDraft, asksForFarmer, sampleDraft);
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
                livePayload,
                section as PyrolysisKontikkiWorkflowSection,
              );
          const unlocked = true;
          const savedAt =
            section === "layers" || section === "volume" || section === "quench"
              ? null
              : sectionSavedAt(section as PyrolysisKontikkiWorkflowSection);
          const title = isRainbow
            ? rainbowWorkflowSectionLabel(section as RainbowKontikkiWorkflowSection)
            : pyrolysisWorkflowSectionLabel(section as PyrolysisKontikkiWorkflowSection);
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
                  <PyrolysisPhotoSlot
                    label="Feedstock photo"
                    required
                    localUri={infoDraft.feedstock_photo_local_uri}
                    remoteUrl={infoDraft.feedstock_photo_url}
                    metadata={infoDraft.feedstock_photo_metadata}
                    capturing={capturingKey === "feedstock"}
                    onCapture={() => handleFeedstockPhoto()}
                    onRemove={() => handleRemoveFeedstockPhoto()}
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
                  {moistureDraft.map((reading, index) => {
                    const readingCompleted = isMoistureReadingCompleted(reading);
                    const readingUnlocked = true;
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
                              const next = [...moistureDraftRef.current];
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
                        ) : null}
                        {readingCompleted ? (
                          <PrimaryButton
                            title={anotherReadingLeft ? "Next reading" : "Moisture done"}
                            variant="outline"
                            onPress={() => finishMoistureReading(index)}
                          />
                        ) : null}
                        {isRainbow &&
                        index >=
                        rainbowRequiredMoistureCount(
                          infoDraft.feedstock_name,
                          infoDraft.feedstock_quantity,
                        ) ? (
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
                  {biomassLoads.map((load, index) => {
                    const layerDone = Boolean(load.photo_local_uri || load.photo_url);
                    const layerUnlocked = true;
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
                        {biomassLoads.length > RAINBOW_MIN_LAYER_COUNT && !layerDone ? (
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
                  {biomassLoads.length >= RAINBOW_MIN_LAYER_COUNT &&
                  biomassLoads.every((load) => Boolean(load.photo_local_uri || load.photo_url)) ? (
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
                  <View style={styles.quenchModeList}>
                    <TouchableOpacity
                      style={[
                        styles.quenchModeButton,
                        quenchMode === "photos" ? styles.quenchModeButtonOn : null,
                      ]}
                      onPress={() => setQuenchMode("photos")}
                    >
                      <View style={styles.quenchModeCopy}>
                        <Text
                          style={[
                            styles.quenchModeText,
                            quenchMode === "photos" ? styles.quenchModeTextOn : null,
                          ]}
                        >
                          Photos
                        </Text>
                        <Text style={styles.quenchModeHint}>Start and end of quenching</Text>
                      </View>
                      {quenchMode === "photos" ? (
                        <Text style={styles.quenchModeMark}>Selected</Text>
                      ) : null}
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.quenchModeButton,
                        quenchMode === "video" ? styles.quenchModeButtonOn : null,
                      ]}
                      onPress={() => setQuenchMode("video")}
                    >
                      <View style={styles.quenchModeCopy}>
                        <Text
                          style={[
                            styles.quenchModeText,
                            quenchMode === "video" ? styles.quenchModeTextOn : null,
                          ]}
                        >
                          Video
                        </Text>
                        <Text style={styles.quenchModeHint}>One recording of quenching</Text>
                      </View>
                      {quenchMode === "video" ? (
                        <Text style={styles.quenchModeMark}>Selected</Text>
                      ) : null}
                    </TouchableOpacity>
                  </View>
                  {quenchMode === "photos" ? (
                    <>
                      <PyrolysisPhotoSlot
                        label="Quenching start"
                        required
                        localUri={quenchStartSlot(infoDraft).photo_local_uri}
                        remoteUrl={quenchStartSlot(infoDraft).photo_url}
                        metadata={quenchStartSlot(infoDraft).photo_metadata}
                        capturing={capturingKey === "quench-start"}
                        onCapture={() => void handleQuenchSlotPhoto("start")}
                        onRemove={() => handleRemoveQuenchSlot("start")}
                      />
                      <PyrolysisPhotoSlot
                        label="Quenching end"
                        required
                        localUri={quenchEndSlot(infoDraft).photo_local_uri}
                        remoteUrl={quenchEndSlot(infoDraft).photo_url}
                        metadata={quenchEndSlot(infoDraft).photo_metadata}
                        capturing={capturingKey === "quench-end"}
                        onCapture={() => void handleQuenchSlotPhoto("end")}
                        onRemove={() => handleRemoveQuenchSlot("end")}
                      />
                    </>
                  ) : (
                    <View style={styles.quenchVideoCard}>
                      <Text style={styles.quenchVideoTitle}>Quench video</Text>
                      {infoDraft.quench_video_local_uri || infoDraft.quench_video_url ? (
                        <Text style={styles.quenchVideoMeta}>
                          {formatQuenchDuration(infoDraft.quench_video_duration_seconds) ??
                            "Video saved"}
                        </Text>
                      ) : null}
                      <PrimaryButton
                        title={
                          capturingKey === "quench-video"
                            ? "Recording…"
                            : infoDraft.quench_video_local_uri || infoDraft.quench_video_url
                              ? "Retake video"
                              : "Record video"
                        }
                        onPress={() => void handleQuenchVideo()}
                        disabled={capturingKey === "quench-video"}
                      />
                      {infoDraft.quench_video_local_uri || infoDraft.quench_video_url ? (
                        <PrimaryButton
                          title="Remove video"
                          variant="outline"
                          onPress={handleRemoveQuenchVideo}
                        />
                      ) : null}
                    </View>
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
                  <View style={styles.sampleIdCard}>
                    <Text style={styles.sampleIdLabel}>1. ID from QR code</Text>
                    <Text style={styles.sampleIdValue} selectable>
                      {capturingKey === "sample-qr"
                        ? "Point the camera at the QR"
                        : sampleDraft.sample_qr_code || "Scan the QR to store the ID"}
                    </Text>
                    <View style={styles.sampleIdAction}>
                      <PrimaryButton
                        title={
                          capturingKey === "sample-qr"
                            ? "Scanning…"
                            : sampleDraft.sample_qr_code
                              ? "Scan again"
                              : "Scan QR"
                        }
                        onPress={() => void handleScanSampleQr()}
                        disabled={capturingKey === "sample-qr"}
                      />
                    </View>
                  </View>
                  <PyrolysisPhotoSlot
                    label="2. Photo of the sample with the QR"
                    required
                    readOnly={false}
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

      {kontikki.submissionStatus === "submitted" &&
      !isKilnRunLockedOnPhone(kontikki.submissionStatus, kontikki.uploadStatus) ? (
        <View style={styles.footer}>
          <Text style={styles.footerHint}>
            This run is submitted but not synced. Retake any missing photo, then go back and tap Retry.
          </Text>
        </View>
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  shell: { backgroundColor: colors.chalk },
  stepBar: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
    gap: spacing.xs,
  },
  stepBarMeta: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  stepRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  stepChipPad: {
    flex: 1,
  },
  stepChip: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
  },
  stepChipDone: {
    backgroundColor: colors.chartreuse,
    borderColor: colors.chartreuse,
  },
  stepChipActive: {
    borderColor: colors.brunswick,
    backgroundColor: colors.brunswick,
  },
  stepChipDoneActive: {
    backgroundColor: colors.chartreuse,
    borderColor: colors.brunswick,
    borderWidth: 2,
  },
  stepChipText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.brunswick,
    textAlign: "center",
  },
  stepChipTextDone: {
    color: colors.brunswick,
  },
  stepChipTextActive: {
    color: colors.white,
  },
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
    gap: spacing.sm,
  },
  lockedBannerText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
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
  footerHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    lineHeight: 18,
    color: colors.textSecondary,
    textAlign: "center",
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  loadError: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.text,
    textAlign: "center",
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
    fontSize: typeScale.label,
    color: colors.brunswick,
    flexShrink: 0,
  },
  metaValue: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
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
    fontSize: typeScale.label,
    color: colors.textSecondary,
    textAlign: "right",
  },
  metaLocationLoading: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  metaRetry: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.brunswick,
    textDecorationLine: "underline",
  },
  metaRetryWrap: {
    minHeight: 48,
    justifyContent: "center",
    paddingVertical: spacing.sm,
  },
  quenchModeList: {
    gap: spacing.sm,
  },
  quenchModeButton: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.white,
  },
  quenchModeButtonOn: {
    backgroundColor: colors.chalk,
    borderColor: colors.brunswick,
  },
  quenchModeCopy: {
    flex: 1,
    gap: spacing.xs,
  },
  quenchModeText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  quenchModeTextOn: {
    fontFamily: fonts.bold,
  },
  quenchModeHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  quenchModeMark: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.brunswick,
  },
  quenchVideoCard: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  quenchVideoTitle: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.text,
  },
  quenchVideoMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.textSecondary,
  },
  pairHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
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
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  form: { gap: spacing.sm },
  locationMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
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
    gap: spacing.sm,
    alignItems: "center",
  },
  sampleIdLabel: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    textAlign: "center",
    alignSelf: "stretch",
  },
  sampleIdValue: {
    fontFamily: fonts.bold,
    fontSize: typeScale.heading,
    lineHeight: 24,
    color: colors.text,
    textAlign: "center",
    alignSelf: "stretch",
  },
  sampleIdAction: {
    alignSelf: "stretch",
  },
});
