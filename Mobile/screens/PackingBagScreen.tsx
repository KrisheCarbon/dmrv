import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import {
  normalizeBagQrCode,
  sampleQrCodesMatch,
  type FieldPhotoMetadata,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import FormInput from "../components/FormInput";
import FormPicker from "../components/FormPicker";
import PrimaryButton from "../components/PrimaryButton";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";
import SyncStatusBadge, { syncBadgeState } from "../components/SyncStatusBadge";
import { subscribeSyncEvents } from "../services/syncService";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import type { PackedBiocharBag } from "../database/types";
import { LocationUnavailableError } from "../services/fieldPhoto";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import {
  deletePackedDraft,
  findPackedBagByQr,
  getPackedBag,
  listPackableRuns,
  packedBagHasContent,
  packedBagReady,
  parseBagMetadata,
  submitPackedBag,
  updatePackedBagLocal,
  type PackableRun,
} from "../services/packingService";
import { useQrScanner } from "../hooks/useQrScanner";
import { readQrCodeFromPhoto } from "../utils/readQrCode";

export default function PackingBagScreen({ navigation, route }) {
  const bagId = route.params?.bagId as string;
  const leavingRef = useRef(false);
  const [bag, setBag] = useState<PackedBiocharBag | null>(null);
  const [runs, setRuns] = useState<PackableRun[]>([]);
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [runsLoading, setRunsLoading] = useState(true);
  const [weightText, setWeightText] = useState("");
  const [capturing, setCapturing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { qrNotice, showQrScanned } = useQrScannedNotice();
  const { scanQr, scanner } = useQrScanner({
    title: "Scan the QR",
    hint: "Hold the sticker inside the frame. The ID is read as soon as the QR is clear.",
  });

  const load = useCallback(async (replaceDraft = false) => {
    const [nextBag, packable] = await Promise.all([getPackedBag(bagId), listPackableRuns()]);
    setRuns(packable.runs);
    setUnsyncedCount(packable.unsyncedCount);
    setRunsLoading(false);
    setBag((current) => {
      if (!replaceDraft && current && current.id === nextBag?.id && nextBag.status === "draft") {
        return {
          ...current,
          uploadStatus: nextBag.uploadStatus,
          syncError: nextBag.syncError,
          serverId: nextBag.serverId,
          status: nextBag.status,
        };
      }
      return nextBag;
    });
    if (nextBag?.weightKg != null) {
      setWeightText((current) => (replaceDraft || !current ? String(nextBag.weightKg) : current));
    }
  }, [bagId]);

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    const unsubscribe = subscribeSyncEvents((event) => {
      if (event.type === "syncEnd" || event.type === "syncStart") {
        void load(false);
      }
    });
    return () => {
      unsubscribe();
    };
  }, [load]);

  useEffect(() => {
    const unsubscribe = navigation.addListener("beforeRemove", (event) => {
      if (leavingRef.current) return;
      event.preventDefault();
      leavingRef.current = true;
      void (async () => {
        try {
          const current = await getPackedBag(bagId);
          if (
            current &&
            current.status === "draft" &&
            !current.serverId &&
            current.uploadStatus === "local" &&
            !packedBagHasContent(current)
          ) {
            await deletePackedDraft(bagId);
          }
        } catch (err) {
          console.warn("[packing] leave save failed:", err);
        }
        navigation.dispatch(event.data.action);
      })();
    });
    return unsubscribe;
  }, [navigation, bagId]);

  const locked = bag?.status === "submitted";
  const kilnRunOptions = (() => {
    const options = runs.map((run) => ({
      value: run.pickerValue,
      label: run.kilnRunId,
      hint: run.kontikkiCode && run.kontikkiCode !== run.kilnRunId ? run.kontikkiCode : undefined,
    }));
    const selectedId = bag?.pyrolysisBatchServerId || bag?.pyrolysisBatchLocalId;
    if (selectedId && !options.some((option) => option.value === selectedId)) {
      options.unshift({
        value: selectedId,
        label: bag?.batchNumber || bag?.kontikkiCode || "Kiln run",
        hint: bag?.kontikkiCode ?? undefined,
      });
    }
    return options;
  })();
  const kilnRunEmptyText = "No submitted kiln runs yet.";

  async function savePatch(patch: Parameters<typeof updatePackedBagLocal>[1]) {
    await updatePackedBagLocal(bagId, patch);
    await load(true);
  }

  function chooseRun(pickerValue: string) {
    const run = runs.find(
      (item) =>
        item.pickerValue === pickerValue ||
        item.serverId === pickerValue ||
        item.localId === pickerValue,
    );
    if (!run) return;
    void savePatch({
      pyrolysisBatchLocalId: run.localId,
      pyrolysisBatchServerId: run.serverId,
      protocol: run.protocol,
      kontikkiCode: run.kontikkiCode,
      batchNumber: run.kilnRunId,
      productionBatchLabel: run.productionBatchLabel,
    });
  }

  async function scanBagQr() {
    if (locked || !bag) return;
    try {
      setCapturing("qr");
      const raw = await scanQr();
      const code = normalizeBagQrCode(raw);
      if (!code) return;
      const existing = await findPackedBagByQr(code);
      if (existing && existing.id !== bagId) {
        throw new Error("This QR is already on another packed bag.");
      }
      await savePatch({
        qrCode: code,
        extraQrCodes: [],
        packPhotoLocalUri: sampleQrCodesMatch(bag.qrCode, code) ? bag.packPhotoLocalUri : null,
        packPhotoUrl: sampleQrCodesMatch(bag.qrCode, code) ? bag.packPhotoUrl : null,
        packPhotoMetadata: sampleQrCodesMatch(bag.qrCode, code)
          ? parseBagMetadata(bag.packPhotoMetadataJson)
          : null,
      });
      showQrScanned(code);
    } catch (err) {
      Alert.alert("Bag QR", err instanceof Error ? err.message : "Could not read the bag QR.");
    } finally {
      setCapturing(null);
    }
  }

  async function takeBagPhoto() {
    if (locked || !bag) return;
    if (!bag.qrCode) {
      Alert.alert("Scan the QR", "Scan the QR first, then photograph the bag with that QR.");
      return;
    }
    try {
      setCapturing("pack");
      const photo = await captureAndSaveFieldPhoto({
        inspectRaw: async (uri) => {
          const photoCode = (await readQrCodeFromPhoto(uri)) ?? "";
          if (photoCode && !sampleQrCodesMatch(photoCode, bag.qrCode)) {
            throw new Error(
              `This bag shows ${photoCode}, but the stored ID is ${bag.qrCode}. Scan the sticker on this bag again if the ID is wrong.`,
            );
          }
        },
      });
      if (!photo) return;
      await savePatch({
        packPhotoLocalUri: photo.uri,
        packPhotoUrl: null,
        packPhotoMetadata: photo.metadata,
      });
    } catch (err) {
      if (err instanceof LocationUnavailableError) {
        Alert.alert("Location error", err.message);
        return;
      }
      Alert.alert("Photo", err instanceof Error ? err.message : "Could not save the photo.");
    } finally {
      setCapturing(null);
    }
  }

  async function takeWeighPhoto() {
    if (locked) return;
    try {
      setCapturing("weigh");
      const photo = await captureAndSaveFieldPhoto();
      if (!photo) return;
      await savePatch({
        weighPhotoLocalUri: photo.uri,
        weighPhotoUrl: null,
        weighPhotoMetadata: photo.metadata,
      });
    } catch (err) {
      if (err instanceof LocationUnavailableError) {
        Alert.alert("Location error", err.message);
        return;
      }
      Alert.alert("Photo", err instanceof Error ? err.message : "Could not save the photo.");
    } finally {
      setCapturing(null);
    }
  }

  function metadata(json: string | null): FieldPhotoMetadata | null {
    return parseBagMetadata(json);
  }

  async function saveBag() {
    if (!bag || locked) return;
    setSaving(true);
    try {
      await submitPackedBag(bagId);
      Alert.alert("Bag packed", "This bag is saved.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      Alert.alert("Packing", err instanceof Error ? err.message : "Could not save this bag.");
    } finally {
      setSaving(false);
    }
  }

  if (!bag) {
    return (
      <ScreenShell>
        <ScreenHeader title="Pack a bag" onBack={() => navigation.goBack()} />
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScreenHeader
        title="Pack a bag"
        subtitle={locked ? "Submitted" : undefined}
        onBack={() => navigation.goBack()}
      />
      {scanner}
      <KeyboardSafeScroll contentContainerStyle={styles.content}>
        {locked ? (
          <SyncStatusBadge
            state={syncBadgeState({
              submitted: true,
              uploadStatus: bag.uploadStatus,
            })}
          />
        ) : null}

        <FormPicker
          label="1. Kiln run ID *"
          placeholder="Select the kiln run"
          value={bag.pyrolysisBatchServerId || bag.pyrolysisBatchLocalId || ""}
          options={kilnRunOptions}
          onValueChange={chooseRun}
          enabled={!locked}
          searchable
          searchPlaceholder="Search kiln run ID"
          loading={runsLoading}
          emptyText={kilnRunEmptyText}
        />
        {unsyncedCount > 0 && !locked ? (
          <Text style={styles.hint}>
            {unsyncedCount === 1
              ? "1 submitted kiln run is still uploading. You can pack it now."
              : `${unsyncedCount} submitted kiln runs are still uploading. You can pack them now.`}
          </Text>
        ) : null}

        <View style={styles.idCard}>
          <Text style={styles.idLabel}>2. ID from QR code</Text>
          <Text style={styles.idValue} selectable>
            {capturing === "qr"
              ? "Point the camera at the QR"
              : normalizeBagQrCode(bag.qrCode) || "Scan the QR to store the ID"}
          </Text>
          {locked ? null : (
            <PrimaryButton
              title={capturing === "qr" ? "Scanning…" : bag.qrCode ? "Scan again" : "Scan QR"}
              loading={capturing === "qr"}
              onPress={() => void scanBagQr()}
            />
          )}
        </View>

        <PyrolysisPhotoSlot
          label="3. Photo of the bag with the QR"
          required
          localUri={bag.packPhotoLocalUri}
          remoteUrl={bag.packPhotoUrl}
          metadata={metadata(bag.packPhotoMetadataJson)}
          capturing={capturing === "pack"}
          onCapture={() => void takeBagPhoto()}
          onRemove={
            locked
              ? undefined
              : () =>
                  void savePatch({
                    packPhotoLocalUri: null,
                    packPhotoUrl: null,
                    packPhotoMetadata: null,
                  })
          }
        />
        <PyrolysisPhotoSlot
          label="4. Weighing"
          required
          localUri={bag.weighPhotoLocalUri}
          remoteUrl={bag.weighPhotoUrl}
          metadata={metadata(bag.weighPhotoMetadataJson)}
          capturing={capturing === "weigh"}
          onCapture={() => void takeWeighPhoto()}
          onRemove={
            locked
              ? undefined
              : () =>
                  void savePatch({
                    weighPhotoLocalUri: null,
                    weighPhotoUrl: null,
                    weighPhotoMetadata: null,
                  })
          }
        />
        <FormInput
          label="Weight (kg) *"
          keyboardType="decimal-pad"
          value={weightText}
          editable={!locked}
          onChangeText={(text) => {
            const cleaned = text.replace(/[^0-9.]/g, "");
            const parts = cleaned.split(".");
            const normalized = parts.length <= 1 ? cleaned : `${parts[0]}.${parts.slice(1).join("")}`;
            setWeightText(normalized);
            const parsed = normalized === "" || normalized === "." ? null : Number(normalized);
            const weightKg = parsed != null && !Number.isNaN(parsed) ? parsed : null;
            setBag((current) => (current ? { ...current, weightKg } : current));
            void updatePackedBagLocal(bagId, { weightKg });
          }}
        />
        {locked ? null : (
          <PrimaryButton
            title="Submit"
            loading={saving}
            disabled={!packedBagReady(bag)}
            onPress={() => void saveBag()}
          />
        )}
        {!locked && bag.status === "draft" ? (
          <PrimaryButton
            title="Delete draft"
            variant="outline"
            onPress={() => {
              Alert.alert("Delete this draft?", "The QR, photos, and weight on this bag will be removed.", [
                { text: "Keep", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => {
                    void deletePackedDraft(bagId).then(() => navigation.goBack());
                  },
                },
              ]);
            }}
          />
        ) : null}
      </KeyboardSafeScroll>
      <QrScannedNotice code={qrNotice} />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  idCard: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  idLabel: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  idValue: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.text,
  },
  hint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.textSecondary,
  },
});
