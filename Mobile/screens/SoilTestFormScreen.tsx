import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Text,
  ScrollView,
  StyleSheet,
  Alert,
  Pressable,
  View,
} from "react-native";
import {
  MIN_SOIL_SAMPLE_SITES,
  completedSoilSampleSites,
  createSoilSampleSites,
  hasMappedBoundary,
  soilSampleSiteName,
  type SoilSampleSite,
} from "@krishecarbon/shared";
import { ScreenShell } from "../components/ScreenHeader";
import FormDateField from "../components/FormDateField";
import FormPicker from "../components/FormPicker";
import FormInput from "../components/FormInput";
import PrimaryButton from "../components/PrimaryButton";
import FarmerPicker from "../components/FarmerPicker";
import SupervisorClusterPicker, {
  asksWhichCluster,
  useAssignedClusters,
} from "../components/SupervisorClusterPicker";
import {
  listFieldsForFarmer,
  saveSoilTestLocal,
  soilFarmContaining,
} from "../services/farmersNetworkService";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import { pullFarmFieldsForFarmer } from "../services/farmerNetworkSync";
import { getUserProfile, type UserProfile } from "../services/userProfile";
import { processSyncQueue } from "../services/syncService";
import { generateId } from "../database/sqlHelpers";
import type { FarmField } from "../database/types";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import PhotoSlot from "../components/PhotoSlot";
import { usePersistedForm } from "../hooks/usePersistedForm";

class OutsideFarmError extends Error {}

function relabelSites(sites: SoilSampleSite[]): SoilSampleSite[] {
  return sites.map((site, index) => ({
    ...site,
    name: soilSampleSiteName(index),
  }));
}

function emptySoilForm(farmerId: string) {
  return {
    selectedFarmerId: farmerId,
    fieldIds: [] as string[],
    sampleDate: new Date().toISOString().slice(0, 10),
    sampleLat: null as number | null,
    sampleLng: null as number | null,
    samplePhotoUri: "" as string,
    sampleCapturedAt: "" as string,
    infoSheetPhotoUri: "" as string,
    infoSheetLat: null as number | null,
    infoSheetLng: null as number | null,
    infoSheetCapturedAt: "" as string,
    lastCrop: "" as string,
    nextCrop: "" as string,
    sampleSites: createSoilSampleSites(),
  };
}

function isSupervisorRole(role: string) {
  return role === "supervisor" || role === "admin" || role === "manager";
}

export default function SoilTestFormScreen({ route, navigation }) {
  const paramFarmerId = route.params?.farmerId ?? "";
  const assignedClusters = useAssignedClusters();
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [farmerFields, setFarmerFields] = useState<FarmField[]>([]);
  const [capturingKey, setCapturingKey] = useState<string | null>(null);
  const [savedCode, setSavedCode] = useState<string | null>(null);
  const [capturingSheet, setCapturingSheet] = useState(false);
  const [farmsLoading, setFarmsLoading] = useState(false);
  const [farmsOffline, setFarmsOffline] = useState(false);
  const [draftDismissed, setDraftDismissed] = useState(false);
  const {
    value: form,
    setValue: setForm,
    hydrated,
    restoredFromDraft,
    clearDraft,
    adoptBaseline,
  } = usePersistedForm("soil-test", emptySoilForm(paramFarmerId));
  const farmerId = form.selectedFarmerId;
  const role = profile?.role || "";
  const isSupervisor = isSupervisorRole(role);

  useEffect(() => {
    if (!hydrated || restoredFromDraft) return;
    if (paramFarmerId) {
      setForm((prev) => ({ ...prev, selectedFarmerId: paramFarmerId }));
    }
  }, [paramFarmerId, hydrated, restoredFromDraft, setForm]);

  useEffect(() => {
    getUserProfile()
      .then(setProfile)
      .catch(() => {});
  }, []);

  const sampleSites = Array.isArray(form.sampleSites)
    ? form.sampleSites
    : createSoilSampleSites();
  const completedSites = completedSoilSampleSites(sampleSites).length;

  const activeFields = useMemo(
    () => farmerFields.filter((field) => field.status === "active"),
    [farmerFields],
  );
  const mappedFields = useMemo(
    () => activeFields.filter((field) => hasMappedBoundary(field.boundaryGeojson)),
    [activeFields],
  );
  const unmappedCount = activeFields.length - mappedFields.length;
  const selectedFields = useMemo(
    () => mappedFields.filter((field) => form.fieldIds.includes(field.id)),
    [mappedFields, form.fieldIds],
  );
  const fieldOptions = useMemo(
    () =>
      mappedFields.map((field) => ({
        value: field.id,
        label: `${field.fieldCode} · ${field.ownershipType} · ${field.calculatedArea ?? "?"} ac`,
      })),
    [mappedFields],
  );

  /** Fetch only the selected farmer's farms; fall back to what is on the phone. */
  const loadFields = useCallback(async () => {
    if (!farmerId) {
      setFarmerFields([]);
      setForm((p) => ({ ...p, fieldIds: [] }));
      return;
    }
    setFarmsLoading(true);
    try {
      await pullFarmFieldsForFarmer(farmerId);
      setFarmsOffline(false);
    } catch {
      setFarmsOffline(true);
    }
    const list = await listFieldsForFarmer(farmerId).finally(() => setFarmsLoading(false));
    setFarmerFields(list);
    const usable = list.filter(
      (field) => field.status === "active" && hasMappedBoundary(field.boundaryGeojson),
    );
    setForm((current) => {
      const kept = current.fieldIds.filter((id) => usable.some((field) => field.id === id));
      const onlyPlot = kept.length === 0 && usable.length === 1;
      const next = {
        ...current,
        fieldIds: onlyPlot ? [usable[0].id] : kept,
      };
      const entered =
        Boolean(
          current.samplePhotoUri ||
            current.infoSheetPhotoUri ||
            current.lastCrop.trim() ||
            current.nextCrop.trim() ||
            current.sampleLat != null ||
            current.infoSheetLat != null ||
            current.sampleSites.some(
              (site) => site.photo_uri || site.photo_url || site.latitude != null,
            ),
        ) || current.fieldIds.length > 0;
      if (!entered) adoptBaseline(next);
      return next;
    });
  }, [farmerId, setForm, adoptBaseline]);

  useEffect(() => {
    if (!hydrated) return;
    loadFields().catch(() => {});
  }, [loadFields, hydrated]);

  const hasPhotos =
    completedSites > 0 || Boolean(form.samplePhotoUri) || Boolean(form.infoSheetPhotoUri);

  function resetPhotos<T extends typeof form>(prev: T): T {
    return {
      ...prev,
      sampleSites: createSoilSampleSites(),
      samplePhotoUri: "",
      sampleLat: null,
      sampleLng: null,
      sampleCapturedAt: "",
      infoSheetPhotoUri: "",
      infoSheetLat: null,
      infoSheetLng: null,
      infoSheetCapturedAt: "",
    };
  }

  /** Photos belong to one farmer's farm, so switching farmer clears them. */
  function changeFarmer(id: string) {
    if (id === farmerId) return;
    const apply = () =>
      setForm((prev) => ({ ...resetPhotos(prev), selectedFarmerId: id, fieldIds: [] }));
    if (!hasPhotos || !farmerId) {
      apply();
      return;
    }
    Alert.alert(
      "Change farmer?",
      "Photos already taken belong to the current farmer's farm and will be removed.",
      [
        { text: "Keep farmer", style: "cancel" },
        { text: "Change farmer", style: "destructive", onPress: apply },
      ],
    );
  }

  function discardDraft() {
    Alert.alert(
      "Delete this draft?",
      "The farmer, farm and photos entered so far will be removed from this form.",
      [
        { text: "Keep draft", style: "cancel" },
        {
          text: "Delete draft",
          style: "destructive",
          onPress: async () => {
            await clearDraft();
            setForm(emptySoilForm(""));
            setFarmerFields([]);
            setDraftDismissed(true);
          },
        },
      ],
    );
  }

  /** Dig-point photos that are not inside the selected farm. */
  function photosOutsideFarm(): string[] {
    const outside: string[] = [];
    for (const site of completedSoilSampleSites(sampleSites)) {
      if (!farmLabelFor(site.latitude, site.longitude)) outside.push(site.name);
    }
    return outside;
  }

  function farmLabelFor(latitude: number | null | undefined, longitude: number | null | undefined) {
    if (latitude == null || longitude == null) return null;
    return soilFarmContaining(selectedFields, latitude, longitude)?.fieldCode ?? null;
  }

  function outsideMessage() {
    const farms = selectedFields.map((field) => field.fieldCode).join(", ");
    return `This photo was taken outside the selected farm (${farms}). Walk inside the farm boundary and take it again.`;
  }

  async function capturePhotoInsideFarm(key: string) {
    if (selectedFields.length === 0) {
      Alert.alert("Select a farm", "Choose the farm you are sampling before taking photos.");
      return null;
    }
    try {
      setCapturingKey(key);
      return await captureAndSaveFieldPhoto({
        preciseLocation: true,
        validate: (metadata) => {
          if (!soilFarmContaining(selectedFields, metadata.latitude, metadata.longitude)) {
            throw new OutsideFarmError(outsideMessage());
          }
        },
      });
    } catch (err) {
      if (err instanceof OutsideFarmError) {
        Alert.alert("Not inside the farm", err.message);
      } else {
        Alert.alert("Photo", err instanceof Error ? err.message : String(err));
      }
      return null;
    } finally {
      setCapturingKey(null);
    }
  }

  async function captureSitePhoto(siteId: string) {
    const captured = await capturePhotoInsideFarm(siteId);
    if (!captured) return;
    setForm((prev) => ({
      ...prev,
      sampleSites: prev.sampleSites.map((site) =>
        site.id === siteId
          ? {
              ...site,
              photo_uri: captured.uri,
              latitude: captured.metadata.latitude,
              longitude: captured.metadata.longitude,
              captured_at: captured.metadata.captured_at,
              sha256: captured.metadata.sha256 ?? null,
            }
          : site,
      ),
    }));
  }

  function clearSite(site: SoilSampleSite): SoilSampleSite {
    return {
      ...site,
      photo_uri: null,
      photo_url: null,
      latitude: null,
      longitude: null,
      captured_at: null,
      sha256: null,
    };
  }

  function removeSitePhoto(siteId: string) {
    setForm((prev) => ({
      ...prev,
      sampleSites: prev.sampleSites.map((site) =>
        site.id === siteId ? clearSite(site) : site,
      ),
    }));
  }

  async function captureMixedSamplePhoto() {
    if (selectedFields.length === 0) {
      Alert.alert("Select a farm", "Choose the farm you are sampling before taking photos.");
      return;
    }
    try {
      setCapturingKey("mixed");
      const captured = await captureAndSaveFieldPhoto({ preciseLocation: true });
      if (!captured) return;
      setForm((p) => ({
        ...p,
        samplePhotoUri: captured.uri,
        sampleLat: captured.metadata.latitude,
        sampleLng: captured.metadata.longitude,
        sampleCapturedAt: captured.metadata.captured_at,
      }));
    } catch (err) {
      Alert.alert("Photo", err instanceof Error ? err.message : String(err));
    } finally {
      setCapturingKey(null);
    }
  }

  /** The info sheet is evidence too: watermarked and GPS-tagged, but it may be filled in off the farm. */
  async function captureInfoSheetPhoto() {
    try {
      setCapturingSheet(true);
      const captured = await captureAndSaveFieldPhoto({ preciseLocation: true });
      if (!captured) return;
      setForm((p) => ({
        ...p,
        infoSheetPhotoUri: captured.uri,
        infoSheetLat: captured.metadata.latitude,
        infoSheetLng: captured.metadata.longitude,
        infoSheetCapturedAt: captured.metadata.captured_at,
      }));
    } catch (err) {
      Alert.alert("Photo", err instanceof Error ? err.message : String(err));
    } finally {
      setCapturingSheet(false);
    }
  }

  /** Changing farms drops any photo that is not inside the new selection. */
  function changeFarms(values: string[]) {
    const nextFields = mappedFields.filter((field) => values.includes(field.id));
    const inside = (lat: number | null | undefined, lng: number | null | undefined) =>
      lat != null && lng != null && Boolean(soilFarmContaining(nextFields, lat, lng));
    const outsideSiteIds = new Set(
      sampleSites
        .filter(
          (site) =>
            (site.photo_uri || site.photo_url) && !inside(site.latitude, site.longitude),
        )
        .map((site) => site.id),
    );
    setForm((prev) => ({
      ...prev,
      fieldIds: values,
      sampleSites: prev.sampleSites.map((site) =>
        outsideSiteIds.has(site.id) ? clearSite(site) : site,
      ),
    }));
    if (outsideSiteIds.size > 0) {
      Alert.alert(
        "Photos removed",
        `${outsideSiteIds.size} sampling photo${outsideSiteIds.size === 1 ? " was" : "s were"} not inside the selected farm and must be retaken.`,
      );
    }
  }

  function addSamplingPoint() {
    setForm((prev) => ({
      ...prev,
      sampleSites: relabelSites([
        ...prev.sampleSites,
        {
          id: generateId(),
          name: soilSampleSiteName(prev.sampleSites.length),
          photo_uri: null,
          photo_url: null,
          latitude: null,
          longitude: null,
          captured_at: null,
        },
      ]),
    }));
  }

  function removeSamplingPoint(siteId: string) {
    setForm((prev) => {
      if (prev.sampleSites.length <= MIN_SOIL_SAMPLE_SITES) return prev;
      return {
        ...prev,
        sampleSites: relabelSites(
          prev.sampleSites.filter((site) => site.id !== siteId),
        ),
      };
    });
  }

  async function handleSave() {
    if (!farmerId) {
      Alert.alert("Required", "Select a farmer from the dropdown.");
      return;
    }
    if (selectedFields.length === 0) {
      Alert.alert("Required", "Select the farm this soil sample is taken from.");
      return;
    }
    const outside = photosOutsideFarm();
    if (outside.length > 0) {
      Alert.alert(
        "Not inside the farm",
        `${outside.join(", ")} ${outside.length === 1 ? "is" : "are"} not inside farm ${selectedFields[0].fieldCode}. Retake ${outside.length === 1 ? "it" : "them"} inside the farm boundary before saving.`,
      );
      return;
    }
    if (completedSites < MIN_SOIL_SAMPLE_SITES) {
      Alert.alert(
        "Required",
        `Take GPS-tagged photos at least ${MIN_SOIL_SAMPLE_SITES} sampling points, then mix the soil.`,
      );
      return;
    }
    if (!form.samplePhotoUri) {
      Alert.alert(
        "Required",
        "After mixing the soil from all points, take a photo of the mixed sample.",
      );
      return;
    }
    if (!form.infoSheetPhotoUri) {
      Alert.alert("Required", "Take a photo of the filled-in soil sample info sheet.");
      return;
    }
    if (!form.lastCrop?.trim() || !form.nextCrop?.trim()) {
      Alert.alert("Required", "Enter the last crop and the next crop for this farm.");
      return;
    }
    if (!profile) {
      Alert.alert("Error", "You must be signed in.");
      return;
    }

    try {
      setLoading(true);
      const saved = await saveSoilTestLocal(farmerId, {
        fieldIds: selectedFields.map((field) => field.id),
        sampleDate: form.sampleDate,
        sampleLat: form.sampleLat,
        sampleLng: form.sampleLng,
        samplePhotoUri: form.samplePhotoUri,
        infoSheetPhotoUri: form.infoSheetPhotoUri,
        infoSheetLat: form.infoSheetLat,
        infoSheetLng: form.infoSheetLng,
        lastCrop: form.lastCrop ?? "",
        nextCrop: form.nextCrop ?? "",
        sampleSites: sampleSites,
        submittedToSupervisorId: isSupervisor ? profile.id : null,
        submittedToSupervisorName: isSupervisor ? profile.full_name : null,
        collectedBy: profile.id,
        collectedByName: profile.full_name,
        collectedByRole: role || "climapreneur",
        collectorCode: profile.collector_code ?? null,
        status: isSupervisor ? "accepted" : "collected",
      });
      processSyncQueue();
      await clearDraft();
      setSavedCode(saved.sampleCode);
    } catch (err) {
      Alert.alert("Error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  if (!hydrated) {
    return <ScreenShell>{null}</ScreenShell>;
  }

  if (savedCode) {
    return (
      <ScreenShell>
        <View style={styles.doneWrap}>
          <Text style={styles.title}>Sample saved</Text>
          <Text style={styles.body}>Write this sample number on the sample bag:</Text>
          <View style={styles.codeCard}>
            <Text style={styles.code} selectable>
              {savedCode}
            </Text>
          </View>
          <Text style={styles.body}>
            {isSupervisor
              ? "The sample is ready to test."
              : "The sample is waiting for your supervisor to pick it up. Hand over the labelled bag."}
          </Text>
          <View style={styles.doneActions}>
            <PrimaryButton title="Done" onPress={() => navigation.goBack()} />
            <PrimaryButton
              title="View sample tracking"
              variant="outline"
              onPress={() => navigation.navigate("SoilSamplesInbox")}
            />
          </View>
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>Soil testing</Text>
        <Text style={styles.subtitle}>
          Pick the farmer and farm, photograph 4+ dig spots inside it, mix, photograph
          the mixed sample and the info sheet. Leaving keeps a draft.
        </Text>

        {restoredFromDraft && !draftDismissed && (farmerId || hasPhotos) ? (
          <View style={styles.draftBanner}>
            <Text style={styles.draftText}>
              Draft restored. Continue where you left off, or delete it to start again.
            </Text>
            <Pressable
              style={styles.draftDelete}
              onPress={discardDraft}
              accessibilityRole="button"
            >
              <Text style={styles.draftDeleteText}>Delete draft</Text>
            </Pressable>
          </View>
        ) : null}

        {!paramFarmerId && asksWhichCluster(assignedClusters.role) ? (
          <SupervisorClusterPicker
            clusters={assignedClusters.clusters}
            value={assignedClusters.clusterId}
            onChange={(id) => {
              assignedClusters.setClusterId(id);
              changeFarmer("");
            }}
          />
        ) : null}
        <FarmerPicker
          value={farmerId}
          onChange={changeFarmer}
          clusterId={
            !paramFarmerId &&
            !assignedClusters.loading &&
            asksWhichCluster(assignedClusters.role)
              ? assignedClusters.clusterId
              : undefined
          }
        />

        {farmerId && farmsLoading ? (
          <Text style={styles.hint}>Loading this farmer's farms…</Text>
        ) : farmerId && mappedFields.length === 0 ? (
          <View style={styles.blocked}>
            <Text style={styles.blockedTitle}>No mapped farm for this farmer</Text>
            <Text style={styles.hint}>
              {farmsOffline
                ? "Could not reach the server, and no mapped farm is saved on this phone. Connect to the internet and reopen, or map the farm in Farms onboarding."
                : "Add the farm and draw its boundary in Farms onboarding before taking a soil sample."}
            </Text>
          </View>
        ) : farmerId ? (
          <FormPicker
            label="Farm *"
            placeholder="Select the farm being sampled…"
            value={form.fieldIds[0] ?? ""}
            options={fieldOptions}
            onValueChange={(value) => changeFarms(value ? [value] : [])}
          />
        ) : null}
        {farmerId && farmsOffline && mappedFields.length > 0 ? (
          <Text style={styles.hint}>Offline: showing farms saved on this phone.</Text>
        ) : null}
        {farmerId && unmappedCount > 0 ? (
          <Text style={styles.hint}>
            {unmappedCount} farm{unmappedCount === 1 ? " is" : "s are"} hidden because
            {unmappedCount === 1 ? " its" : " their"} boundary is not mapped.
          </Text>
        ) : null}

        <FormDateField
          label="Sample date"
          value={form.sampleDate}
          onChange={(t) => setForm((p) => ({ ...p, sampleDate: t }))}
        />

        <FormInput
          label="Last crop *"
          placeholder="Crop harvested from this farm, e.g. Cotton"
          value={form.lastCrop ?? ""}
          onChangeText={(t) => setForm((p) => ({ ...p, lastCrop: t }))}
        />
        <FormInput
          label="Next crop *"
          placeholder="Crop the farmer will sow next, e.g. Maize"
          value={form.nextCrop ?? ""}
          onChangeText={(t) => setForm((p) => ({ ...p, nextCrop: t }))}
        />

        <Text style={styles.section}>
          Sampling points * ({completedSites}/{MIN_SOIL_SAMPLE_SITES} minimum)
        </Text>
        <Text style={styles.hint}>
          Each photo must be taken inside the selected farm. Minimum{" "}
          {MIN_SOIL_SAMPLE_SITES}.
        </Text>

        {sampleSites.map((site) => {
          const photoUri = site.photo_uri || site.photo_url;
          const farmCode = photoUri ? farmLabelFor(site.latitude, site.longitude) : null;
          return (
            <View key={site.id} style={styles.siteCard}>
              <PhotoSlot
                label={site.name}
                required
                uris={photoUri ? [photoUri] : []}
                capturing={capturingKey === site.id}
                onAdd={() => captureSitePhoto(site.id)}
                onRemove={() => removeSitePhoto(site.id)}
                addLabel={photoUri ? `Retake ${site.name} photo` : `Take ${site.name} GPS photo`}
                hint="Photograph this dig spot inside the farm."
                metadata={
                  photoUri
                    ? [
                        {
                          latitude: site.latitude,
                          longitude: site.longitude,
                          captured_at: site.captured_at,
                        },
                      ]
                    : undefined
                }
              />
              {farmCode ? (
                <Text style={styles.inside}>✓ Inside farm {farmCode}</Text>
              ) : photoUri && selectedFields.length > 0 ? (
                <Text style={styles.outside}>✕ Not inside the selected farm. Retake it.</Text>
              ) : null}
              {sampleSites.length > MIN_SOIL_SAMPLE_SITES ? (
                <Pressable
                  style={styles.textButton}
                  onPress={() => removeSamplingPoint(site.id)}
                >
                  <Text style={styles.textButtonLabel}>Remove {site.name}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}

        <Pressable style={styles.locBtn} onPress={addSamplingPoint}>
          <Text style={styles.locBtnText}>Add another sampling point</Text>
        </Pressable>

        <PhotoSlot
          label="Mixed sample photo"
          required
          uris={form.samplePhotoUri ? [form.samplePhotoUri] : []}
          capturing={capturingKey === "mixed"}
          onAdd={captureMixedSamplePhoto}
          onRemove={() =>
            setForm((p) => ({
              ...p,
              samplePhotoUri: "",
              sampleLat: null,
              sampleLng: null,
              sampleCapturedAt: "",
            }))
          }
          addLabel={
            form.samplePhotoUri
              ? "Retake mixed sample photo"
              : "Take mixed sample photo"
          }
          hint="Can be taken outside the farm. The place this photo was taken is saved."
          metadata={
            form.samplePhotoUri
              ? [
                  {
                    latitude: form.sampleLat,
                    longitude: form.sampleLng,
                    captured_at: form.sampleCapturedAt,
                  },
                ]
              : undefined
          }
        />
        {form.samplePhotoUri && form.sampleLat != null && form.sampleLng != null ? (
          farmLabelFor(form.sampleLat, form.sampleLng) ? (
            <Text style={styles.inside}>
              ✓ Inside farm {farmLabelFor(form.sampleLat, form.sampleLng)}. Location saved.
            </Text>
          ) : (
            <Text style={styles.noted}>
              Taken outside the farm. Location saved.
            </Text>
          )
        ) : null}

        <PhotoSlot
          label="Soil sample info sheet"
          required
          uris={form.infoSheetPhotoUri ? [form.infoSheetPhotoUri] : []}
          capturing={capturingSheet}
          onAdd={captureInfoSheetPhoto}
          onRemove={() =>
            setForm((p) => ({
              ...p,
              infoSheetPhotoUri: "",
              infoSheetLat: null,
              infoSheetLng: null,
              infoSheetCapturedAt: "",
            }))
          }
          addLabel={
            form.infoSheetPhotoUri ? "Retake info sheet photo" : "Take info sheet photo"
          }
          hint="Can be taken off the farm. The place this photo was taken is saved."
          metadata={
            form.infoSheetPhotoUri
              ? [
                  {
                    latitude: form.infoSheetLat,
                    longitude: form.infoSheetLng,
                    captured_at: form.infoSheetCapturedAt,
                  },
                ]
              : undefined
          }
        />

        <Text style={styles.hint}>
          {isSupervisor
            ? "On save you get a sample number for the bag. The sample is ready to test."
            : "On save you get a sample number for the bag. Your supervisor then picks the sample up."}
        </Text>

        <PrimaryButton title="Save soil sample" onPress={handleSave} loading={loading} />
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  title: {
    fontSize: typeScale.title,
    fontFamily: fonts.bold,
    color: colors.brunswick,
  },
  subtitle: {
    fontSize: typeScale.label,
    fontFamily: fonts.regular,
    color: colors.textSecondary,
    lineHeight: 18,
    marginBottom: spacing.sm,
  },
  body: {
    fontSize: typeScale.body,
    fontFamily: fonts.regular,
    color: colors.text,
    lineHeight: 22,
  },
  section: {
    marginTop: spacing.md,
    fontSize: typeScale.heading,
    fontFamily: fonts.medium,
    color: colors.brunswick,
  },
  locBtn: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.borderDark,
    borderRadius: radius.sm,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.chalk,
  },
  locBtnText: {
    fontFamily: fonts.medium,
    color: colors.brunswick,
    fontSize: typeScale.label,
  },
  hint: {
    fontSize: typeScale.label,
    fontFamily: fonts.regular,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  inside: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.success,
  },
  noted: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.textSecondary,
  },
  outside: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.error,
  },
  draftBanner: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.warningBg,
    gap: spacing.sm,
  },
  draftText: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.text,
    lineHeight: 18,
  },
  draftDelete: {
    minHeight: 48,
    alignSelf: "flex-start",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.error,
    backgroundColor: colors.white,
  },
  draftDeleteText: {
    fontSize: typeScale.label,
    fontFamily: fonts.bold,
    color: colors.error,
  },
  blocked: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDark,
    backgroundColor: colors.white,
    gap: spacing.xs,
  },
  blockedTitle: {
    fontSize: typeScale.body,
    fontFamily: fonts.bold,
    color: colors.brunswick,
  },
  siteCard: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.white,
  },
  textButton: {
    minHeight: 48,
    justifyContent: "center",
  },
  textButtonLabel: {
    fontFamily: fonts.medium,
    color: colors.textSecondary,
    fontSize: typeScale.label,
  },
  doneWrap: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  codeCard: {
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.brunswick,
    backgroundColor: colors.white,
    alignItems: "center",
  },
  code: {
    fontSize: typeScale.display,
    fontFamily: fonts.bold,
    color: colors.brunswick,
    letterSpacing: 1,
  },
  doneActions: {
    marginTop: "auto",
    gap: spacing.sm,
  },
});
