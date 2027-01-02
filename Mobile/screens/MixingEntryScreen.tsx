import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  Pressable,
} from "react-native";
import {
  MIXING_MATERIAL_TYPES,
  isRainbowMixVolumeAllowed,
  mixingMaterialLabel,
  sampleQrCodesMatch,
  type MixingMaterialType,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import FormInput from "../components/FormInput";
import FormMultiSelectDropdown from "../components/FormMultiSelectDropdown";
import FormPicker from "../components/FormPicker";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
import SyncStatusBadge, { syncBadgeState } from "../components/SyncStatusBadge";
import { subscribeSyncEvents } from "../services/syncService";
import LocationPickerModal, {
  openMapPickerIfOnline,
} from "../components/LocationPickerModal";
import PrimaryButton from "../components/PrimaryButton";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import { findPackedBagByQr } from "../services/packingService";
import { LocationUnavailableError } from "../services/fieldPhoto";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import {
  deleteMixingDraft,
  fetchAvailablePyrolysisBatches,
  getMixingEntry,
  listMobileKilnRunFarmers,
  listUnmixedMobileRunsForFarmer,
  type MobileRunsForFarmer,
  mixingDraftHasContent,
  refreshMixingReviewStatuses,
  setMixingPyrolysisLinks,
  submitMixingEntry,
  toMixingEntryView,
  updateMixingEntryLocal,
  type MixingEntryUpdate,
  type MixingEntryView,
  type SelectablePyrolysisBatch,
} from "../services/mixingService";
import { loadBiomassFarmerNames } from "../services/biomassCollectionService";
import { directoryKilnUses, listPhoneFarmers } from "../services/phoneDirectory";
import { getCurrentFarmLocation } from "../utils/location";
import { startLocationCache } from "../services/locationCache";
import { useQrScanner } from "../hooks/useQrScanner";
import { matchProducedBatch, producedBatchStoredId } from "../utils/producedBatches";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";

type PhotoKind = "biochar" | "substrate" | "mixing";

export default function MixingEntryScreen({ navigation, route }) {
  const entryId = route.params?.entryId as string;
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatchRef = useRef<MixingEntryUpdate>({});
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const leavingRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [entry, setEntry] = useState<MixingEntryView | null>(null);
  const [farms, setFarms] = useState<
    Array<{ id: string; farmer_name: string; village: string | null; district: string | null }>
  >([]);
  const [pyrolysisBatches, setPyrolysisBatches] = useState<SelectablePyrolysisBatch[]>([]);
  const [kilnUses, setKilnUses] = useState<{ hub: boolean; mobile: boolean } | null>(null);
  const [kilnRunFarmers, setKilnRunFarmers] = useState<
    Array<{ id: string; farmer_name: string }>
  >([]);
  const [mobileRuns, setMobileRuns] = useState<MobileRunsForFarmer | null>(null);
  const [pathChoice, setPathChoice] = useState<"hub" | "mobile" | null>(null);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [scanningBatch, setScanningBatch] = useState(false);
  const { qrNotice, showQrScanned } = useQrScannedNotice();
  const { scanQr, scanner } = useQrScanner({
    title: "Scan the QR",
    hint: "Hold the sticker inside the frame. The ID is read as soon as the QR is clear.",
  });
  const [locationLoading, setLocationLoading] = useState(false);
  const [mapVisible, setMapVisible] = useState(false);
  const [capturingKey, setCapturingKey] = useState<string | null>(null);

  const isEditable = entry?.status === "draft" || entry?.uploadStatus === "local";
  const mixPath: "hub" | "mobile" | null =
    kilnUses?.mobile && !kilnUses.hub
      ? "mobile"
      : kilnUses?.hub && !kilnUses.mobile
        ? "hub"
        : kilnUses?.hub && kilnUses.mobile
          ? pathChoice
          : null;

  const locationAutoFetchTried = useRef(false);

  const farmOptions = useMemo(() => {
    const listed = mixPath === "mobile" && kilnRunFarmers.length > 0 ? kilnRunFarmers : farms;
    return listed.map((farm) => {
      const place = farms.find((item) => item.id === farm.id);
      const hint = place ? [place.village, place.district].filter(Boolean).join(" · ") : "";
      return {
        value: farm.id,
        label: farm.farmer_name,
        hint: hint || undefined,
      };
    });
  }, [farms, kilnRunFarmers, mixPath]);

  const mobileRunOptions = useMemo(
    () =>
      (mobileRuns?.runs ?? []).map((run) => ({
        value: run.id,
        label: run.batch_number || run.generated_batch_code || run.kontikki_code || "Kiln run",
        subtitle: [run.kontikki_code, run.cluster_name].filter(Boolean).join(" · "),
      })),
    [mobileRuns],
  );

  const mobileRunHint = useMemo(() => {
    if (mixPath !== "mobile") {
      if (farmOptions.length === 0) {
        return "No farmers on this phone yet.";
      }
      return "";
    }
    if (farmOptions.length === 0) {
      return "No finished mobile kiln run yet.";
    }
    if (!entry?.farmId) return "";
    if (!mobileRuns) return "Loading kiln runs…";
    if (mobileRuns.runs.length === 0 && mobileRuns.unsyncedCount > 0) {
      return "Finished kiln runs are still only on this phone.";
    }
    if (mobileRuns.runs.length === 0) {
      return "No finished kiln run left to mix.";
    }
    const parts: string[] = [];
    if (mobileRuns.unsyncedCount > 0) {
      parts.push("Some finished runs are not synced yet.");
    }
    if (mobileRuns.mixedRegistries) {
      parts.push("CSI and Rainbow runs stay in separate mixes.");
    }
    return parts.join(" ");
  }, [entry?.farmId, farmOptions.length, mixPath, mobileRuns]);

  const materialOptions = useMemo(
    () =>
      MIXING_MATERIAL_TYPES.filter((type) => type !== "liquid_manure").map((type) => ({
        value: type,
        label: mixingMaterialLabel(type),
      })),
    [],
  );

  const ratioOptions = useMemo(
    () => [
      { value: "1", label: "1:1" },
      { value: "2", label: "1:2" },
      { value: "3", label: "1:3" },
      { value: "0.5", label: "2:1 material to biochar" },
      { value: "0.333", label: "3:1 material to biochar" },
    ],
    [],
  );

  const loadGenRef = useRef(0);
  const loadEntry = useCallback(async (replaceDraft = false) => {
    const gen = ++loadGenRef.current;
    try {
      await refreshMixingReviewStatuses();
    } catch {
      // Keep cached review status offline.
    }
    const row = await getMixingEntry(entryId);
    if (gen !== loadGenRef.current) return;
    const view = await toMixingEntryView(row);
    if (gen !== loadGenRef.current) return;
    setEntry((current) => {
      if (replaceDraft || !current || current.id !== view.id || view.status !== "draft") {
        return view;
      }
      return {
        ...current,
        uploadStatus: view.uploadStatus,
        syncError: view.syncError,
        reviewStatus: view.reviewStatus,
        reviewerNotes: view.reviewerNotes,
        serverId: view.serverId,
        status: view.status,
      };
    });
    setSelectedBatchIds((current) =>
      !replaceDraft && view.status === "draft" && current.length > 0
        ? current
        : view.pyrolysisLinks.map((link) => link.pyrolysisBatchServerId),
    );
  }, [entryId]);

  useEffect(() => {
    const unsubscribe = subscribeSyncEvents((event) => {
      if (
        event.type === "mixingSyncComplete" ||
        event.type === "mixingSyncStart" ||
        event.type === "syncEnd"
      ) {
        void loadEntry();
      }
    });
    return () => {
      unsubscribe();
    };
  }, [loadEntry]);

  useEffect(() => {
    if (!entry || !isEditable || !mixPath) return;
    if (mixPath === "mobile" && entry.kilnUse !== "mobile") {
      void (async () => {
        await updateMixingEntryLocal(entryId, { kilnUse: "mobile" });
        await setMixingPyrolysisLinks(entryId, []);
        await loadEntry(true);
      })();
    }
    if (mixPath === "hub" && entry.kilnUse === "mobile") {
      void (async () => {
        await updateMixingEntryLocal(entryId, { kilnUse: null, biocharKg: null });
        await setMixingPyrolysisLinks(entryId, []);
        await loadEntry(true);
      })();
    }
  }, [entry?.id, entry?.kilnUse, entryId, isEditable, loadEntry, mixPath]);

  useEffect(() => {
    if (mixPath !== "mobile" || !entry?.farmId || !isEditable) return;
    let cancelled = false;
    void (async () => {
      const farmId = entry.farmId as string;
      const result = await listUnmixedMobileRunsForFarmer(farmId, entryId);
      if (cancelled) return;
      setMobileRuns(result);
      const allowed = new Set(result.runs.map((run) => run.id));
      const current = await toMixingEntryView(await getMixingEntry(entryId));
      if (current.farmId !== farmId) return;
      const stale = current.pyrolysisLinks.some(
        (link) => !allowed.has(link.pyrolysisBatchServerId),
      );
      if (!stale) return;
      const keep = result.runs.filter((run) =>
        current.pyrolysisLinks.some((link) => link.pyrolysisBatchServerId === run.id),
      );
      await setMixingPyrolysisLinks(entryId, keep);
      if (cancelled) return;
      await loadEntry(true);
      Alert.alert(
        "Kiln run already mixed",
        "A kiln run on this mix is already on another mixing entry. It was removed.",
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [entry?.farmId, entryId, isEditable, loadEntry, mixPath]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const [farmers, batches, uses, kilnFarmers, namedFarmers] = await Promise.all([
          listPhoneFarmers().catch(() => []),
          fetchAvailablePyrolysisBatches(),
          directoryKilnUses(),
          listMobileKilnRunFarmers().catch(() => []),
          loadBiomassFarmerNames().catch(() => []),
        ]);

        if (cancelled) return;

        const byId = new Map<
          string,
          { id: string; farmer_name: string; village: string | null; district: string | null }
        >();
        for (const farmer of farmers) {
          const id = farmer.serverId || farmer.id;
          if (!id || byId.has(id)) continue;
          byId.set(id, {
            id,
            farmer_name: farmer.farmer_name,
            village: farmer.village,
            district: farmer.district,
          });
        }
        for (const farmer of namedFarmers) {
          if (!farmer.id || byId.has(farmer.id)) continue;
          byId.set(farmer.id, {
            id: farmer.id,
            farmer_name: farmer.farmer_name,
            village: farmer.village,
            district: null,
          });
        }
        setFarms(
          [...byId.values()].sort((a, b) => a.farmer_name.localeCompare(b.farmer_name)),
        );
        setPyrolysisBatches(batches);
        setKilnRunFarmers(kilnFarmers);
        setKilnUses({ hub: uses.hub, mobile: uses.mobile });
        await loadEntry(true);
        const current = await toMixingEntryView(await getMixingEntry(entryId));
        const selected = current.pyrolysisLinks.map((link) =>
          batches.find((batch) => batch.id === link.pyrolysisBatchServerId),
        );
        const needsRefresh = current.pyrolysisLinks.some((link) => {
          const batch = batches.find((item) => item.id === link.pyrolysisBatchServerId);
          if (batch?.protocol !== "rainbow") return false;
          return link.protocol !== "rainbow" || !link.productionBatchId;
        });
        if (needsRefresh && selected.length > 0 && selected.every((batch) => batch != null)) {
          await setMixingPyrolysisLinks(entryId, selected as SelectablePyrolysisBatch[]);
          await loadEntry(true);
        }
      } catch (err) {
        Alert.alert(
          "Load failed",
          err instanceof Error ? err.message : "Could not load mixing entry.",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void init();

    return () => {
      cancelled = true;
    };
  }, [entryId, loadEntry]);

  const flushPendingSave = useCallback(async () => {
    if (saveInFlightRef.current) await saveInFlightRef.current;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const patch = pendingPatchRef.current;
    if (Object.keys(patch).length === 0) return;
    pendingPatchRef.current = {};
    const work = updateMixingEntryLocal(entryId, patch).then(() => undefined);
    saveInFlightRef.current = work;
    try {
      await work;
    } finally {
      if (saveInFlightRef.current === work) saveInFlightRef.current = null;
    }
  }, [entryId]);

  const queueAutoSave = useCallback(
    (patch: MixingEntryUpdate) => {
      if (!isEditable) return;

      setEntry((current) => (current ? { ...current, ...patch } : current));
      pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      saveTimerRef.current = setTimeout(async () => {
        setSaving(true);
        try {
          await flushPendingSave();
        } catch (err) {
          console.warn("[mixing] auto-save failed:", err);
        } finally {
          setSaving(false);
        }
      }, 450);
    },
    [isEditable, flushPendingSave],
  );

  const flushPendingSaveRef = useRef(flushPendingSave);
  flushPendingSaveRef.current = flushPendingSave;

  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (leavingRef.current) return;
      event.preventDefault();
      leavingRef.current = true;
      void (async () => {
        try {
          await flushPendingSaveRef.current();
          const view = await toMixingEntryView(await getMixingEntry(entryId));
          if (
            view.status === "draft" &&
            !view.serverId &&
            view.uploadStatus === "local" &&
            !mixingDraftHasContent(view)
          ) {
            await deleteMixingDraft(entryId);
          }
        } catch (err) {
          console.warn("[mixing] leave save failed:", err);
        }
        navigation.dispatch(event.data.action);
      })();
    });
    return unsubscribe;
  }, [navigation, entryId]);

  async function handleFarmChange(farmId: string) {
    const farmName =
      (mixPath === "mobile"
        ? kilnRunFarmers.find((item) => item.id === farmId)?.farmer_name
        : null) ??
      farms.find((item) => item.id === farmId)?.farmer_name ??
      null;
    if (mixPath !== "mobile") {
      queueAutoSave({ farmId: farmId || null, farmName });
      return;
    }
    setEntry((current) =>
      current
        ? {
            ...current,
            farmId: farmId || null,
            farmName,
            kilnUse: "mobile",
            pyrolysisLinks: [],
          }
        : current,
    );
    setSaving(true);
    try {
      await updateMixingEntryLocal(entryId, {
        farmId: farmId || null,
        farmName,
        kilnUse: "mobile",
      });
      await setMixingPyrolysisLinks(entryId, []);
      if (!farmId) setMobileRuns(null);
      await loadEntry(true);
    } catch (err) {
      Alert.alert(
        "Kiln runs",
        err instanceof Error ? err.message : "Could not save the farmer.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleMobileRunsChange(ids: string[]) {
    const runs = mobileRuns?.runs ?? [];
    const selected = ids
      .map((id) => runs.find((run) => run.id === id))
      .filter((run): run is SelectablePyrolysisBatch => run != null);
    const protocols = new Set(selected.map((run) => run.protocol));
    if (protocols.size > 1) {
      Alert.alert(
        "Two kinds of kiln run",
        "CSI and Rainbow kiln runs are stored separately. Choose runs of one kind for this mix.",
      );
      return;
    }
    setSaving(true);
    try {
      await setMixingPyrolysisLinks(entryId, selected);
      await loadEntry(true);
    } catch (err) {
      Alert.alert(
        "Kiln runs",
        err instanceof Error ? err.message : "Could not save the kiln runs.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function captureLocation(showErrors = true) {
    setLocationLoading(true);
    try {
      const location = await getCurrentFarmLocation();
      void startLocationCache();
      queueAutoSave({
        locationLat: location.latitude,
        locationLng: location.longitude,
        locationAddress: location.address,
      });
    } catch (err) {
      if (showErrors) {
        Alert.alert(
          "Location",
          err instanceof Error ? err.message : "Could not get GPS location.",
        );
      }
    } finally {
      setLocationLoading(false);
    }
  }

  // Location should be captured by default as soon as the entry is open,
  // without requiring the operator to tap "Use GPS" first. Only attempted
  // once per entry — a failure (e.g. permission denied) falls back to the
  // manual buttons below instead of repeatedly prompting.
  useEffect(() => {
    if (!entry || !isEditable) return;
    if (locationAutoFetchTried.current) return;
    if (entry.locationLat != null && entry.locationLng != null) return;

    locationAutoFetchTried.current = true;
    void captureLocation(false);
  }, [entry, isEditable]);

  async function openMapPicker() {
    const canOpen = await openMapPickerIfOnline(() => {
      Alert.alert(
        "Offline",
        "Map picker needs an internet connection. Use GPS or try again when online.",
      );
    });
    if (canOpen) setMapVisible(true);
  }

  function batchForLink(serverId: string): SelectablePyrolysisBatch | null {
    return (
      pyrolysisBatches.find((batch) => batch.id === serverId) ??
      (entry?.pyrolysisLinks.some((link) => link.pyrolysisBatchServerId === serverId)
        ? {
            id: serverId,
            kontikki_id: "",
            kontikki_code:
              entry.pyrolysisLinks.find((link) => link.pyrolysisBatchServerId === serverId)
                ?.kontikkiCode ?? "",
            batch_number:
              entry.pyrolysisLinks.find((link) => link.pyrolysisBatchServerId === serverId)
                ?.batchNumber ?? null,
            cluster_name:
              entry.pyrolysisLinks.find((link) => link.pyrolysisBatchServerId === serverId)
                ?.clusterName ?? null,
            protocol: (entry.pyrolysisLinks.find((link) => link.pyrolysisBatchServerId === serverId)
              ?.protocol ?? undefined) as SelectablePyrolysisBatch["protocol"],
            production_batch_id:
              entry.pyrolysisLinks.find((link) => link.pyrolysisBatchServerId === serverId)
                ?.productionBatchId ?? null,
            source: "server",
          }
        : null)
    );
  }

  async function storeBatches(nextIds: string[]) {
    const selected = nextIds
      .map((id) => batchForLink(id))
      .filter((batch): batch is SelectablePyrolysisBatch => batch != null);
    setSelectedBatchIds(selected.map((batch) => batch.id));
    await setMixingPyrolysisLinks(entryId, selected);
    await loadEntry(true);
  }

  async function handleScanBatch() {
    if (!entry || !isEditable) return;
    try {
      setScanningBatch(true);
      const code = await scanQr();
      if (!code) return;
      const batch = matchProducedBatch(pyrolysisBatches, code);
      if (!batch) {
        Alert.alert(
          "QR not on a batch",
          "This QR is not on a completed batch you can mix. Finish the kiln run, or scan the sticker from that batch.",
        );
        return;
      }
      if (selectedBatchIds.includes(batch.id)) {
        Alert.alert("Already scanned", "This batch is already stored on this mix.");
        return;
      }
      await storeBatches([...selectedBatchIds, batch.id]);
      showQrScanned(producedBatchStoredId(batch));
    } catch (err) {
      Alert.alert("Batch QR", err instanceof Error ? err.message : "Could not read the QR.");
    } finally {
      setScanningBatch(false);
    }
  }

  async function handleScanDeliveryBag() {
    if (!entry || !isEditable) return;
    if (!entry.farmId) {
      Alert.alert(
        "Choose the farmer",
        "Choose the farmer this mix is for before scanning the packed biochar.",
      );
      return;
    }
    try {
      setScanningBatch(true);
      const code = await scanQr();
      if (!code) return;
      const packed = await findPackedBagByQr(code);
      if (!packed?.qrCode || packed.weightKg == null) {
        Alert.alert("Bag not packed", "Pack this bag, weigh it, and save it before delivering it.");
        return;
      }
      if (entry.bagScans.some((scan) => sampleQrCodesMatch(scan.qrCode, packed.qrCode))) {
        Alert.alert("Already scanned", "This bag is already on this delivery.");
        return;
      }
      const run = pyrolysisBatches.find((batch) => batch.id === packed.pyrolysisBatchServerId);
      const next = [
        ...entry.bagScans,
        {
          qrCode: packed.qrCode,
          weightKg: packed.weightKg,
          productionBatchLabel: packed.productionBatchLabel,
          productionBatchId: run?.production_batch_id ?? packed.productionBatchLabel,
          pyrolysisBatchServerId: packed.pyrolysisBatchServerId,
        },
      ];
      await updateMixingEntryLocal(entryId, {
        bagScans: next,
        biocharKg: next.reduce((sum, scan) => sum + scan.weightKg, 0),
      });
      if (
        packed.pyrolysisBatchServerId &&
        !selectedBatchIds.includes(packed.pyrolysisBatchServerId)
      ) {
        await storeBatches([...selectedBatchIds, packed.pyrolysisBatchServerId]);
      } else {
        await loadEntry(true);
      }
      showQrScanned(packed.qrCode);
    } catch (err) {
      Alert.alert("Bag QR", err instanceof Error ? err.message : "Could not read the QR.");
    } finally {
      setScanningBatch(false);
    }
  }

  async function handlePhoto(kind: PhotoKind) {
    if (!isEditable) return;
    try {
      setCapturingKey(kind);
      const photo = await captureAndSaveFieldPhoto();
      if (!photo) return;
      if (kind === "biochar") {
        queueAutoSave({
          biocharPhotoLocalUri: photo.uri,
          biocharPhotoMetadata: photo.metadata,
          biocharPhotoUrl: null,
        });
      } else if (kind === "substrate") {
        queueAutoSave({
          substratePhotoLocalUri: photo.uri,
          substratePhotoMetadata: photo.metadata,
          substratePhotoUrl: null,
        });
      } else {
        queueAutoSave({
          mixingPhotoLocalUri: photo.uri,
          mixingPhotoMetadata: photo.metadata,
          mixingPhotoUrl: null,
        });
      }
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
  }

  function handleRemovePhoto(kind: PhotoKind) {
    if (!isEditable) return;
    if (kind === "biochar") {
      queueAutoSave({
        biocharPhotoLocalUri: null,
        biocharPhotoMetadata: null,
        biocharPhotoUrl: null,
      });
    } else if (kind === "substrate") {
      queueAutoSave({
        substratePhotoLocalUri: null,
        substratePhotoMetadata: null,
        substratePhotoUrl: null,
      });
    } else {
      queueAutoSave({
        mixingPhotoLocalUri: null,
        mixingPhotoMetadata: null,
        mixingPhotoUrl: null,
      });
    }
  }

  async function handleSubmit() {
    setSubmitting(true);
    try {
      await submitMixingEntry(entryId);
      await loadEntry(true);
      Alert.alert(
        "Submitted",
        "Mixing entry saved on device and queued for cloud sync.",
        [{ text: "OK", onPress: () => navigation.navigate("MixingDashboard") }],
      );
    } catch (err) {
      Alert.alert(
        "Cannot submit",
        err instanceof Error ? err.message : "Complete all required fields.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || !entry) {
    return (
      <ScreenShell>
        <ScreenHeader title="Mixing entry" onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScreenHeader title="Mixing entry" onBack={() => navigation.goBack()} />
      <QrScannedNotice code={qrNotice} />
      {scanner}
      <KeyboardSafeScroll
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Entry started</Text>
          <Text style={styles.metaLine}>
            {new Date(entry.startedAt).toLocaleDateString()} ·{" "}
            {new Date(entry.startedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </Text>

          <View style={styles.locationHeaderRow}>
            <Text style={styles.sectionTitle}>Location *</Text>
            {locationLoading ? (
              <ActivityIndicator size="small" color={colors.brunswick} />
            ) : null}
          </View>

          {entry.locationLat != null && entry.locationLng != null ? (
            <>
              <Text style={styles.locationText}>
                {entry.locationLat.toFixed(4)}, {entry.locationLng.toFixed(4)}
              </Text>
              {entry.locationAddress ? (
                <Text style={styles.metaLine} numberOfLines={2}>
                  {entry.locationAddress}
                </Text>
              ) : null}
            </>
          ) : (
            <Text style={styles.metaLine}>
              {locationLoading ? "Fetching GPS…" : "Location not captured yet."}
            </Text>
          )}

          <View style={styles.locationActions}>
            <Pressable
              style={({ pressed }) => [
                styles.secondaryBtn,
                pressed && styles.secondaryBtnPressed,
              ]}
              onPress={() => captureLocation(true)}
              disabled={!isEditable || locationLoading}
            >
              <Text style={styles.secondaryBtnText}>
                {locationLoading
                  ? "Getting GPS…"
                  : entry.locationLat != null
                    ? "Retry GPS"
                    : "Use GPS"}
              </Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.secondaryBtn,
                pressed && styles.secondaryBtnPressed,
              ]}
              onPress={openMapPicker}
              disabled={!isEditable}
            >
              <Text style={styles.secondaryBtnText}>Pick on map</Text>
            </Pressable>
          </View>

          {saving ? <Text style={styles.saveHint}>Saving…</Text> : null}
        </View>

        <View style={styles.sectionCard}>
          <PyrolysisPhotoSlot
            label="Biochar photo"
            required
            localUri={entry.biocharPhotoLocalUri}
            remoteUrl={entry.biocharPhotoUrl}
            metadata={entry.biocharPhotoMetadata}
            capturing={capturingKey === "biochar"}
            onCapture={() => handlePhoto("biochar")}
            onRemove={isEditable ? () => handleRemovePhoto("biochar") : undefined}
          />
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Material</Text>
          <FormPicker
            label="Material type *"
            value={entry.materialType ?? ""}
            options={materialOptions}
            onValueChange={(value) =>
              queueAutoSave({ materialType: (value || null) as MixingMaterialType | null })
            }
            enabled={isEditable}
          />
          <FormPicker
            label="Material to biochar ratio *"
            placeholder="Select ratio"
            value={
              entry.materialToBiocharRatio != null
                ? String(entry.materialToBiocharRatio)
                : ""
            }
            options={ratioOptions}
            onValueChange={(value) => {
              const parsed = value.trim() === "" ? null : Number(value);
              queueAutoSave({
                materialToBiocharRatio:
                  parsed == null || Number.isNaN(parsed) ? null : parsed,
              });
            }}
            enabled={isEditable}
          />
        </View>

        <View style={styles.sectionCard}>
          <PyrolysisPhotoSlot
            label="Substrate photo"
            required
            localUri={entry.substratePhotoLocalUri}
            remoteUrl={entry.substratePhotoUrl}
            metadata={entry.substratePhotoMetadata}
            capturing={capturingKey === "substrate"}
            onCapture={() => handlePhoto("substrate")}
            onRemove={isEditable ? () => handleRemovePhoto("substrate") : undefined}
          />
        </View>

        <View style={styles.sectionCard}>
          <PyrolysisPhotoSlot
            label="Mixing photo"
            required
            localUri={entry.mixingPhotoLocalUri}
            remoteUrl={entry.mixingPhotoUrl}
            metadata={entry.mixingPhotoMetadata}
            capturing={capturingKey === "mixing"}
            onCapture={() => handlePhoto("mixing")}
            onRemove={isEditable ? () => handleRemovePhoto("mixing") : undefined}
          />
        </View>

        {isEditable ? (
          <PrimaryButton
            title={submitting ? "Submitting…" : "Submit mixing entry"}
            onPress={handleSubmit}
            disabled={submitting}
          />
        ) : (
          <View style={styles.reviewBox}>
            <SyncStatusBadge
              state={syncBadgeState({
                submitted: entry.status === "submitted",
                uploadStatus: entry.uploadStatus,
              })}
            />
            <ReviewStatusBadge status={entry.reviewStatus || "pending_review"} />
            {entry.reviewerNotes ? (
              <Text style={styles.readOnlyNote}>{entry.reviewerNotes}</Text>
            ) : (
              <Text style={styles.readOnlyNote}>
                This entry has been submitted. Pull to refresh for the latest dashboard
                review.
              </Text>
            )}
          </View>
        )}
      </KeyboardSafeScroll>

      <LocationPickerModal
        visible={mapVisible}
        initialLatitude={entry.locationLat}
        initialLongitude={entry.locationLng}
        onClose={() => setMapVisible(false)}
        onConfirm={(location) => {
          setMapVisible(false);
          queueAutoSave({
            locationLat: location.latitude,
            locationLng: location.longitude,
            locationAddress: location.address,
          });
        }}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl + 32,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionCard: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  sectionTitle: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.brunswick,
  },
  sectionHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  batchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 48,
  },
  batchCopy: { flex: 1, gap: spacing.xs },
  batchId: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    color: colors.text,
  },
  removeBatch: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  removeBatchText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.error,
  },
  metaLine: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textSecondary,
  },
  saveHint: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.brunswick,
  },
  locationHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.xs,
  },
  locationActions: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  secondaryBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm,
    alignItems: "center",
    backgroundColor: colors.chalk,
  },
  secondaryBtnPressed: {
    opacity: 0.85,
  },
  secondaryBtnText: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.brunswick,
  },
  locationText: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.text,
  },
  reviewBox: {
    gap: spacing.sm,
    alignItems: "flex-start",
  },
  readOnlyNote: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: "center",
    marginTop: spacing.sm,
  },
});
