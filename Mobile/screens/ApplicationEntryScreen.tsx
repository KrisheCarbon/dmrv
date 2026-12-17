import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
} from "react-native";
import {
  applicationAreaAcres,
  applicationPolygonInsideFarm,
  checkApplicationPhoto,
  formatApplicationAcres,
  type ApplicationFarmerOption,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import FormInput from "../components/FormInput";
import FormPicker from "../components/FormPicker";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
import LocationPickerModal, {
  openMapPickerIfOnline,
} from "../components/LocationPickerModal";
import PolygonMapperModal from "../components/PolygonMapperModal";
import PrimaryButton from "../components/PrimaryButton";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import { PhotoRemoveBadge } from "../components/PhotoSlot";
import { captureApplicationVideo, LocationUnavailableError } from "../services/fieldPhoto";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import { loadBiomassFarmerFields, loadBiomassFarmerNames } from "../services/biomassCollectionService";
import { getCurrentFarmLocation } from "../utils/location";
import { startLocationCache } from "../services/locationCache";
import {
  applicationDraftHasContent,
  bagAlreadyDelivered,
  deleteApplicationDraft,
  fetchAvailablePyrolysisBatches,
  getApplicationEntry,
  listHubMixesForApplication,
  listMobileMixesForApplication,
  loadApplicationFarmers,
  refreshApplicationReviewStatuses,
  removeApplicationBagLink,
  setApplicationBagLinks,
  setApplicationPyrolysisLinks,
  submitApplicationEntry,
  toApplicationEntryView,
  updateApplicationEntryLocal,
  type ApplicationEntryUpdate,
  type ApplicationEntryView,
  type HubMixForApplication,
  type SelectablePyrolysisBatch,
} from "../services/applicationService";
import { findPackedBagByQr } from "../services/packingService";
import { directoryKilnUses } from "../services/phoneDirectory";
import { readQrCodeFromPhoto } from "../utils/readQrCode";
import { matchProducedBatch, producedBatchStoredId } from "../utils/producedBatches";
import { normalizeImageUri } from "../utils/pyrolysisLocalPhotos";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";

function mixOptionLabel(mix: HubMixForApplication, path: "hub" | "mobile"): string {
  const when = Number.isNaN(new Date(mix.startedAt).getTime())
    ? "Mixed biochar"
    : new Date(mix.startedAt).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
  const amount =
    path === "mobile"
      ? `${mix.runCount} kiln ${mix.runCount === 1 ? "run" : "runs"}`
      : `${mix.bagCount} ${mix.bagCount === 1 ? "bag" : "bags"}`;
  return `${when} · ${amount}`;
}

export default function ApplicationEntryScreen({ navigation, route }) {
  const entryId = route.params?.entryId as string;
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatchRef = useRef<ApplicationEntryUpdate>({});
  const saveInFlightRef = useRef<Promise<void> | null>(null);
  const leavingRef = useRef(false);
  const droppedMixRef = useRef<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [entry, setEntry] = useState<ApplicationEntryView | null>(null);
  const [farmers, setFarmers] = useState<ApplicationFarmerOption[]>([]);
  const [hubMixes, setHubMixes] = useState<HubMixForApplication[]>([]);
  const [mobileMixes, setMobileMixes] = useState<HubMixForApplication[]>([]);
  const [producedBatches, setProducedBatches] = useState<SelectablePyrolysisBatch[]>([]);
  const [kilnUses, setKilnUses] = useState<{ hub: boolean; mobile: boolean } | null>(null);
  const [useByKontikki, setUseByKontikki] = useState<Map<string, "hub" | "mobile">>(
    () => new Map(),
  );
  const [pathChoice, setPathChoice] = useState<"hub" | "mobile" | null>(null);
  const [scanningBag, setScanningBag] = useState(false);
  const { qrNotice, showQrScanned } = useQrScannedNotice();
  const [capturingKey, setCapturingKey] = useState<string | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [mapVisible, setMapVisible] = useState(false);
  const [polygonVisible, setPolygonVisible] = useState(false);

  const isEditable = entry?.status === "draft" || entry?.uploadStatus === "local";
  const locationAutoFetchTried = useRef(false);

  const selectedFarmer = farmers.find((farmer) => farmer.id === entry?.farmId) ?? null;
  const fieldOptions = useMemo(
    () =>
      (selectedFarmer?.fields ?? []).map((field) => ({
        value: field.id,
        label: field.field_code,
        hint: formatApplicationAcres(field.area_acres),
      })),
    [selectedFarmer],
  );
  const selectedField =
    selectedFarmer?.fields.find((field) => field.id === entry?.farmFieldId) ?? null;
  const applyPath: "hub" | "mobile" | null =
    kilnUses?.mobile && !kilnUses.hub
      ? "mobile"
      : kilnUses?.hub && !kilnUses.mobile
        ? "hub"
        : kilnUses?.hub && kilnUses.mobile
          ? pathChoice
          : null;
  const mixesForPath = applyPath === "mobile" ? mobileMixes : hubMixes;
  const farmerOptions = useMemo(
    () =>
      farmers.map((farmer) => ({
        value: farmer.id,
        label: farmer.farmer_name,
        hint: [farmer.village, farmer.cluster_name].filter(Boolean).join(" · "),
      })),
    [farmers],
  );
  const mixesForFarmer = mixesForPath.filter((mix) => mix.farmId === entry?.farmId);
  const mediaPreviewUri = useMemo(() => {
    if (!entry?.mediaLocalUri && !entry?.mediaUrl) return null;
    if (entry.mediaType === "photo") {
      return normalizeImageUri(entry.mediaLocalUri || entry.mediaUrl);
    }
    return entry.mediaLocalUri || entry.mediaUrl;
  }, [entry?.mediaLocalUri, entry?.mediaUrl, entry?.mediaType]);

  const loadGenRef = useRef(0);
  const loadEntry = useCallback(async () => {
    const gen = ++loadGenRef.current;
    try {
      await refreshApplicationReviewStatuses();
    } catch {
      // Keep cached review status offline.
    }
    const row = await getApplicationEntry(entryId);
    if (gen !== loadGenRef.current) return;
    const view = await toApplicationEntryView(row);
    if (gen !== loadGenRef.current) return;
    setEntry(view);
  }, [entryId]);

  useEffect(() => {
    if (!entry || !isEditable || !applyPath) return;
    if (applyPath === "mobile" && entry.kilnUse !== "mobile") {
      void (async () => {
        await updateApplicationEntryLocal(entryId, { kilnUse: "mobile" });
        await setApplicationBagLinks(entryId, []);
        await setApplicationPyrolysisLinks(entryId, []);
        await loadEntry();
      })();
    }
    if (applyPath === "hub" && entry.kilnUse !== "hub") {
      void (async () => {
        await updateApplicationEntryLocal(entryId, { kilnUse: "hub" });
        await setApplicationBagLinks(entryId, []);
        await setApplicationPyrolysisLinks(entryId, []);
        await loadEntry();
      })();
    }
  }, [applyPath, entry, entryId, isEditable, loadEntry]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const [loadedFarmers, batches, uses, mixes, mobileReady] = await Promise.all([
          loadApplicationFarmers().catch(() => [] as ApplicationFarmerOption[]),
          fetchAvailablePyrolysisBatches(),
          directoryKilnUses(),
          listHubMixesForApplication(entryId),
          listMobileMixesForApplication(entryId),
        ]);

        if (cancelled) return;

        const byId = new Map(loadedFarmers.map((farmer) => [farmer.id, farmer]));
        if (byId.size === 0) {
          const names = await loadBiomassFarmerNames().catch(() => []);
          if (cancelled) return;
          for (const farmer of names) {
            if (!farmer.id || byId.has(farmer.id)) continue;
            byId.set(farmer.id, {
              id: farmer.id,
              farmer_name: farmer.farmer_name,
              village: farmer.village,
              cluster_name: farmer.cluster_name,
              fields: [],
            });
          }
        }
        for (const mix of [...mixes, ...mobileReady]) {
          if (!mix.farmId || byId.has(mix.farmId)) continue;
          byId.set(mix.farmId, {
            id: mix.farmId,
            farmer_name: mix.farmName || "Farmer",
            village: null,
            cluster_name: null,
            fields: [],
          });
        }

        setFarmers(
          [...byId.values()].sort((a, b) => a.farmer_name.localeCompare(b.farmer_name)),
        );
        setHubMixes(mixes);
        setMobileMixes(mobileReady);
        setProducedBatches(batches);
        setKilnUses({ hub: uses.hub, mobile: uses.mobile });
        setUseByKontikki(uses.useByKontikki);
        await loadEntry();
      } catch (err) {
        Alert.alert(
          "Load failed",
          err instanceof Error ? err.message : "Could not load application entry.",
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

  useEffect(() => {
    if (loading || !isEditable || !entry?.mixingEntryId || !entry.farmId) return;
    if (applyPath !== "hub" && applyPath !== "mobile") return;
    if (mixesForFarmer.some((mix) => mix.id === entry.mixingEntryId)) return;
    if (droppedMixRef.current === entry.mixingEntryId) return;
    droppedMixRef.current = entry.mixingEntryId;
    void (async () => {
      await updateApplicationEntryLocal(entryId, { mixingEntryId: null });
      await loadEntry();
      Alert.alert(
        "Mix already applied",
        "This mixed biochar is already on another application. Choose a different mix.",
      );
    })();
  }, [
    applyPath,
    entry?.farmId,
    entry?.mixingEntryId,
    entryId,
    isEditable,
    loadEntry,
    loading,
    mixesForFarmer,
  ]);

  const selectedNeedsFields =
    Boolean(entry?.farmId) && (selectedFarmer?.fields.length ?? 0) === 0;

  useEffect(() => {
    const farmId = entry?.farmId;
    if (!farmId || !selectedNeedsFields) return;
    let cancelled = false;
    loadBiomassFarmerFields(farmId)
      .then((fields) => {
        if (cancelled || fields.length === 0) return;
        setFarmers((current) => {
          const index = current.findIndex((farmer) => farmer.id === farmId);
          if (index === -1) {
            return [
              ...current,
              {
                id: farmId,
                farmer_name: entry?.farmName || "Farmer",
                village: null,
                cluster_name: null,
                fields,
              },
            ];
          }
          const next = current.slice();
          next[index] = { ...next[index], fields };
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [entry?.farmId, entry?.farmName, selectedNeedsFields]);

  const flushPendingSave = useCallback(async () => {
    if (saveInFlightRef.current) await saveInFlightRef.current;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const patch = pendingPatchRef.current;
    if (Object.keys(patch).length === 0) return;
    pendingPatchRef.current = {};
    const work = updateApplicationEntryLocal(entryId, patch).then(() => undefined);
    saveInFlightRef.current = work;
    try {
      await work;
    } finally {
      if (saveInFlightRef.current === work) saveInFlightRef.current = null;
    }
  }, [entryId]);

  const queueAutoSave = useCallback(
    (patch: ApplicationEntryUpdate) => {
      if (!isEditable) return;

      setEntry((current) => {
        if (!current) return current;
        const next = { ...current, ...patch };
        if (patch.applicationBoundary === null) next.applicationBoundary = [];
        return next;
      });
      pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      saveTimerRef.current = setTimeout(async () => {
        setSaving(true);
        try {
          await flushPendingSave();
          await loadEntry();
        } catch (err) {
          console.warn("[application] auto-save failed:", err);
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
          const view = await toApplicationEntryView(await getApplicationEntry(entryId));
          if (
            view.status === "draft" &&
            !view.serverId &&
            view.uploadStatus === "local" &&
            !applicationDraftHasContent(view)
          ) {
            await deleteApplicationDraft(entryId);
          }
        } catch (err) {
          console.warn("[application] leave save failed:", err);
        }
        navigation.dispatch(event.data.action);
      })();
    });
    return unsubscribe;
  }, [navigation, entryId]);

  function handleFarmerChange(farmerId: string) {
    const farmer = farmers.find((item) => item.id === farmerId);
    const mixName =
      hubMixes.find((mix) => mix.farmId === farmerId)?.farmName ??
      mobileMixes.find((mix) => mix.farmId === farmerId)?.farmName ??
      null;
    queueAutoSave({
      farmId: farmerId || null,
      farmName: farmer?.farmer_name ?? mixName,
      farmFieldId: null,
      fieldCode: null,
      applicationBoundary: null,
      mediaType: null,
      mediaLocalUri: null,
      mediaMetadata: null,
      mixingEntryId: null,
    });
  }

  function handleFieldChange(fieldId: string) {
    const field = selectedFarmer?.fields.find((item) => item.id === fieldId);
    const boundaryStillFits =
      field &&
      entry?.applicationBoundary.length &&
      applicationPolygonInsideFarm(entry.applicationBoundary, field.boundary);
    queueAutoSave({
      farmFieldId: fieldId || null,
      fieldCode: field?.field_code ?? null,
      applicationBoundary: boundaryStillFits ? entry?.applicationBoundary : null,
      mediaType: boundaryStillFits ? undefined : null,
      mediaLocalUri: boundaryStillFits ? undefined : null,
      mediaMetadata: boundaryStillFits ? undefined : null,
    });
  }

  function photoCheck(latitude?: number | null, longitude?: number | null) {
    if (!selectedField) {
      return {
        ok: false as const,
        title: "Select a farm",
        message: "Choose the farmer and the farm plot before taking the photo.",
      };
    }
    return checkApplicationPhoto({
      farmBoundary: selectedField.boundary,
      appliedBoundary: entry?.applicationBoundary ?? [],
      latitude,
      longitude,
    });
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

  async function openMapPicker() {
    const canOpen = await openMapPickerIfOnline(() => {
      Alert.alert(
        "Offline",
        "Map picker needs an internet connection. Use GPS or try again when online.",
      );
    });
    if (canOpen) setMapVisible(true);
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

  async function handleScanBag() {
    if (!entry || !isEditable) return;
    try {
      setScanningBag(true);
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
      if (!packed || !packed.qrCode) {
        const batch = matchProducedBatch(producedBatches, code);
        if (!batch) {
          Alert.alert(
            "QR not on a batch",
            "This QR is not on a completed batch. Scan the sticker from that kiln run.",
          );
          return;
        }
        if (entry.pyrolysisLinks.some((link) => link.pyrolysisBatchServerId === batch.id)) {
          Alert.alert("Already scanned", "This batch ID is already stored on this application.");
          return;
        }
        const kept = entry.pyrolysisLinks.map((link) => {
          const known = producedBatches.find((item) => item.id === link.pyrolysisBatchServerId);
          return (
            known ?? {
              id: link.pyrolysisBatchServerId,
              batch_number: link.batchNumber,
              kontikki_id: "",
              kontikki_code: link.kontikkiCode ?? "",
              zone_name: link.zoneName,
              source: "server" as const,
              localBatchId: link.pyrolysisBatchLocalId,
            }
          );
        });
        await setApplicationPyrolysisLinks(entryId, [...kept, batch]);
        showQrScanned(producedBatchStoredId(batch));
        await loadEntry();
        return;
      }
      if (entry.bagLinks.some((link) => link.qrCode === packed.qrCode)) {
        Alert.alert("Already scanned", "This bag is already on this application.");
        return;
      }
      if (await bagAlreadyDelivered(packed.qrCode, entryId)) {
        Alert.alert("Already applied", "This bag is already applied on another farm.");
        return;
      }
      await setApplicationBagLinks(entryId, [
        ...entry.bagLinks.map((link) => ({
          id: link.packedBagLocalId ?? "",
          serverId: null,
          operatorId: entry.operatorId,
          qrCode: link.qrCode,
          weightKg: link.weightKg,
          productionBatchLabel: link.productionBatchLabel,
          pyrolysisBatchLocalId: null,
          pyrolysisBatchServerId: link.pyrolysisBatchServerId,
          protocol: null,
          kontikkiCode: link.kontikkiCode,
          batchNumber: link.batchNumber,
          qrPhotoLocalUri: null,
          qrPhotoUrl: null,
          qrPhotoMetadataJson: null,
          packPhotoLocalUri: null,
          packPhotoUrl: null,
          packPhotoMetadataJson: null,
          weighPhotoLocalUri: null,
          weighPhotoUrl: null,
          weighPhotoMetadataJson: null,
          status: "submitted",
          uploadStatus: "local",
          syncError: null,
          packedAt: null,
          createdAt: 0,
          updatedAt: 0,
        })),
        packed,
      ]);
      showQrScanned(packed.qrCode);
      await loadEntry();
    } catch (err) {
      Alert.alert("Bag QR", err instanceof Error ? err.message : "Could not read the bag QR.");
    } finally {
      setScanningBag(false);
    }
  }

  async function removeScannedBag(qrCode: string) {
    await removeApplicationBagLink(entryId, qrCode);
    await loadEntry();
  }

  async function removeStoredBatch(batchId: string) {
    if (!entry) return;
    const kept = entry.pyrolysisLinks
      .filter((link) => link.pyrolysisBatchServerId !== batchId)
      .map((link) => {
        const known = producedBatches.find((item) => item.id === link.pyrolysisBatchServerId);
        return (
          known ?? {
            id: link.pyrolysisBatchServerId,
            batch_number: link.batchNumber,
            kontikki_id: "",
            kontikki_code: link.kontikkiCode ?? "",
            zone_name: link.zoneName,
            source: "server" as const,
            localBatchId: link.pyrolysisBatchLocalId,
          }
        );
      });
    await setApplicationPyrolysisLinks(entryId, kept);
    await loadEntry();
  }

  async function handlePhotoCapture() {
    if (!isEditable) return;

    try {
      setCapturingKey("photo");
      const captured = await captureAndSaveFieldPhoto();
      if (!captured) return;
      const check = photoCheck(captured.metadata.latitude, captured.metadata.longitude);
      if (check.ok === false) {
        Alert.alert(check.title, check.message);
        return;
      }

      queueAutoSave({
        mediaType: "photo",
        mediaLocalUri: captured.uri,
        mediaMetadata: captured.metadata,
      });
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

  async function handleVideoCapture() {
    if (!isEditable) return;

    try {
      setCapturingKey("video");
      const captured = await captureApplicationVideo({ requireLocation: true });
      if (!captured) return;
      const check = photoCheck(captured.metadata.latitude, captured.metadata.longitude);
      if (check.ok === false) {
        Alert.alert(check.title, check.message);
        return;
      }

      queueAutoSave({
        mediaType: "video",
        mediaLocalUri: captured.uri,
        mediaMetadata: captured.metadata,
      });
    } catch (err) {
      Alert.alert(
        "Camera",
        err instanceof Error ? err.message : "Could not capture video.",
      );
    } finally {
      setCapturingKey(null);
    }
  }

  async function handleSubmit() {
    if (kilnUses?.hub && kilnUses.mobile && !pathChoice) {
      Alert.alert("Choose what you are applying", "Choose mixed biochar or a mobile kiln run.");
      return;
    }
    const check = photoCheck(entry?.mediaMetadata?.latitude, entry?.mediaMetadata?.longitude);
    if (check.ok === false) {
      Alert.alert(check.title, check.message);
      return;
    }
    if (!selectedField || (entry?.applicationBoundary.length ?? 0) < 3) {
      Alert.alert(
        "Draw the applied area",
        "Choose the farm and draw where the biochar was applied before submitting.",
      );
      return;
    }

    setSubmitting(true);
    try {
      await submitApplicationEntry(entryId);
      await loadEntry();
      Alert.alert(
        "Submitted",
        "Application entry saved on device and queued for cloud sync.",
        [{ text: "OK", onPress: () => navigation.navigate("ApplicationDashboard") }],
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
        <ScreenHeader title="Application entry" onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScreenHeader title="Application entry" onBack={() => navigation.goBack()} />
      <KeyboardSafeScroll
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        {kilnUses?.hub && kilnUses.mobile ? (
          <View style={styles.sectionCard}>
            <FormPicker
              label="What are you applying? *"
              value={pathChoice ?? ""}
              options={[
                { value: "mobile", label: "Mobile kiln runs" },
                { value: "hub", label: "Mixed biochar" },
              ]}
              onValueChange={(value) =>
                setPathChoice(value === "mobile" ? "mobile" : value === "hub" ? "hub" : null)
              }
              enabled={isEditable}
            />
          </View>
        ) : null}

        {kilnUses?.hub || applyPath === "mobile" ? null : (
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Bags applied *</Text>
          <Text style={styles.sectionHint}>
            Scan the QR on each bag. These bags are mixed into this farmer's soil.
            Then select the farmer and draw the plot where it is applied.
          </Text>
          {entry.bagLinks.length === 0 && entry.pyrolysisLinks.length === 0 ? (
            <Text style={styles.metaLine}>No bags scanned yet.</Text>
          ) : (
            <>
              {entry.pyrolysisLinks.map((link) => {
                const batch = producedBatches.find((item) => item.id === link.pyrolysisBatchServerId);
                const storedId = batch
                  ? producedBatchStoredId(batch)
                  : link.batchNumber || link.kontikkiCode || link.pyrolysisBatchServerId;
                return (
                  <View key={link.id} style={styles.bagRow}>
                    <View style={styles.bagCopy}>
                      <Text style={styles.bagId} selectable>
                        {storedId}
                      </Text>
                      <Text style={styles.metaLine}>
                        {[link.kontikkiCode, link.zoneName].filter(Boolean).join(" · ")}
                      </Text>
                    </View>
                    {isEditable ? (
                      <Pressable
                        style={styles.removeBag}
                        onPress={() => void removeStoredBatch(link.pyrolysisBatchServerId)}
                      >
                        <Text style={styles.removeBagText}>Remove</Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
              {entry.bagLinks.map((link) => (
              <View key={link.id} style={styles.bagRow}>
                <View style={styles.bagCopy}>
                  <Text style={styles.bagId} selectable>
                    {link.qrCode}
                  </Text>
                  <Text style={styles.metaLine}>
                    {[
                      link.weightKg != null ? `${link.weightKg} kg` : null,
                      link.productionBatchLabel,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
                {isEditable ? (
                  <Pressable
                    style={styles.removeBag}
                    onPress={() => void removeScannedBag(link.qrCode)}
                  >
                    <Text style={styles.removeBagText}>Remove</Text>
                  </Pressable>
                ) : null}
              </View>
              ))}
            </>
          )}
          <Text style={styles.areaText}>
            Delivered{" "}
            {entry.bagLinks.reduce((sum, link) => sum + (link.weightKg ?? 0), 0).toFixed(3)} kg
          </Text>
          <Text style={styles.metaLine}>
            Production batch{" "}
            {[...new Set(entry.bagLinks.map((link) => link.productionBatchLabel).filter(Boolean))].join(
              ", ",
            ) || "—"}
          </Text>
          <FormInput
            label="Buyer name *"
            placeholder="Who received the biochar"
            value={entry.buyerName ?? ""}
            onChangeText={(text) => queueAutoSave({ buyerName: text || null })}
            editable={isEditable}
          />
          <FormInput
            label="Buyer contact *"
            placeholder="Phone or other contact"
            value={entry.buyerContact ?? ""}
            onChangeText={(text) => queueAutoSave({ buyerContact: text || null })}
            editable={isEditable}
          />
          {isEditable ? (
            <PrimaryButton
              title={scanningBag ? "Scanning…" : "Scan bag QR"}
              loading={scanningBag}
              onPress={() => void handleScanBag()}
            />
          ) : null}
        </View>
        )}

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Entry started</Text>
          <Text style={styles.metaLine}>
            {new Date(entry.appliedAt).toLocaleDateString()} ·{" "}
            {new Date(entry.appliedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </Text>

          <View style={styles.locationHeaderRow}>
            <Text style={styles.sectionTitle}>Location</Text>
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
                styles.mediaBtn,
                pressed && styles.mediaBtnPressed,
              ]}
              onPress={() => captureLocation(true)}
              disabled={!isEditable || locationLoading}
            >
              <Text style={styles.mediaBtnText}>
                {locationLoading
                  ? "Getting GPS…"
                  : entry.locationLat != null
                    ? "Retry GPS"
                    : "Use GPS"}
              </Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.mediaBtn,
                pressed && styles.mediaBtnPressed,
              ]}
              onPress={openMapPicker}
              disabled={!isEditable}
            >
              <Text style={styles.mediaBtnText}>Pick on map</Text>
            </Pressable>
          </View>

          {saving ? <Text style={styles.saveHint}>Saving…</Text> : null}
        </View>

        <View style={styles.sectionCard}>
          <FormPicker
            label="Farmer *"
            value={entry.farmId ?? ""}
            options={farmerOptions}
            onValueChange={handleFarmerChange}
            enabled={isEditable}
            searchable
            searchPlaceholder="Search farmer or village"
            emptyText={
              applyPath === "hub"
                ? "No farmers are on this phone yet. Connect once so onboarded farmers can be selected."
                : applyPath === "mobile"
                  ? "No farmers are on this phone yet. Connect once so onboarded farmers can be selected."
                  : "No onboarded farm with a mapped boundary is on this phone yet."
            }
          />
          {(applyPath === "hub" || applyPath === "mobile") && entry.farmId ? (
            <FormPicker
              label="Mixed biochar *"
              placeholder="Select a mix"
              value={entry.mixingEntryId ?? ""}
              options={mixesForFarmer.map((mix) => ({
                value: mix.id,
                label: mixOptionLabel(mix, applyPath),
                hint: mix.biocharKg != null ? `${mix.biocharKg} kg` : undefined,
              }))}
              onValueChange={(value) => queueAutoSave({ mixingEntryId: value || null })}
              enabled={isEditable}
              emptyText="No mixed biochar is left to apply for this farmer. A mix already applied is not listed."
            />
          ) : null}
          {(applyPath === "hub" || applyPath === "mobile") && entry.farmId && mixesForFarmer.length > 0 ? (
            <Text style={styles.metaLine}>
              Choose one mix. A mix already applied is not listed, and it cannot be applied again.
            </Text>
          ) : null}
          <FormPicker
            label="Farm plot *"
            value={entry.farmFieldId ?? ""}
            options={fieldOptions}
            onValueChange={handleFieldChange}
            enabled={isEditable && Boolean(selectedFarmer)}
            searchable
            searchPlaceholder="Search farm plot"
          />
          <Text style={styles.metaLine}>
            {farmerOptions.length === 0
              ? "No onboarded farmers are on this phone yet. Connect once, then choose the farmer and the farm plot."
              : selectedField
                ? `This farm is ${formatApplicationAcres(selectedField.area_acres)}.`
                : "Select the farmer, then the farm plot."}
          </Text>
          <Text style={styles.areaText}>
            {entry.applicationBoundary.length >= 3
              ? `Biochar applied on ${formatApplicationAcres(applicationAreaAcres(entry.applicationBoundary))}.`
              : "Draw the part of the farm where biochar was applied."}
          </Text>
          {isEditable ? (
            <PrimaryButton
              title={entry.applicationBoundary.length >= 3 ? "Redraw applied area" : "Draw applied area"}
              variant="outline"
              onPress={() => {
                if (!selectedField) {
                  Alert.alert("Select a farm", "Choose the farmer and the farm plot first.");
                  return;
                }
                void openMapPickerIfOnline(() => {
                  Alert.alert(
                    "Offline",
                    "Drawing the applied area needs an internet connection for the map.",
                  );
                }).then((opened) => {
                  if (opened) setPolygonVisible(true);
                });
              }}
            />
          ) : null}
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Media *</Text>
          <Text style={styles.sectionHint}>
            Take the photo inside this farm, within 100 m of the area where biochar was applied.
          </Text>

          {entry.mediaType && mediaPreviewUri ? (
            <View style={styles.previewBox}>
              {entry.mediaType === "photo" ? (
                <View style={styles.photoPreviewWrap}>
                  <Image source={{ uri: mediaPreviewUri }} style={styles.photoPreview} resizeMode="cover" />
                  {isEditable ? (
                    <PhotoRemoveBadge
                      onPress={() =>
                        queueAutoSave({
                          mediaType: null,
                          mediaLocalUri: null,
                          mediaUrl: null,
                          mediaMetadata: null,
                        })
                      }
                    />
                  ) : null}
                </View>
              ) : (
                <View style={styles.videoPreview}>
                  {isEditable ? (
                    <PhotoRemoveBadge
                      onPress={() =>
                        queueAutoSave({
                          mediaType: null,
                          mediaLocalUri: null,
                          mediaUrl: null,
                          mediaMetadata: null,
                        })
                      }
                    />
                  ) : null}
                  <Text style={styles.videoPreviewTitle}>Video saved on device</Text>
                  <Text style={styles.videoPreviewMeta} numberOfLines={2}>
                    {mediaPreviewUri.split("/").pop()}
                  </Text>
                </View>
              )}
              <Text style={styles.mediaTypeLabel}>
                {entry.mediaType === "photo" ? "Photo" : "Video"} attached
              </Text>
            </View>
          ) : (
            <Text style={styles.metaLine}>No media captured yet.</Text>
          )}

          {entry.mediaMetadata && entry.mediaType === "photo" ? (
            <Text style={styles.metaLine}>
              GPS: {entry.mediaMetadata.latitude.toFixed(6)}, {entry.mediaMetadata.longitude.toFixed(6)}
              {" · "}
              {entry.mediaMetadata.captured_at.slice(0, 19).replace("T", " ")} IST
            </Text>
          ) : null}

          <View style={styles.mediaActions}>
            <Pressable
              style={({ pressed }) => [
                styles.mediaBtn,
                entry.mediaType === "photo" && styles.mediaBtnActive,
                pressed && styles.mediaBtnPressed,
              ]}
              onPress={handlePhotoCapture}
              disabled={!isEditable || capturingKey === "photo"}
            >
              {capturingKey === "photo" ? (
                <ActivityIndicator size="small" color={colors.brunswick} />
              ) : (
                <Text style={styles.mediaBtnText}>Take photo</Text>
              )}
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.mediaBtn,
                entry.mediaType === "video" && styles.mediaBtnActive,
                pressed && styles.mediaBtnPressed,
              ]}
              onPress={handleVideoCapture}
              disabled={!isEditable || capturingKey === "video"}
            >
              {capturingKey === "video" ? (
                <ActivityIndicator size="small" color={colors.brunswick} />
              ) : (
                <Text style={styles.mediaBtnText}>Record video</Text>
              )}
            </Pressable>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <FormInput
            label="Comments (optional)"
            placeholder="Any observations about this application"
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
            title={submitting ? "Submitting…" : "Submit application entry"}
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

      <PolygonMapperModal
        visible={polygonVisible}
        title="Applied area"
        hint="The dark outline is the farm. Tap inside it to mark where the biochar was applied."
        initialLatitude={entry.locationLat}
        initialLongitude={entry.locationLng}
        initialPoints={entry.applicationBoundary}
        farmOutline={selectedField?.boundary ?? []}
        onClose={() => setPolygonVisible(false)}
        onConfirm={(points) => {
          setPolygonVisible(false);
          if (!selectedField || !applicationPolygonInsideFarm(points, selectedField.boundary)) {
            Alert.alert(
              "Outside the farm",
              "Draw the applied area inside the farm boundary shown on the map.",
            );
            return;
          }
          queueAutoSave({
            applicationBoundary: points,
            mediaType: null,
            mediaLocalUri: null,
            mediaMetadata: null,
          });
        }}
      />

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
      <QrScannedNotice code={qrNotice} />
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
    fontSize: 13,
    color: colors.textSecondary,
  },
  metaLine: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  areaText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.text,
  },
  bagRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 48,
  },
  bagCopy: { flex: 1, gap: spacing.xs },
  bagId: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    color: colors.text,
  },
  removeBag: {
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  removeBagText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.error,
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
  locationText: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.text,
  },
  previewBox: {
    gap: spacing.xs,
  },
  photoPreviewWrap: {
    position: "relative",
  },
  photoPreview: {
    width: "100%",
    height: 180,
    borderRadius: radius.sm,
    backgroundColor: colors.chalk,
  },
  videoPreview: {
    width: "100%",
    minHeight: 100,
    borderRadius: radius.sm,
    backgroundColor: colors.chalk,
    padding: spacing.md,
    justifyContent: "center",
    position: "relative",
  },
  videoPreviewTitle: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.brunswick,
  },
  videoPreviewMeta: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  mediaTypeLabel: {
    fontFamily: fonts.medium,
    fontSize: 12,
    color: colors.success,
  },
  mediaActions: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  mediaBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: spacing.sm,
    alignItems: "center",
    backgroundColor: colors.chalk,
  },
  mediaBtnActive: {
    borderColor: colors.brunswick,
    backgroundColor: colors.white,
  },
  mediaBtnPressed: {
    opacity: 0.85,
  },
  mediaBtnText: {
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.brunswick,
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
