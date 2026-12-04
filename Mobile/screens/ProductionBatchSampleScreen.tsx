import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import {
  productionBatchSampleStatusLabel,
  productionBatchSampleSteps,
  type FieldPhotoMetadata,
  type ProductionBatchSampleDetail,
  type ProductionBatchSampleStep,
  type ProductionBatchSampleSummary,
} from "@krishecarbon/shared";
import { ScreenShell } from "../components/ScreenHeader";
import ScreenHeader from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import { LocationUnavailableError } from "../services/fieldPhoto";
import { captureFieldPhotoFromCamera } from "../services/fieldPhoto";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import { readQrCodeFromPhoto } from "../utils/readQrCode";
import {
  discardProductionBatchSample,
  listLocalProductionBatchSamples,
  listProductionBatchSamples,
  loadProductionBatchSample,
  retryProductionBatchSample,
  saveProductionBatchDispatch,
  saveProductionBatchSample,
  type LocalProductionBatchSample,
} from "../services/productionBatchSampleService";

type DraftPhoto = { uri: string; metadata: FieldPhotoMetadata };

export default function ProductionBatchSampleScreen({ navigation }) {
  const [rows, setRows] = useState<ProductionBatchSampleSummary[]>([]);
  const [local, setLocal] = useState<LocalProductionBatchSample[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProductionBatchSampleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [remote, saved] = await Promise.all([
        listProductionBatchSamples(),
        listLocalProductionBatchSamples(),
      ]);
      setRows(remote);
      setLocal(saved);
    } catch (err) {
      setRows([]);
      setLocal(await listLocalProductionBatchSamples().catch(() => []));
      setError(err instanceof Error ? err.message : "Could not load production batch samples.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function open(id: string) {
    setSelectedId(id);
    setDetail(null);
    try {
      setDetail(await loadProductionBatchSample(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this batch.");
    }
  }

  const selected = rows.find((row) => row.production_batch_id === selectedId) ?? null;
  const selectedLocal = local.find((row) => row.productionBatchId === selectedId) ?? null;

  return (
    <ScreenShell>
      <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
        <Pressable
          style={styles.back}
          onPress={() => (selectedId ? setSelectedId(null) : navigation.goBack())}
        >
          <Text style={styles.backText}>{selectedId ? "All batches" : "Back"}</Text>
        </Pressable>
        <ScreenHeader title="Production batch sample" />
        {selected ? (
          <BatchDetail
            summary={selected}
            detail={detail}
            saved={selectedLocal}
            onChanged={() => {
              void load();
              void open(selected.production_batch_id);
            }}
          />
        ) : (
          <>
            <Text style={styles.body}>
              One sample for the zone, after every site composite sample in the batch has been collected. A zone with one site sends that site's bag. A zone with several sites mixes those bags first.
            </Text>
            {loading ? <ActivityIndicator color={colors.brunswick} /> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {!loading && rows.length === 0 ? (
              <Text style={styles.body}>No production batch has closed yet.</Text>
            ) : null}
            {rows.map((row) => {
              const saved = local.find((item) => item.productionBatchId === row.production_batch_id);
              const status = saved
                ? saved.syncStatus === "failed"
                  ? "Failed"
                  : "Saved on this phone"
                : productionBatchSampleStatusLabel(row.status);
              return (
                <Pressable
                  key={row.production_batch_id}
                  style={styles.card}
                  onPress={() => void open(row.production_batch_id)}
                >
                  <Text style={styles.cardTitle}>{row.zone_name}</Text>
                  <Text style={styles.meta}>{row.feedstock_name}</Text>
                  <Text style={styles.meta}>
                    {row.sites_collected} of {row.site_count} site samples · {row.dry_biochar_tonnes.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t
                  </Text>
                  <Text style={styles.status}>{status}</Text>
                </Pressable>
              );
            })}
          </>
        )}
      </ScrollView>
    </ScreenShell>
  );
}

function BatchDetail({
  summary,
  detail,
  saved,
  onChanged,
}: {
  summary: ProductionBatchSampleSummary;
  detail: ProductionBatchSampleDetail | null;
  saved: LocalProductionBatchSample | null;
  onChanged: () => void;
}) {
  const steps = productionBatchSampleSteps(summary.single_site);
  const [draft, setDraft] = useState<Partial<Record<ProductionBatchSampleStep, DraftPhoto>>>({});
  const [qrCode, setQrCode] = useState("");
  const [capturing, setCapturing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function capture(step: ProductionBatchSampleStep) {
    setMessage("");
    setCapturing(step);
    try {
      if (step === "qr") {
        let code = "";
        const photo = await captureAndSaveFieldPhoto({
          preciseLocation: true,
          inspectRaw: async (uri) => {
            const value = await readQrCodeFromPhoto(uri);
            if (!value) throw new Error("No QR code is in this photo. Hold the sticker steady and scan again.");
            code = value;
          },
        });
        if (!photo || !code) return;
        setQrCode(code);
        setDraft((current) => ({ ...current, qr: { uri: photo.uri, metadata: photo.metadata } }));
        setMessage(`QR read: ${code}`);
        return;
      }
      const photo = await captureFieldPhotoFromCamera({ preciseLocation: true });
      if (!photo) return;
      setDraft((current) => ({ ...current, [step]: { uri: photo.uri, metadata: photo.metadata } }));
    } catch (err) {
      if (err instanceof LocationUnavailableError) {
        setMessage(err.message);
        return;
      }
      setMessage(err instanceof Error ? err.message : "The photo could not be taken.");
    } finally {
      setCapturing(null);
    }
  }

  async function save() {
    const photos = draft as Record<ProductionBatchSampleStep, DraftPhoto>;
    if (steps.some((step) => !photos[step.key])) {
      setMessage("Add a photo for each step.");
      return;
    }
    if (qrCode.trim().length < 3) {
      setMessage("Scan the QR on the sample packet.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      setMessage(await saveProductionBatchSample({ summary, sampleQrCode: qrCode, photos }));
      onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The sample could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function attachDispatch() {
    setCapturing("dispatch");
    setMessage("");
    try {
      const photo = await captureFieldPhotoFromCamera({ preciseLocation: true });
      if (!photo) return;
      setSaving(true);
      setMessage(await saveProductionBatchDispatch({ summary, photo }));
      onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The proof could not be saved.");
    } finally {
      setCapturing(null);
      setSaving(false);
    }
  }

  const sample = detail?.sample ?? null;
  const waiting = summary.status === "waiting_for_sites";
  const ready = summary.status === "ready" && !saved;

  return (
    <View>
      <Text style={styles.cardTitle}>{summary.zone_name}</Text>
      <Text style={styles.meta}>
        {summary.feedstock_name} · {summary.sites_collected} of {summary.site_count} site samples
      </Text>
      <Text style={styles.meta}>{summary.batch_code}</Text>
      {detail?.sites.map((site) => (
        <Text key={site.site_key} style={styles.meta}>
          {site.site_name}: {site.sample_id ? `Collected · ${site.collector_name}` : "Site sample not taken"} · {site.run_count.toLocaleString("en-IN")} kiln runs
        </Text>
      ))}
      {waiting ? (
        <Text style={styles.body}>
          Collect the missing site composite samples first. This final sample is taken only when every site in the batch has one.
        </Text>
      ) : null}
      {saved ? (
        <View>
          <Text style={styles.status}>{saved.syncStatus === "failed" ? "Failed" : "Saved on this phone"}</Text>
          {saved.syncError ? <Text style={styles.error}>{saved.syncError}</Text> : null}
          <View style={styles.actions}>
            <PrimaryButton
              title={saved.syncStatus === "failed" ? "Retry" : "Upload now"}
              onPress={() => {
                setSaving(true);
                void retryProductionBatchSample(summary.production_batch_id)
                  .then((text) => {
                    setMessage(text);
                    onChanged();
                  })
                  .catch((err) => setMessage(err instanceof Error ? err.message : "Could not upload."))
                  .finally(() => setSaving(false));
              }}
              loading={saving}
            />
            {saved.syncStatus === "failed" ? (
              <PrimaryButton
                title="Retake"
                variant="outline"
                onPress={() => {
                  void discardProductionBatchSample(summary.production_batch_id).then(onChanged);
                }}
              />
            ) : null}
          </View>
        </View>
      ) : null}
      {ready ? (
        <View>
          <Text style={styles.body}>
            {summary.single_site
              ? "This zone has one site. Scan the QR on that site composite bag, then photograph it in storage."
              : "Combine every site composite sample, mix the pile, then scan the QR on the lab packet and store it."}
          </Text>
          {steps.map((step) => (
            <View key={step.key} style={styles.step}>
              <Text style={styles.stepDetail}>{step.detail}</Text>
              <PyrolysisPhotoSlot
                label={step.label}
                required
                localUri={draft[step.key]?.uri}
                metadata={draft[step.key]?.metadata}
                capturing={capturing === step.key}
                onCapture={() => void capture(step.key)}
                onRemove={() => {
                  if (step.key === "qr") setQrCode("");
                  setDraft((current) => ({ ...current, [step.key]: undefined }));
                }}
              />
            </View>
          ))}
          <PrimaryButton title="Save sample" onPress={() => void save()} loading={saving} />
        </View>
      ) : null}
      {sample && !saved ? (
        <View>
          <Text style={styles.status}>
            {productionBatchSampleStatusLabel(summary.status)} · QR {sample.sample_qr_code}
          </Text>
          <Text style={styles.meta}>Retention sample stays in storage until {sample.retention_until}.</Text>
          {sample.photos.map((photo) => (
            <PyrolysisPhotoSlot
              key={photo.step}
              label={photo.label}
              required
              remoteUrl={photo.signed_url}
              metadata={{ captured_at: photo.captured_at, latitude: photo.latitude, longitude: photo.longitude }}
              onCapture={() => undefined}
              readOnly
            />
          ))}
          {summary.status === "collected" ? (
            <PrimaryButton
              title="Attach dispatch proof"
              onPress={() => void attachDispatch()}
              loading={saving || capturing === "dispatch"}
            />
          ) : null}
          {sample.dispatch ? (
            <Text style={styles.meta}>Sent to the lab · {sample.dispatch.file_name}</Text>
          ) : null}
          {sample.report ? (
            <Text style={styles.meta}>
              Lab report · {sample.report.lab_name} · organic carbon {sample.report.organic_carbon_percent}% · H/Corg {sample.report.hcorg}
            </Text>
          ) : null}
        </View>
      ) : null}
      {message ? <Text style={styles.body}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.sm },
  back: { minHeight: 48, justifyContent: "center" },
  backText: { fontFamily: fonts.medium, fontSize: typeScale.label, color: colors.brunswick },
  body: { fontFamily: fonts.regular, fontSize: typeScale.body, color: colors.text, lineHeight: 22 },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
    minHeight: 48,
  },
  cardTitle: { fontFamily: fonts.medium, fontSize: typeScale.heading, color: colors.brunswick },
  meta: { fontFamily: fonts.regular, fontSize: typeScale.bodySmall, color: colors.textSecondary },
  status: { fontFamily: fonts.medium, fontSize: typeScale.label, color: colors.brunswick },
  error: { fontFamily: fonts.regular, fontSize: typeScale.bodySmall, color: colors.error },
  step: { gap: spacing.xs, marginBottom: spacing.sm },
  stepDetail: { fontFamily: fonts.regular, fontSize: typeScale.bodySmall, color: colors.textSecondary },
  actions: { gap: spacing.sm, marginTop: spacing.sm },
});
