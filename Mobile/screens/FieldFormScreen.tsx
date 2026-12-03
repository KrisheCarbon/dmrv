import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Alert,
  Pressable,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import {
  FIELD_SEASONS,
  FIELD_WATER_SOURCES,
  formatFieldWaterSource,
  parseFieldWaterSource,
  CROP_OPTIONS,
  formatFieldCropName,
  parseFieldCropName,
  boundaryPointsToGeojson,
  farmAreasAreNearby,
  fieldSeasonLabel,
  formatHectaresFromAcres,
  isHarvestAfterSowing,
  normalizeFieldSeason,
  parseBoundaryGeojson,
  polygonAreaAcres,
  polygonCentroid,
  type GeoPoint,
} from "@krishecarbon/shared";
import { ScreenShell } from "../components/ScreenHeader";
import FormInput from "../components/FormInput";
import FormMultiSelectDropdown from "../components/FormMultiSelectDropdown";
import FormPicker from "../components/FormPicker";
import FormDateField from "../components/FormDateField";
import PrimaryButton from "../components/PrimaryButton";
import FarmerPicker from "../components/FarmerPicker";
import SupervisorClusterPicker, {
  asksWhichCluster,
  useAssignedClusters,
} from "../components/SupervisorClusterPicker";
import PolygonMapperModal from "../components/PolygonMapperModal";
import { openMapPickerIfOnline } from "../components/LocationPickerModal";
import {
  getFieldById,
  listFieldsForFarmer,
  remainingCultivatedAcres,
  saveCropLocal,
  saveFieldLocal,
} from "../services/farmersNetworkService";
import type { FarmField } from "../database/types";
import { getFarmerByIdLocal } from "../services/farmerService";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import { persistFarmFile } from "../utils/farmLocalFiles";
import { isLocalMediaUri } from "../utils/farmerNetworkPhotoUpload";
import { processSyncQueue } from "../services/syncService";
import { colors, fonts, spacing, radius } from "../constants/theme";
import PhotoSlot from "../components/PhotoSlot";
import { usePersistedForm } from "../hooks/usePersistedForm";

const OWNERSHIP = [
  { value: "Owned", label: "Owned" },
  { value: "Leased", label: "Leased" },
];

const WATER = FIELD_WATER_SOURCES.map((value) => ({ value, label: value }));

const SEASONS = FIELD_SEASONS.map((value) => ({
  value,
  label: fieldSeasonLabel(value),
}));

const CROP_PICKER = CROP_OPTIONS.map((crop) => ({ value: crop, label: crop }));

const EMPTY_FIELD = {
  ownershipType: "Owned",
  landReference: "",
  leaseStart: "",
  leaseEnd: "",
  latitude: null as number | null,
  longitude: null as number | null,
  calculatedArea: "",
  waterSource: "Rainfed",
  photos: [] as string[],
  notes: "",
  cropName: (CROP_OPTIONS[0] || "Cotton") as string,
  season: "Monsoon",
  sowingDate: "",
  harvestDate: "",
  cropPhotos: [] as string[],
};

type FieldFormDraft = {
  selectedFarmerId: string;
  field: typeof EMPTY_FIELD;
  boundaryPoints: GeoPoint[];
};

function isMediaUri(value: string): boolean {
  return /^(file:|content:|https?:)/i.test(value) || isLocalMediaUri(value);
}

function isImageUri(value: string): boolean {
  if (!isMediaUri(value)) return false;
  return !/\.pdf($|\?)/i.test(value);
}

function fileNameFromUri(uri: string): string {
  try {
    return decodeURIComponent(uri.split("/").pop()?.split("?")[0] || "Document");
  } catch {
    return "Document";
  }
}

export default function FieldFormScreen({ route, navigation }) {
  const paramFarmerId = route.params?.farmerId ?? "";
  const fieldId = route.params?.fieldId ?? null;
  const assignedClusters = useAssignedClusters();
  const [loading, setLoading] = useState(false);
  const [land, setLand] = useState({ cap: 0, used: 0, remaining: 0 });
  const [existingFields, setExistingFields] = useState<FarmField[]>([]);
  const [farmerName, setFarmerName] = useState("");
  const [polygonMapVisible, setPolygonMapVisible] = useState(false);
  const [capturing, setCapturing] = useState<"field" | "crop" | "doc" | null>(
    null,
  );
  const {
    value: draft,
    setValue: setDraft,
    hydrated,
    restoredFromDraft,
    clearDraft,
    adoptBaseline,
  } = usePersistedForm<FieldFormDraft>(
    fieldId ? `field-form:${fieldId}` : "field-form:new",
    {
      selectedFarmerId: paramFarmerId,
      field: EMPTY_FIELD,
      boundaryPoints: [],
    },
  );
  const selectedFarmerId = draft.selectedFarmerId;
  const field = {
    ...EMPTY_FIELD,
    ...draft.field,
    photos: Array.isArray(draft.field?.photos) ? draft.field.photos : [],
    cropPhotos: Array.isArray(draft.field?.cropPhotos)
      ? draft.field.cropPhotos
      : [],
  };
  const boundaryPoints = Array.isArray(draft.boundaryPoints)
    ? draft.boundaryPoints
    : [];

  function setSelectedFarmerId(next: string) {
    setDraft((prev) => ({ ...prev, selectedFarmerId: next }));
  }

  function setField(
    next:
      | typeof EMPTY_FIELD
      | ((prev: typeof EMPTY_FIELD) => typeof EMPTY_FIELD),
  ) {
    setDraft((prev) => {
      const current = {
        ...EMPTY_FIELD,
        ...prev.field,
        photos: Array.isArray(prev.field?.photos) ? prev.field.photos : [],
        cropPhotos: Array.isArray(prev.field?.cropPhotos)
          ? prev.field.cropPhotos
          : [],
      };
      return {
        ...prev,
        field: typeof next === "function" ? next(current) : next,
      };
    });
  }

  function setBoundaryPoints(
    next: GeoPoint[] | ((prev: GeoPoint[]) => GeoPoint[]),
  ) {
    setDraft((prev) => ({
      ...prev,
      boundaryPoints:
        typeof next === "function" ? next(prev.boundaryPoints) : next,
    }));
  }

  const farmerId = selectedFarmerId;
  const areaNum = Number(field.calculatedArea) || 0;
  const mappedArea = polygonAreaAcres(boundaryPoints);
  const areaMismatch =
    areaNum > 0 && mappedArea > 0 && !farmAreasAreNearby(areaNum, mappedArea);
  const landDocLabel =
    field.ownershipType === "Leased"
      ? "Lease document"
      : "Land ownership document";

  const remainingLabel = useMemo(() => {
    if (!land.cap) return "Set cultivated land on the farmer profile first.";
    return `${land.remaining.toFixed(2)} of ${land.cap} acres remaining for new farms.`;
  }, [land]);

  useEffect(() => {
    if (!hydrated || restoredFromDraft) return;
    if (paramFarmerId) setSelectedFarmerId(paramFarmerId);
  }, [paramFarmerId, hydrated, restoredFromDraft]);

  const loadFarmerContext = useCallback(async () => {
    if (!farmerId) {
      setLand({ cap: 0, used: 0, remaining: 0 });
      setExistingFields([]);
      setFarmerName("");
      return;
    }
    const [summary, fields, farmer] = await Promise.all([
      remainingCultivatedAcres(farmerId, fieldId),
      listFieldsForFarmer(farmerId),
      getFarmerByIdLocal(farmerId).catch(() => null),
    ]);
    setLand(summary);
    setExistingFields(fields);
    setFarmerName(farmer?.farmerName || "");
  }, [farmerId, fieldId]);

  useEffect(() => {
    loadFarmerContext().catch(() => {});
  }, [loadFarmerContext]);

  const applyBoundary = useCallback((points: GeoPoint[]) => {
    const centroid = polygonCentroid(points);
    setDraft((prev) => ({
      ...prev,
      boundaryPoints: points,
      field: {
        ...prev.field,
        latitude: centroid?.latitude ?? null,
        longitude: centroid?.longitude ?? null,
      },
    }));
  }, [setDraft]);

  const loadExisting = useCallback(async () => {
    if (!fieldId || restoredFromDraft) return;
    const f = await getFieldById(fieldId);
    const points = parseBoundaryGeojson(f.boundaryGeojson);
    const centroid = polygonCentroid(points);
    const next: FieldFormDraft = {
      selectedFarmerId: f.farmerId,
      boundaryPoints: points,
      field: {
        ownershipType: f.ownershipType,
        landReference: f.landReference || "",
        leaseStart: f.leaseStart || "",
        leaseEnd: f.leaseEnd || "",
        latitude: centroid?.latitude ?? f.latitude,
        longitude: centroid?.longitude ?? f.longitude,
        calculatedArea: f.calculatedArea != null ? String(f.calculatedArea) : "",
        waterSource: f.waterSource || "Rainfed",
        photos: f.photos || [],
        notes: f.notes || "",
        cropName: f.cropName || (CROP_OPTIONS[0] as string),
        season: normalizeFieldSeason(f.season),
        sowingDate: f.sowingDate || "",
        harvestDate: f.harvestDate || "",
        cropPhotos: f.cropPhotos || [],
      },
    };
    adoptBaseline(next);
    setDraft(next);
  }, [fieldId, restoredFromDraft, adoptBaseline, setDraft]);

  useEffect(() => {
    if (!hydrated) return;
    loadExisting().catch((err) =>
      Alert.alert("Error", err instanceof Error ? err.message : String(err)),
    );
  }, [loadExisting, hydrated]);

  async function openPolygonMapper() {
    const canOpen = await openMapPickerIfOnline(() => {
      Alert.alert(
        "Map unavailable",
        "Drawing the farm boundary needs internet and a Mapbox token.",
      );
    });
    if (canOpen) setPolygonMapVisible(true);
  }

  async function addPhoto(target: "field" | "crop") {
    try {
      setCapturing(target);
      const captured = await captureAndSaveFieldPhoto();
      if (!captured) return;
      if (target === "field") {
        setField((prev) => {
          if (prev.photos.length >= 5) {
            Alert.alert("Limit", "Maximum 5 farm photographs.");
            return prev;
          }
          return { ...prev, photos: [...prev.photos, captured.uri] };
        });
      } else {
        setField((prev) => {
          if (prev.cropPhotos.length >= 5) {
            Alert.alert("Limit", "Maximum 5 crop photographs.");
            return prev;
          }
          return { ...prev, cropPhotos: [...prev.cropPhotos, captured.uri] };
        });
      }
    } catch (err) {
      Alert.alert("Photo", err instanceof Error ? err.message : String(err));
    } finally {
      setCapturing(null);
    }
  }

  function removePhoto(target: "field" | "crop", uri: string) {
    setField((prev) =>
      target === "field"
        ? { ...prev, photos: prev.photos.filter((item) => item !== uri) }
        : {
            ...prev,
            cropPhotos: prev.cropPhotos.filter((item) => item !== uri),
          },
    );
  }

  async function pickLandDocument() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*"],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const asset = result.assets[0];
      const fromName = asset.name?.split(".").pop();
      const fallback = asset.mimeType?.includes("pdf") ? "pdf" : "jpg";
      const uri = await persistFarmFile(asset.uri, fromName || fallback);
      setField((prev) => ({ ...prev, landReference: uri }));
    } catch (err) {
      Alert.alert("Document", err instanceof Error ? err.message : String(err));
    }
  }

  async function photographLandDocument() {
    try {
      setCapturing("doc");
      const captured = await captureAndSaveFieldPhoto();
      if (!captured) return;
      setField((prev) => ({ ...prev, landReference: captured.uri }));
    } catch (err) {
      Alert.alert("Document", err instanceof Error ? err.message : String(err));
    } finally {
      setCapturing(null);
    }
  }

  async function handleSave(addAnother: boolean) {
    if (!farmerId) {
      Alert.alert("Required", "Select a farmer from the dropdown.");
      return;
    }
    if (!areaNum) {
      Alert.alert("Required", "Enter the farm area in acres.");
      return;
    }
    if (boundaryPoints.length < 3 || mappedArea <= 0) {
      Alert.alert(
        "Required",
        "Draw the farm boundary on the map so we can check the area.",
      );
      return;
    }
    if (field.photos.length < 1) {
      Alert.alert("Required", "Take at least 1 farm photograph.");
      return;
    }
    if (field.ownershipType === "Leased" && !field.leaseEnd) {
      Alert.alert("Required", "Lease end date is needed for leased farms.");
      return;
    }
    if (areaMismatch) {
      Alert.alert(
        "Area does not match map",
        `You entered ${areaNum} acres. The map shape is about ${mappedArea} acres. Change the acres or redraw the boundary so they match. This farm cannot be saved until they match.`,
      );
      return;
    }
    if (!field.sowingDate.trim() || !field.harvestDate.trim()) {
      Alert.alert("Required", "Sowing date and harvest date are required.");
      return;
    }
    if (!isHarvestAfterSowing(field.sowingDate, field.harvestDate)) {
      Alert.alert(
        "Crop dates",
        "Harvest date must be after the sowing date.",
      );
      return;
    }
    const water = parseFieldWaterSource(field.waterSource);
    if (water.sources.length === 0) {
      Alert.alert("Required", "Select at least one water source.");
      return;
    }
    if (water.sources.includes("Other") && !water.other) {
      Alert.alert("Required", "Write what the other water source is.");
      return;
    }
    const crop = parseFieldCropName(field.cropName);
    if (crop.crops.includes("Other") && !crop.other) {
      Alert.alert("Required", "Write what the other crop is.");
      return;
    }

    try {
      setLoading(true);
      const centroid = polygonCentroid(boundaryPoints);
      const savedFieldId = await saveFieldLocal(
        farmerId,
        {
          ownershipType: field.ownershipType as "Owned" | "Leased",
          landReference: field.landReference,
          leaseStart:
            field.ownershipType === "Leased" ? field.leaseStart || undefined : undefined,
          leaseEnd:
            field.ownershipType === "Leased" ? field.leaseEnd || undefined : undefined,
          latitude: centroid?.latitude ?? field.latitude,
          longitude: centroid?.longitude ?? field.longitude,
          boundaryGeojson: boundaryPointsToGeojson(boundaryPoints),
          calculatedArea: areaNum,
          waterSource: field.waterSource,
          photos: field.photos,
          notes: field.notes,
          cropName: field.cropName,
          season: field.season,
          sowingDate: field.sowingDate || undefined,
          harvestDate: field.harvestDate || undefined,
          cropPhotos: field.cropPhotos,
        },
        fieldId,
      );

      if (field.cropName && areaNum && !fieldId) {
        await saveCropLocal(farmerId, savedFieldId, {
          cropName: field.cropName,
          cultivatedArea: areaNum,
          season: field.season,
          photos: field.cropPhotos,
          sowingDate: field.sowingDate || undefined,
          harvestDate: field.harvestDate || undefined,
        });
      }

      processSyncQueue();
      await clearDraft();

      if (addAnother && !fieldId) {
        setField((prev) => ({
          ...prev,
          landReference: "",
          leaseStart: "",
          leaseEnd: "",
          latitude: null,
          longitude: null,
          calculatedArea: "",
          photos: [],
          cropPhotos: [],
          sowingDate: "",
          harvestDate: "",
        }));
        setBoundaryPoints([]);
        await loadFarmerContext();
        Alert.alert("Farm saved", "Add the next farm for this farmer.");
        return;
      }

      Alert.alert("Saved", "Farm saved.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      Alert.alert("Error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <ScreenShell>
      {!hydrated ? null : (
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>
          {fieldId ? "Edit farm" : "Farms onboarding"}
        </Text>
        <Text style={styles.subtitle}>
          Enter acres, then draw the farm on the map.
        </Text>

        {!fieldId && !paramFarmerId && asksWhichCluster(assignedClusters.role) ? (
          <SupervisorClusterPicker
            clusters={assignedClusters.clusters}
            value={assignedClusters.clusterId}
            onChange={assignedClusters.setClusterId}
          />
        ) : null}
        <FarmerPicker
          value={farmerId}
          onChange={setSelectedFarmerId}
          clusterId={
            !fieldId &&
            !paramFarmerId &&
            !assignedClusters.loading &&
            asksWhichCluster(assignedClusters.role)
              ? assignedClusters.clusterId
              : undefined
          }
        />

        {farmerId ? (
          <Text style={styles.hint}>
            {farmerName ? `${farmerName} · ` : ""}
            {remainingLabel}
          </Text>
        ) : null}

        {existingFields.length > 0 && !fieldId ? (
          <View style={styles.existing}>
            <Text style={styles.section}>Farms already added</Text>
            {existingFields.map((item) => (
              <Pressable
                key={item.id}
                onPress={() =>
                  navigation.navigate("FieldForm", {
                    farmerId,
                    fieldId: item.id,
                  })
                }
              >
                <Text style={styles.hint}>
                  {item.fieldCode} · {item.ownershipType} ·{" "}
                  {item.calculatedArea ?? "?"} ac
                  {item.status === "inactive" ? " (inactive)" : ""}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        <Text style={styles.section}>Farm</Text>
        <FormPicker
          label="Ownership *"
          value={field.ownershipType}
          options={OWNERSHIP}
          onValueChange={(v) =>
            setField((prev) => ({
              ...prev,
              ownershipType: v,
            }))
          }
        />

        <Text style={styles.fieldLabel}>{landDocLabel}</Text>
        <Text style={styles.hint}>
          Optional. Photograph or upload the paper if you have it.
        </Text>
        <View style={styles.rowBtns}>
          <Pressable style={[styles.locBtn, styles.rowBtn]} onPress={photographLandDocument}>
            <Text style={styles.locBtnText}>Photograph document</Text>
          </Pressable>
          <Pressable style={[styles.locBtn, styles.rowBtn]} onPress={pickLandDocument}>
            <Text style={styles.locBtnText}>Upload PDF / image</Text>
          </Pressable>
        </View>
        {field.landReference ? (
          <View style={styles.docBox}>
            {isImageUri(field.landReference) ? (
              <PhotoSlot
                label="Document photo"
                uris={[field.landReference]}
                capturing={capturing === "doc"}
                onAdd={photographLandDocument}
                onRemove={() =>
                  setField((prev) => ({ ...prev, landReference: "" }))
                }
                addLabel="Retake photo"
                hint="Tap to view. Use the red × to remove."
              />
            ) : (
              <Text style={styles.hint}>
                {isMediaUri(field.landReference)
                  ? fileNameFromUri(field.landReference)
                  : field.landReference}
              </Text>
            )}
            {!isImageUri(field.landReference) ? (
              <Pressable
                onPress={() => setField((prev) => ({ ...prev, landReference: "" }))}
              >
                <Text style={styles.linkMuted}>Remove document</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {field.ownershipType === "Leased" ? (
          <>
            <FormDateField
              label="Lease start"
              value={field.leaseStart}
              onChange={(t) => setField((p) => ({ ...p, leaseStart: t }))}
            />
            <FormDateField
              label="Lease end *"
              value={field.leaseEnd}
              onChange={(t) => setField((p) => ({ ...p, leaseEnd: t }))}
            />
          </>
        ) : null}

        <FormInput
          label="Plot area (acres) *"
          value={field.calculatedArea}
          onChangeText={(t) => setField((p) => ({ ...p, calculatedArea: t }))}
          keyboardType="decimal-pad"
          error={areaMismatch ? "This does not match the map estimate." : undefined}
        />
        {areaNum > 0 ? (
          <Text style={styles.hint}>
            Entered: {areaNum} acres ≈ {formatHectaresFromAcres(areaNum)} ha
          </Text>
        ) : null}

        <View style={styles.polygonBox}>
          <Text style={styles.section}>Farm boundary *</Text>
          <Text style={styles.hint}>
            Draw the plot on the map. Area is checked against the acres entered.
          </Text>
          <Pressable style={styles.locBtn} onPress={openPolygonMapper}>
            <Text style={styles.locBtnText}>
              {boundaryPoints.length >= 3
                ? "Edit farm polygon on map"
                : "Draw farm on map"}
            </Text>
          </Pressable>
          {boundaryPoints.length >= 3 && mappedArea > 0 ? (
            <Text style={styles.hint}>
              {boundaryPoints.length} corners · map estimate {mappedArea} acres
              {` (≈ ${formatHectaresFromAcres(mappedArea)} ha)`}
            </Text>
          ) : (
            <Text style={styles.hint}>No boundary yet.</Text>
          )}
          {areaNum > 0 && mappedArea > 0 ? (
            <View style={[styles.compareBox, areaMismatch && styles.compareBoxWarn]}>
              <Text style={areaMismatch ? styles.warnText : styles.hint}>
                {areaMismatch
                  ? `Flag: entered ${areaNum} ac is not close to the map estimate of ${mappedArea} ac. Check the acres or redraw the boundary.`
                  : `Entered ${areaNum} ac is close to the map estimate of ${mappedArea} ac.`}
              </Text>
            </View>
          ) : null}
          {boundaryPoints.length > 0 ? (
            <Pressable
              onPress={() => {
                setBoundaryPoints([]);
                setField((prev) => ({
                  ...prev,
                  latitude: null,
                  longitude: null,
                }));
              }}
            >
              <Text style={styles.linkMuted}>Clear boundary</Text>
            </Pressable>
          ) : null}
        </View>

        <FormMultiSelectDropdown
          label="Water source"
          placeholder="Select water sources"
          values={parseFieldWaterSource(field.waterSource).sources}
          options={WATER}
          onChange={(sources) =>
            setField((prev) => {
              const current = parseFieldWaterSource(prev.waterSource);
              return {
                ...prev,
                waterSource: formatFieldWaterSource(
                  sources,
                  sources.includes("Other") ? current.other : "",
                ),
              };
            })
          }
        />
        {parseFieldWaterSource(field.waterSource).sources.includes("Other") ? (
          <FormInput
            label="Other water source *"
            placeholder="Write what the other source is"
            value={parseFieldWaterSource(field.waterSource).other}
            onChangeText={(text) =>
              setField((prev) => {
                const current = parseFieldWaterSource(prev.waterSource);
                const sources = current.sources.includes("Other")
                  ? current.sources
                  : [...current.sources, "Other"];
                return {
                  ...prev,
                  waterSource: formatFieldWaterSource(sources, text),
                };
              })
            }
          />
        ) : null}

        <PhotoSlot
          label="Farm photographs"
          required
          uris={field.photos}
          max={5}
          capturing={capturing === "field"}
          onAdd={() => addPhoto("field")}
          onRemove={(uri) => removePhoto("field", uri)}
          addLabel={
            field.photos.length >= 5
              ? "Maximum 5 farm photos"
              : `Take farm photo (${field.photos.length}/5)`
          }
          hint="Tap a photo to view it. Use the red × on the photo to remove it."
        />

        <Text style={styles.section}>Crop on this farm</Text>
        <FormMultiSelectDropdown
          label="Crop"
          placeholder="Select crops"
          values={parseFieldCropName(field.cropName).crops}
          options={CROP_PICKER}
          onChange={(crops) =>
            setField((prev) => {
              const current = parseFieldCropName(prev.cropName);
              return {
                ...prev,
                cropName: formatFieldCropName(
                  crops,
                  crops.includes("Other") ? current.other : "",
                ),
              };
            })
          }
        />
        {parseFieldCropName(field.cropName).crops.includes("Other") ? (
          <FormInput
            label="Other crop *"
            placeholder="Write what the other crop is"
            value={parseFieldCropName(field.cropName).other}
            onChangeText={(text) =>
              setField((prev) => {
                const current = parseFieldCropName(prev.cropName);
                const crops = current.crops.includes("Other")
                  ? current.crops
                  : [...current.crops, "Other"];
                return {
                  ...prev,
                  cropName: formatFieldCropName(crops, text),
                };
              })
            }
          />
        ) : null}
        <FormPicker
          label="Season"
          value={field.season}
          options={SEASONS}
          onValueChange={(v) => setField((p) => ({ ...p, season: v }))}
        />
        <FormDateField
          label="Estimated sowing date *"
          value={field.sowingDate}
          onChange={(t) =>
            setField((p) => ({
              ...p,
              sowingDate: t,
              harvestDate:
                p.harvestDate && p.harvestDate <= t ? "" : p.harvestDate,
            }))
          }
          maximumDate={field.harvestDate || undefined}
        />
        <FormDateField
          label="Estimated harvest date *"
          value={field.harvestDate}
          onChange={(t) => setField((p) => ({ ...p, harvestDate: t }))}
          afterDate={field.sowingDate || undefined}
          error={
            field.sowingDate &&
            field.harvestDate &&
            !isHarvestAfterSowing(field.sowingDate, field.harvestDate)
              ? "Harvest date must be after sowing date."
              : undefined
          }
        />
        <PhotoSlot
          label="Crop photograph"
          uris={field.cropPhotos}
          max={5}
          capturing={capturing === "crop"}
          onAdd={() => addPhoto("crop")}
          onRemove={(uri) => removePhoto("crop", uri)}
          addLabel={
            field.cropPhotos.length >= 5
              ? "Maximum 5 crop photos"
              : `Take crop photo (${field.cropPhotos.length}/5)`
          }
          hint="Optional. Only if already sown. Max 5. Tap to view. Use the red × to remove."
        />

        <PrimaryButton title="Save farm" onPress={() => handleSave(false)} loading={loading} />
        {!fieldId ? (
          <PrimaryButton
            title="Save and add another farm"
            onPress={() => handleSave(true)}
            loading={loading}
            variant="outline"
          />
        ) : null}
      </ScrollView>
      )}
      <PolygonMapperModal
        visible={polygonMapVisible}
        initialLatitude={field.latitude}
        initialLongitude={field.longitude}
        initialPoints={boundaryPoints}
        onClose={() => setPolygonMapVisible(false)}
        onConfirm={applyBoundary}
      />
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
    fontSize: 22,
    fontFamily: fonts.bold,
    color: colors.brunswick,
  },
  subtitle: {
    fontSize: 12,
    fontFamily: fonts.regular,
    color: colors.smoke,
    lineHeight: 16,
    marginBottom: spacing.sm,
  },
  section: {
    marginTop: spacing.md,
    fontSize: 15,
    fontFamily: fonts.bold,
    color: colors.brunswick,
  },
  fieldLabel: {
    marginTop: spacing.sm,
    fontSize: 14,
    fontFamily: fonts.medium,
    color: colors.textSecondary,
  },
  locBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    alignItems: "center",
    backgroundColor: colors.chalk,
  },
  locBtnText: {
    fontFamily: fonts.medium,
    color: colors.brunswick,
    fontSize: 13,
  },
  rowBtns: {
    flexDirection: "row",
    gap: 8,
  },
  rowBtn: {
    flex: 1,
  },
  hint: {
    fontSize: 12,
    fontFamily: fonts.regular,
    color: colors.smoke,
    lineHeight: 18,
  },
  photoRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 8,
    backgroundColor: colors.chalk,
  },
  existing: {
    marginTop: spacing.sm,
    gap: 4,
  },
  polygonBox: {
    gap: 8,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.white,
  },
  compareBox: {
    padding: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.chalk,
  },
  compareBoxWarn: {
    backgroundColor: colors.warningBg,
  },
  warnText: {
    fontSize: 12,
    fontFamily: fonts.medium,
    color: colors.warning,
    lineHeight: 18,
  },
  docBox: {
    gap: 8,
  },
  docThumb: {
    width: "100%",
    height: 160,
    borderRadius: radius.md,
    backgroundColor: colors.chalk,
  },
  linkMuted: {
    fontFamily: fonts.medium,
    color: colors.smoke,
    fontSize: 13,
  },
});
