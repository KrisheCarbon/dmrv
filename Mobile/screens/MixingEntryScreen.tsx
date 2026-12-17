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
  type MixingMaterialType,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import FormInput from "../components/FormInput";
import FormMultiSelectDropdown from "../components/FormMultiSelectDropdown";
import FormPicker from "../components/FormPicker";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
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
import { readQrCodeFromPhoto } from "../utils/readQrCode";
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
        subtitle: [run.kontikki_code, run.zone_name].filter(Boolean).join(" · "),
      })),
    [mobileRuns],
  );

  const mobileRunHint = useMemo(() => {
    if (mixPath !== "mobile") {
      if (farmOptions.length === 0) {
        return "No farmers are on this phone yet. Connect once, then choose the farmer for this mix.";
      }
      return "Choose the farmer before scanning the packed biochar.";
    }
    if (farmOptions.length === 0) {
      return "No finished mobile kiln run is on this phone yet. Complete a kiln run and choose its farmer first.";
    }
    if (!entry?.farmId) return "Choose the farmer, then the finished kiln runs to mix.";
    if (!mobileRuns) return "Loading kiln runs…";
    if (mobileRuns.runs.length === 0 && mobileRuns.unsyncedCount > 0) {
      return "Finished kiln runs for this farmer are still only on this phone. Sync them, then choose the farmer again.";
    }
    if (mobileRuns.runs.length === 0) {
      return "No finished kiln run is left to mix. A run still in progress, or already on another mix, is not listed.";
    }
    const parts = [
      "Select the finished kiln runs in this mix. A run still in progress is not listed. A run already on another mix cannot be selected again.",
    ];
    if (mobileRuns.unsyncedCount > 0) {
      parts.push("Some finished runs are not synced yet. Sync them to add those.");
    }
    if (mobileRuns.mixedRegistries) {
      parts.push("CSI and Rainbow runs must be separate mixing entries.");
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
  const loadEntry = useCallback(async () => {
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
    setEntry(view);
    setSelectedBatchIds(view.pyrolysisLinks.map((link) => link.pyrolysisBatchServerId));
  }, [entryId]);

  useEffect(() => {
    if (!entry || !isEditable || !mixPath) return;
    if (mixPath === "mobile" && entry.kilnUse !== "mobile") {
      void (async () => {
        await updateMixingEntryLocal(entryId, { kilnUse: "mobile" });
        await setMixingPyrolysisLinks(entryId, []);
        await loadEntry();
      })();
    }
    if (mixPath === "hub" && entry.kilnUse === "mobile") {
      void (async () => {
        await updateMixingEntryLocal(entryId, { kilnUse: null, biocharKg: null });
        await setMixingPyrolysisLinks(entryId, []);
        await loadEntry();
      })();
    }
  }, [entry, entryId, isEditable, loadEntry, mixPath]);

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
      await loadEntry();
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
        await loadEntry();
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
          await loadEntry();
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
          await loadEntry();
        } catch (err) {
          console.warn("[mixing] auto-save failed:", err);
        } finally {
          setSaving(false);
        }
      }, 450);
    },
    [isEditable, flushPendingSave, loadEntry],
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
      await loadEntry();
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
      await loadEntry();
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
            zone_name:
              entry.pyrolysisLinks.find((link) => link.pyrolysisBatchServerId === serverId)
                ?.zoneName ?? null,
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
    await loadEntry();
  }

  async function handleScanBatch() {
    if (!entry || !isEditable) return;
    try {
      setScanningBatch(true);
      let code = "";
      const photo = await captureAndSaveFieldPhoto({
        inspectRaw: async (uri) => {
          const value = await readQrCodeFromPhoto(uri);
          if (!value) {
            throw new Error("No QR code is in this photo. Hold the sticker steady and scan again.");
          }
          code = value;
        },
      });
      if (!photo || !code) return;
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
      let code = "";
      const photo = await captureAndSaveFieldPhoto({
        inspectRaw: async (uri) => {
          const value = await readQrCodeFromPhoto(uri);
          if (!value) {
            throw new Error("No QR code is in this photo. Hold the bag sticker steady and scan again.");
          }
          code = value;
        },
      });
      if (!photo || !code) return;
      const packed = await findPackedBagByQr(code);
      if (!packed?.qrCode || packed.weightKg == null) {
        Alert.alert("Bag not packed", "Pack this bag, weigh it, and save it before delivering it.");
        return;
      }
      if (entry.bagScans.some((scan) => scan.qrCode === packed.qrCode)) {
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
        await loadEntry();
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
    if (kilnUses?.hub && kilnUses.mobile && !pathChoice) {
      Alert.alert("Choose the kiln", "Choose whether this mix is for a hub kiln or a mobile kiln.");
      return;
    }
    const selected = pyrolysisBatches.filter((batch) => selectedBatchIds.includes(batch.id));
    const includesRainbow = selected.some((batch) => batch.protocol === "rainbow");
    if (includesRainbow && !isRainbowMixVolumeAllowed(entry?.materialToBiocharRatio)) {
      Alert.alert(
        "Rainbow mix",
        "Biochar must be under half the mix by volume. Choose 2:1 or 3:1 material to biochar.",
      );
      return;
    }
    setSubmitting(true);
    try {
      await submitMixingEntry(entryId);
      await loadEntry();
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

        {kilnUses?.hub && kilnUses.mobile ? (
          <View style={styles.sectionCard}>
            <FormPicker
              label="This mix is for *"
              value={pathChoice ?? ""}
              options={[
                { value: "mobile", label: "Mobile kiln — this farmer's kiln runs" },
                { value: "hub", label: "Hub kiln — scan packed bags" },
              ]}
              onValueChange={(value) =>
                setPathChoice(value === "mobile" ? "mobile" : value === "hub" ? "hub" : null)
              }
              enabled={isEditable}
            />
          </View>
        ) : null}

        <View style={styles.sectionCard}>
          <FormPicker
            label={mixPath === "mobile" ? "Farmer from a kiln run *" : "Which farmer is this mix for? *"}
            value={entry.farmId ?? ""}
            options={farmOptions}
            onValueChange={handleFarmChange}
            enabled={isEditable}
          />
          <Text style={styles.sectionHint}>{mobileRunHint}</Text>
          {mixPath === "mobile" && entry.farmId ? (
            <FormMultiSelectDropdown
              label="Kiln runs *"
              placeholder="Select kiln runs"
              values={entry.pyrolysisLinks.map((link) => link.pyrolysisBatchServerId)}
              options={mobileRunOptions}
              onChange={(values) => void handleMobileRunsChange(values)}
              emptyText="No finished kiln run is left to mix for this farmer."
              enabled={isEditable}
            />
          ) : null}
          {mixPath === "mobile" && entry.pyrolysisLinks.length > 0 ? (
            <>
              <Text style={styles.sectionTitle}>
                {entry.pyrolysisLinks.length} kiln {entry.pyrolysisLinks.length === 1 ? "run" : "runs"}
              </Text>
              {entry.pyrolysisLinks.map((link) => (
                <View key={link.id} style={styles.batchRow}>
                  <View style={styles.batchCopy}>
                    <Text style={styles.batchId}>
                      {link.batchNumber || link.kontikkiCode || "Kiln run"}
                    </Text>
                    <Text style={styles.metaLine}>
                      {[link.kontikkiCode, link.zoneName].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                </View>
              ))}
              {entry.biocharKg != null ? (
                <Text style={styles.sectionTitle}>{entry.biocharKg} kg biochar</Text>
              ) : null}
            </>
          ) : null}
        </View>

        {mixPath === "hub" ? (
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Packed biochar *</Text>
          <Text style={styles.sectionHint}>
            Scan the QR on each packed bag for this farmer. One kiln run can be split across mixes. A bag can be mixed once.
          </Text>
          {entry.bagScans.length === 0 ? (
            <Text style={styles.metaLine}>No bags scanned yet.</Text>
          ) : (
            entry.bagScans.map((scan) => (
              <View key={scan.qrCode} style={styles.batchRow}>
                <View style={styles.batchCopy}>
                  <Text style={styles.batchId} selectable>
                    {scan.qrCode}
                  </Text>
                  <Text style={styles.metaLine}>
                    {scan.weightKg.toFixed(3)} kg
                    {scan.productionBatchLabel ? ` · ${scan.productionBatchLabel}` : ""}
                  </Text>
                </View>
                {isEditable ? (
                  <Pressable
                    style={styles.removeBatch}
                    onPress={() => {
                      const next = entry.bagScans.filter((item) => item.qrCode !== scan.qrCode);
                      queueAutoSave({
                        bagScans: next,
                        biocharKg: next.reduce((sum, item) => sum + item.weightKg, 0),
                      });
                    }}
                  >
                    <Text style={styles.removeBatchText}>Remove</Text>
                  </Pressable>
                ) : null}
              </View>
            ))
          )}
          <Text style={styles.sectionTitle}>
            Packed {entry.bagScans.reduce((sum, scan) => sum + scan.weightKg, 0).toFixed(3)} kg
          </Text>
          <Text style={styles.metaLine}>
            Production batch{" "}
            {[
              ...new Set(
                entry.bagScans.map((scan) => scan.productionBatchLabel).filter(Boolean),
              ),
            ].join(", ") || "—"}
          </Text>
          {isEditable ? (
            <PrimaryButton
              title={scanningBatch ? "Scanning…" : "Scan bag QR"}
              loading={scanningBatch}
              onPress={() => void handleScanDeliveryBag()}
            />
          ) : null}
        </View>
        ) : null}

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
          {pyrolysisBatches.some(
            (batch) => selectedBatchIds.includes(batch.id) && batch.protocol === "rainbow",
          ) ? (
            <Text style={styles.sectionHint}>
              Rainbow: biochar must be under half the mix. Use 2:1 or 3:1 material to biochar.
            </Text>
          ) : null}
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

        <View style={styles.sectionCard}>
          <FormInput
            label="Comments (optional)"
            placeholder="Any observations about this mixing"
            value={entry.comment ?? ""}
            onChangeText={(text) => queueAutoSave({ comment: text || null })}
            multiline
            editable={isEditable}
            onFocus={() => {
              setTimeout(() => {
                scrollRef.current?.scrollToEnd({ animated: true });
              }, 250);
            }}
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
