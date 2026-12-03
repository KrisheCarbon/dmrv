import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { normalizeBagQrCode, type FieldPhotoMetadata } from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import FormInput from "../components/FormInput";
import FormPicker from "../components/FormPicker";
import PrimaryButton from "../components/PrimaryButton";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import QrScannedNotice, { useQrScannedNotice } from "../components/QrScannedNotice";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import type { PackedBiocharBag } from "../database/types";
import { LocationUnavailableError } from "../services/fieldPhoto";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import {
  deletePackedDraft,
  getPackedBag,
  listPackableRuns,
  packedBagHasContent,
  packedBagReady,
  parseBagMetadata,
  submitPackedBag,
  updatePackedBagLocal,
  type PackableRun,
} from "../services/packingService";
import { readQrCodeFromPhoto } from "../utils/readQrCode";

export default function PackingBagScreen({ navigation, route }) {
  const bagId = route.params?.bagId as string;
  const leavingRef = useRef(false);
  const [bag, setBag] = useState<PackedBiocharBag | null>(null);
  const [runs, setRuns] = useState<PackableRun[]>([]);
  const [weightText, setWeightText] = useState("");
  const [capturing, setCapturing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { qrNotice, showQrScanned } = useQrScannedNotice();

  const load = useCallback(async () => {
    const [nextBag, nextRuns] = await Promise.all([getPackedBag(bagId), listPackableRuns()]);
    setBag(nextBag);
    setRuns(nextRuns);
    if (nextBag?.weightKg != null) setWeightText(String(nextBag.weightKg));
  }, [bagId]);

  useEffect(() => {
    void load();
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

  async function savePatch(patch: Parameters<typeof updatePackedBagLocal>[1]) {
    await updatePackedBagLocal(bagId, patch);
    await load();
  }

  function chooseRun(localId: string) {
    const run = runs.find((item) => item.localId === localId);
    if (!run) return;
    void savePatch({
      pyrolysisBatchLocalId: run.localId,
      pyrolysisBatchServerId: run.serverId,
      protocol: run.protocol,
      kontikkiCode: run.kontikkiCode,
      batchNumber: run.batchNumber,
      productionBatchLabel: run.label,
    });
  }

  async function scanQr() {
    if (locked) return;
    try {
      setCapturing("qr");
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
      await savePatch({
        qrCode: code,
        qrPhotoLocalUri: photo.uri,
        qrPhotoUrl: null,
        qrPhotoMetadata: photo.metadata,
      });
      showQrScanned(code);
    } catch (err) {
      if (err instanceof LocationUnavailableError) {
        Alert.alert("Location error", err.message);
        return;
      }
      Alert.alert("Bag QR", err instanceof Error ? err.message : "Could not read the bag QR.");
    } finally {
      setCapturing(null);
    }
  }

  async function takePhoto(kind: "pack" | "weigh") {
    if (locked) return;
    try {
      setCapturing(kind);
      const photo = await captureAndSaveFieldPhoto();
      if (!photo) return;
      if (kind === "pack") {
        await savePatch({
          packPhotoLocalUri: photo.uri,
          packPhotoUrl: null,
          packPhotoMetadata: photo.metadata,
        });
      } else {
        await savePatch({
          weighPhotoLocalUri: photo.uri,
          weighPhotoUrl: null,
          weighPhotoMetadata: photo.metadata,
        });
      }
    } catch (err) {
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
      Alert.alert("Bag packed", "This bag is saved. Scan its QR when it is delivered.", [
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
        subtitle={locked ? "Saved" : "Scan the QR, then photograph and weigh the bag"}
        onBack={() => navigation.goBack()}
      />
      <KeyboardSafeScroll contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          Choose the kiln run this bag comes from. One run can be packed into many bags, and those
          bags can go to different deliveries.
        </Text>
        <FormPicker
          label="Kiln run *"
          value={bag.pyrolysisBatchLocalId ?? ""}
          options={runs.map((run) => ({ value: run.localId, label: run.label }))}
          onValueChange={chooseRun}
          enabled={!locked}
          searchable
          searchPlaceholder="Search kiln or batch"
        />
        <PyrolysisPhotoSlot
          label="Bag QR"
          required
          captureLabel="Scan bag QR"
          retakeLabel="Scan again"
          localUri={bag.qrPhotoLocalUri}
          remoteUrl={bag.qrPhotoUrl}
          metadata={metadata(bag.qrPhotoMetadataJson)}
          capturing={capturing === "qr"}
          onCapture={() => void scanQr()}
          onRemove={
            locked
              ? undefined
              : () =>
                  void savePatch({
                    qrCode: null,
                    qrPhotoLocalUri: null,
                    qrPhotoUrl: null,
                    qrPhotoMetadata: null,
                  })
          }
        />
        <View style={styles.idCard}>
          <Text style={styles.idLabel}>Bag ID</Text>
          <Text style={styles.idValue} selectable>
            {normalizeBagQrCode(bag.qrCode) || "Scan the QR to store the ID"}
          </Text>
        </View>
        <PyrolysisPhotoSlot
          label="Packed bag"
          required
          hint="The sealed bag after the QR is attached."
          localUri={bag.packPhotoLocalUri}
          remoteUrl={bag.packPhotoUrl}
          metadata={metadata(bag.packPhotoMetadataJson)}
          capturing={capturing === "pack"}
          onCapture={() => void takePhoto("pack")}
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
          label="Weighing"
          required
          hint="The bag on the scale."
          localUri={bag.weighPhotoLocalUri}
          remoteUrl={bag.weighPhotoUrl}
          metadata={metadata(bag.weighPhotoMetadataJson)}
          capturing={capturing === "weigh"}
          onCapture={() => void takePhoto("weigh")}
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
            title="Save bag"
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
              Alert.alert("Delete this draft?", "The photos and QR on this bag will be removed.", [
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
  intro: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.text,
  },
  idCard: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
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
});
