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
  sampleQrCodesMatch,
  type ApplicationFarmerOption,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import FormInput from "../components/FormInput";
import FormPicker from "../components/FormPicker";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
import SyncStatusBadge, { syncBadgeState } from "../components/SyncStatusBadge";
import { subscribeSyncEvents } from "../services/syncService";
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
import { lookupPackedBagForDelivery } from "../services/packingService";
import { directoryKilnUses } from "../services/phoneDirectory";
import { useQrScanner } from "../hooks/useQrScanner";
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
  const { scanQr, scanner } = useQrScanner({
    title: "Scan the bag QR",
    hint: "Hold the sticker inside the frame. The ID is read as soon as the QR is clear.",
  });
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
  const loadEntry = useCallback(async (replaceDraft = false) => {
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
  }, [entryId]);

  useEffect(() => {
    const unsubscribe = subscribeSyncEvents((event) => {
      if (
        event.type === "applicationSyncComplete" ||
        event.type === "applicationSyncStart" ||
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
    if (!entry || !isEditable || !applyPath) return;
    if (applyPath === "mobile" && entry.kilnUse !== "mobile") {
      void (async () => {
        await updateApplicationEntryLocal(entryId, { kilnUse: "mobile" });
        await setApplicationBagLinks(entryId, []);
        await setApplicationPyrolysisLinks(entryId, []);
        await loadEntry(true);
      })();
    }
    if (applyPath === "hub" && entry.kilnUse !== "hub") {
      void (async () => {
        await updateApplicationEntryLocal(entryId, { kilnUse: "hub" });
        await setApplicationBagLinks(entryId, []);
        await setApplicationPyrolysisLinks(entryId, []);
        await loadEntry(true);
      })();
    }
  }, [applyPath, entry?.id, entry?.kilnUse, entryId, isEditable, loadEntry]);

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
        await loadEntry(true);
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
      await loadEntry(true);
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
        } catch (err) {
          console.warn("[application] auto-save failed:", err);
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
    if (!entry.farmId) {
      Alert.alert("Select the farmer", "Choose the farmer first, then scan the packed bags.");
      return;
    }
    try {
      setScanningBag(true);
      const code = await scanQr();
      if (!code) return;
      const packed = await lookupPackedBagForDelivery(code);
      if (entry.bagLinks.some((link) => sampleQrCodesMatch(link.qrCode, packed.qrCode))) {
        Alert.alert("Already scanned", "This packed bag is already on this delivery.");
        return;
      }
      if (await bagAlreadyDelivered(packed.qrCode ?? "", entryId)) {
        Alert.alert("Already delivered", "This packed bag is already delivered to a farmer.");
        return;
      }
      await setApplicationBagLinks(entryId, [
        ...entry.bagLinks.map((link) => ({
          id: link.packedBagLocalId ?? "",
          serverId: null,
          operatorId: entry.operatorId,
          qrCode: link.qrCode,
          extraQrCodes: [],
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
      await loadEntry(true);
    } catch (err) {
      Alert.alert("Bag QR", err instanceof Error ? err.message : "Could not read the bag QR.");
    } finally {
      setScanningBag(false);
    }
  }

  async function removeScannedBag(qrCode: string) {
    await removeApplicationBagLink(entryId, qrCode);
    await loadEntry(true);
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
            cluster_name: link.clusterName,
            source: "server" as const,
            localBatchId: link.pyrolysisBatchLocalId,
          }
        );
      });
    await setApplicationPyrolysisLinks(entryId, kept);
    await loadEntry(true);
  }

  async function handlePhotoCapture() {
    if (!isEditable) return;

    try {
      setCapturingKey("photo");
      const captured = await captureAndSaveFieldPhoto();
      if (!captured) return;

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
    setSubmitting(true);
    try {
      await submitApplicationEntry(entryId);
      await loadEntry(true);
      Alert.alert(
        "Submitted",
        "Delivery saved on this phone.",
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
        <ScreenHeader title="Delivery" onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScreenHeader title="Delivery" onBack={() => navigation.goBack()} />
      {scanner}
      <KeyboardSafeScroll
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        <View style={styles.sectionCard}>
          <FormPicker
            label="Farmer *"
            value={entry.farmId ?? ""}
            options={farmerOptions}
            onValueChange={handleFarmerChange}
            enabled={isEditable}
            searchable
            searchPlaceholder="Search farmer or village"
            emptyText="No farmers are on this phone yet. Connect once so onboarded farmers can be selected."
          />
        </View>
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Packed bags *</Text>
          <Text style={styles.areaText}>
            {entry.bagLinks.length} bag{entry.bagLinks.length === 1 ? "" : "s"} delivered
          </Text>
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
                <Pressable style={styles.removeBag} onPress={() => void removeScannedBag(link.qrCode)}>
                  <Text style={styles.removeBagText}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
          {isEditable ? (
            <PrimaryButton
              title={scanningBag ? "Scanning…" : "Scan packed bag"}
              loading={scanningBag}
              onPress={() => void handleScanBag()}
            />
          ) : null}
        </View>
        <View style={styles.sectionCard}>
          <PyrolysisPhotoSlot
            label="Delivery photo"
            required
            localUri={entry.mediaType === "photo" ? entry.mediaLocalUri : null}
            remoteUrl={entry.mediaType === "photo" ? entry.mediaUrl : null}
            metadata={entry.mediaMetadata}
            capturing={capturingKey === "photo"}
            onCapture={() => void handlePhotoCapture()}
            onRemove={
              isEditable
                ? () =>
                    queueAutoSave({
                      mediaType: null,
                      mediaLocalUri: null,
                      mediaUrl: null,
                      mediaMetadata: null,
                    })
                : undefined
            }
          />
        </View>
        {isEditable ? (
          <PrimaryButton
            title={submitting ? "Submitting…" : "Submit"}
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
          </View>
        )}
      </KeyboardSafeScroll>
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
