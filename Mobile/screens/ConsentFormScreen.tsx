import React, { useEffect, useState } from "react";
import {
  Text,
  ScrollView,
  StyleSheet,
  Alert,
} from "react-native";
import { ScreenShell } from "../components/ScreenHeader";
import FormPicker from "../components/FormPicker";
import FormDateField from "../components/FormDateField";
import FormInput from "../components/FormInput";
import FormMultiSelectDropdown from "../components/FormMultiSelectDropdown";
import PrimaryButton from "../components/PrimaryButton";
import PhotoSlot from "../components/PhotoSlot";
import { listFieldsForFarmer, saveConsentLocal } from "../services/farmersNetworkService";
import {
  loadBiomassFarmerFields,
  loadBiomassFarmerNames,
} from "../services/biomassCollectionService";
import { ensureFarmerDetails, listPhoneFarmers } from "../services/phoneDirectory";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import { processSyncQueue } from "../services/syncService";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import type { ConsentPhotoCapture } from "@krishecarbon/shared";
import { usePersistedForm } from "../hooks/usePersistedForm";

const AGREEMENT_TYPES = [
  { value: "Farmer consent", label: "Farmer consent" },
];

const MIN_PHOTOS = 1;
const MAX_PHOTOS = 2;

type ConsentPhotoDraft = ConsentPhotoCapture & { uri: string };

type FarmChoice = { value: string; label: string };

function consentPhotos(value: unknown): ConsentPhotoDraft[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string" && item) {
      return [{ uri: item, latitude: null, longitude: null, captured_at: null }];
    }
    if (!item || typeof item !== "object" || typeof (item as ConsentPhotoDraft).uri !== "string") {
      return [];
    }
    const photo = item as ConsentPhotoDraft;
    return [
      {
        uri: photo.uri,
        latitude: typeof photo.latitude === "number" ? photo.latitude : null,
        longitude: typeof photo.longitude === "number" ? photo.longitude : null,
        captured_at: typeof photo.captured_at === "string" ? photo.captured_at : null,
        sha256: typeof photo.sha256 === "string" ? photo.sha256 : null,
      },
    ];
  });
}

const EMPTY_CONSENT = {
  selectedFarmerId: "",
  agreement_type: "Farmer consent",
  consent_date: "",
  valid_to: "",
  expiry_years: "",
  farm_field_ids: [] as string[],
  photos: [] as ConsentPhotoDraft[],
};

export default function ConsentFormScreen({ route, navigation }) {
  const paramFarmerId = route.params?.farmerId ?? "";
  const [loading, setLoading] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [farmerOptions, setFarmerOptions] = useState<
    { value: string; label: string; hint?: string }[]
  >([]);
  const [farmOptions, setFarmOptions] = useState<FarmChoice[]>([]);
  const [farmersLoading, setFarmersLoading] = useState(true);
  const {
    value: form,
    setValue: setForm,
    hydrated,
    restoredFromDraft,
    clearDraft,
  } = usePersistedForm("consent-form", {
    ...EMPTY_CONSENT,
    selectedFarmerId: paramFarmerId,
  });
  const farmerId = form.selectedFarmerId;
  const photos = consentPhotos(form.photos);
  const farmFieldIds = Array.isArray(form.farm_field_ids) ? form.farm_field_ids : [];

  useEffect(() => {
    let cancelled = false;
    loadBiomassFarmerNames()
      .then((names) => {
        if (cancelled) return;
        setFarmerOptions(
          names.map((farmer) => ({
            value: farmer.id,
            label: farmer.farmer_name,
            hint: farmer.village || farmer.cluster_name || undefined,
          })),
        );
      })
      .catch(async () => {
        const locals = await listPhoneFarmers().catch(() => []);
        if (cancelled) return;
        setFarmerOptions(
          locals.map((farmer) => ({
            value: farmer.serverId || farmer.id,
            label: farmer.farmer_name,
            hint: farmer.village || undefined,
          })),
        );
      })
      .finally(() => {
        if (!cancelled) setFarmersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated || restoredFromDraft || !paramFarmerId) return;
    let cancelled = false;
    ensureFarmerDetails(paramFarmerId)
      .then((record) => {
        if (cancelled) return;
        const pickerId = record.serverId || record.id;
        setForm((prev) => ({ ...prev, selectedFarmerId: pickerId }));
        setFarmerOptions((current) =>
          current.some((option) => option.value === pickerId)
            ? current
            : [
                { value: pickerId, label: record.farmerName || "Farmer" },
                ...current,
              ],
        );
      })
      .catch(() => {
        if (!cancelled) {
          setForm((prev) => ({ ...prev, selectedFarmerId: paramFarmerId }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [paramFarmerId, hydrated, restoredFromDraft, setForm]);

  useEffect(() => {
    if (!farmerId) {
      setFarmOptions([]);
      return;
    }
    let cancelled = false;
    loadBiomassFarmerFields(farmerId)
      .then((fields) => {
        if (cancelled) return;
        if (fields.length === 0) throw new Error("No mapped farms");
        setFarmOptions(
          fields.map((field) => ({
            value: field.id,
            label: field.field_code || "Farm",
          })),
        );
      })
      .catch(async () => {
        const record = await ensureFarmerDetails(farmerId).catch(() => null);
        const local = record
          ? await listFieldsForFarmer(record.id).catch(() => [])
          : [];
        if (cancelled) return;
        setFarmOptions(
          local
            .filter((field) => field.status !== "inactive")
            .map((field) => ({
              value: field.serverId || field.id,
              label: field.fieldCode || "Farm",
            })),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [farmerId]);

  async function addPhoto() {
    try {
      if (photos.length >= MAX_PHOTOS) {
        Alert.alert("Limit", "Maximum 2 document photos.");
        return;
      }
      setCapturing(true);
      const captured = await captureAndSaveFieldPhoto({ preciseLocation: true });
      if (!captured) return;
      setForm((prev) => {
        const current = consentPhotos(prev.photos);
        if (current.length >= MAX_PHOTOS) {
          Alert.alert("Limit", "Maximum 2 document photos.");
          return prev;
        }
        return {
          ...prev,
          photos: [
            ...current,
            {
              uri: captured.uri,
              latitude: captured.metadata.latitude,
              longitude: captured.metadata.longitude,
              captured_at: captured.metadata.captured_at,
              sha256: captured.metadata.sha256 ?? null,
            },
          ],
        };
      });
    } catch (err) {
      Alert.alert("Photo", err instanceof Error ? err.message : String(err));
    } finally {
      setCapturing(false);
    }
  }

  function removePhoto(uri: string) {
    setForm((prev) => ({
      ...prev,
      photos: consentPhotos(prev.photos).filter((photo) => photo.uri !== uri),
    }));
  }

  async function handleSave() {
    if (!farmerId) {
      Alert.alert("Required", "Select a farmer from the dropdown.");
      return;
    }
    const yearsText = String(form.expiry_years ?? "").trim();
    const expiryYears = yearsText ? Number(yearsText) : null;
    if (yearsText && (!Number.isFinite(expiryYears) || (expiryYears ?? 0) <= 0)) {
      Alert.alert("Expiry years", "Enter a number of years greater than zero, or leave it blank.");
      return;
    }
    if (photos.length < MIN_PHOTOS) {
      Alert.alert("Required", "Upload at least one document photo.");
      return;
    }
    if (photos.length > MAX_PHOTOS) {
      Alert.alert("Limit", "Maximum 2 document photos.");
      return;
    }
    if (photos.some((photo) => photo.latitude == null || photo.longitude == null)) {
      Alert.alert(
        "Location needed",
        "Retake the consent photo so the place it was taken is saved. It can be outside the farm.",
      );
      return;
    }
    try {
      setLoading(true);
      const record = await ensureFarmerDetails(farmerId);
      await saveConsentLocal(record.id, {
        agreementType: "Farmer consent",
        consentDate: form.consent_date,
        validTo: form.valid_to,
        expiryYears,
        fieldIds: farmFieldIds,
        photos: photos.map((photo) => photo.uri),
        photoCaptures: photos.map((photo) => ({
          latitude: photo.latitude,
          longitude: photo.longitude,
          captured_at: photo.captured_at,
          sha256: photo.sha256 ?? null,
        })),
        consentStatus: "active",
      });
      processSyncQueue();
      await clearDraft();
      Alert.alert("Saved", "Farmer consent recorded.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      Alert.alert("Error", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  if (!hydrated) {
    return (
      <ScreenShell>
        <Text style={styles.subtitle}>Loading consent form</Text>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>Farmer consent</Text>
        <Text style={styles.subtitle}>
          Choose the farmer. Farms are optional: leave them blank and this form covers every farm.
          Signed date and expiry can stay blank. A blank expiry lasts one year from the signed date,
          or from today when the signed date is blank. Photos can be taken outside the farm.
        </Text>

        <FormPicker
          label="Farmer"
          placeholder="Select farmer"
          value={farmerId}
          options={farmerOptions}
          searchable
          searchPlaceholder="Search farmers"
          loading={farmersLoading && farmerOptions.length === 0}
          emptyText="No farmers in your clusters."
          onValueChange={(id) =>
            setForm((prev) => ({
              ...prev,
              selectedFarmerId: id,
              farm_field_ids: prev.selectedFarmerId === id ? prev.farm_field_ids ?? [] : [],
            }))
          }
        />

        <FormMultiSelectDropdown
          label="Farms"
          placeholder="All farms"
          values={farmFieldIds}
          options={farmOptions}
          enabled={Boolean(farmerId)}
          emptyText={farmerId ? "No farms for this farmer yet." : "Select a farmer first."}
          onChange={(ids) => setForm((prev) => ({ ...prev, farm_field_ids: ids }))}
        />

        <FormPicker
          label="Document type"
          value={form.agreement_type}
          options={AGREEMENT_TYPES}
          onValueChange={(v) => setForm((p) => ({ ...p, agreement_type: v }))}
        />
        <FormDateField
          label="Signed date"
          value={form.consent_date}
          allowClear
          onChange={(t) => setForm((p) => ({ ...p, consent_date: t }))}
        />
        <FormDateField
          label="Expiry date"
          value={form.valid_to}
          allowClear
          onChange={(t) => setForm((p) => ({ ...p, valid_to: t }))}
        />
        <FormInput
          label="Or expiry in years"
          placeholder="1"
          value={String(form.expiry_years ?? "")}
          keyboardType="number-pad"
          onChangeText={(text) =>
            setForm((prev) => ({ ...prev, expiry_years: text.replace(/[^0-9]/g, "") }))
          }
        />

        <PhotoSlot
          label="Document photos"
          required
          uris={photos.map((photo) => photo.uri)}
          max={MAX_PHOTOS}
          capturing={capturing}
          onAdd={addPhoto}
          onRemove={removePhoto}
          addLabel={
            photos.length >= MAX_PHOTOS
              ? "Maximum 2 photos"
              : `Upload / take photo (${photos.length}/${MAX_PHOTOS})`
          }
          hint="1–2 photos. Can be taken outside the farm. The place each photo was taken is saved."
        />
        {photos.map((photo, index) =>
          photo.latitude != null && photo.longitude != null ? (
            <Text key={photo.uri} style={styles.location}>
              Photo {index + 1} taken at {photo.latitude.toFixed(5)}, {photo.longitude.toFixed(5)}
            </Text>
          ) : null,
        )}

        <PrimaryButton title="Save farmer consent" onPress={handleSave} loading={loading} />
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
    fontSize: 22,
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
  location: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.textSecondary,
  },
  section: {
    marginTop: spacing.md,
    fontSize: 15,
    fontFamily: fonts.bold,
    color: colors.brunswick,
  },
  hint: {
    fontSize: 13,
    fontFamily: fonts.regular,
    color: colors.smoke,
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
  photoRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  thumb: {
    width: 72,
    height: 72,
    borderRadius: 8,
    backgroundColor: colors.chalk,
  },
});
