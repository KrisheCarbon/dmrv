import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import {
  SITE_COMPOSITE_SAMPLE_STEPS,
  siteCompositeSupervisorNotice,
  type FieldPhotoMetadata,
  type SiteCompositeBatchCard,
  type SiteCompositeSampleStep,
} from "@krishecarbon/shared";
import { ScreenShell } from "../components/ScreenHeader";
import ScreenHeader from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import { LocationUnavailableError, captureFieldPhotoFromCamera } from "../services/fieldPhoto";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import { readQrCodeFromPhoto } from "../utils/readQrCode";
import {
  discardSiteCompositeSample,
  listLocalSiteCompositeSamples,
  listSiteCompositeBatches,
  retrySiteCompositeSample,
  saveSiteCompositeSample,
  type LocalSiteCompositeSample,
} from "../services/siteCompositeSampleService";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type DraftPhoto = { uri: string; metadata: FieldPhotoMetadata };

function formatDay(value: string): string {
  const [year, month, day] = value.slice(0, 10).split("-");
  const index = Number(month) - 1;
  if (!year || !day || index < 0 || index > 11) return value;
  return `${Number(day)} ${MONTHS[index]} ${year}`;
}

function formatTonnes(value: number): string {
  return `${value.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t`;
}

function sampleKey(productionBatchId: string, siteKey: string | null | undefined): string {
  return `${productionBatchId}:${siteKey || "unassigned"}`;
}

function formatRuns(value: number): string {
  return value.toLocaleString("en-IN");
}

function cardFromLocal(saved: LocalSiteCompositeSample): SiteCompositeBatchCard {
  return {
    production_batch_id: saved.productionBatchId,
    zone_site_id: saved.zoneSiteId ?? null,
    site_key: saved.siteKey || "unassigned",
    batch_code: saved.batchCode,
    site_name: saved.siteName,
    feedstock_name: saved.feedstockName,
    zone_name: saved.zoneName,
    started_on: saved.startedOn,
    ended_on: saved.endedOn,
    dry_biochar_tonnes: saved.dryBiocharTonnes,
    run_count: saved.runCount,
    close_reason: saved.closeReason,
    supervisor_notice: siteCompositeSupervisorNotice(
      saved.closeReason,
      saved.startedOn,
      saved.dryBiocharTonnes,
    ),
    sample: null,
  };
}

export default function SiteCompositeSampleScreen({ navigation }) {
  const [rows, setRows] = useState<SiteCompositeBatchCard[]>([]);
  const [local, setLocal] = useState<LocalSiteCompositeSample[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [remote, saved] = await Promise.all([
        listSiteCompositeBatches(),
        listLocalSiteCompositeSamples(),
      ]);
      setRows(remote);
      setLocal(saved);
    } catch (err) {
      setRows([]);
      setLocal(await listLocalSiteCompositeSamples().catch(() => []));
      setError(err instanceof Error ? err.message : "Could not load closed batches.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const selectedLocal = local.find((row) => sampleKey(row.productionBatchId, row.siteKey) === selectedId) ?? null;
  const selected =
    rows.find((row) => sampleKey(row.production_batch_id, row.site_key) === selectedId) ??
    (selectedLocal ? cardFromLocal(selectedLocal) : null);
  const localOnly = local.filter(
    (item) => !rows.some((row) => sampleKey(row.production_batch_id, row.site_key) === sampleKey(item.productionBatchId, item.siteKey)),
  );
  const waiting = rows.filter(
    (row) => !row.sample && !local.some((item) => sampleKey(item.productionBatchId, item.siteKey) === sampleKey(row.production_batch_id, row.site_key)),
  ).length;

  return (
    <ScreenShell>
      <ScrollView contentContainerStyle={styles.content} style={styles.scroll}>
        <Pressable
          style={styles.back}
          onPress={() => (selectedId ? setSelectedId(null) : navigation.goBack())}
        >
          <Text style={styles.backText}>{selectedId ? "All batches" : "Back"}</Text>
        </Pressable>
        <ScreenHeader title="Site composite sample" />
        {selected ? (
          <BatchSample
            card={selected}
            saved={selectedLocal}
            onChanged={() => {
              void load();
            }}
          />
        ) : (
          <>
            <Text style={styles.body}>
              Take one Site Composite Sample from each site after the zone batch reaches 200 tonnes, from each kiln's dry bulk density, or 6 months after it started.
            </Text>
            {loading ? <ActivityIndicator color={colors.brunswick} /> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {!loading && rows.length === 0 ? (
              <Text style={styles.body}>No production batch has closed yet.</Text>
            ) : null}
            {!loading && waiting > 0 ? (
              <Text style={styles.waiting}>
                {waiting === 1 ? "1 site needs a sample" : `${waiting} sites need a sample`}
              </Text>
            ) : null}
            {localOnly.map((saved) => (
              <Pressable
                key={sampleKey(saved.productionBatchId, saved.siteKey)}
                style={styles.card}
                onPress={() => setSelectedId(sampleKey(saved.productionBatchId, saved.siteKey))}
              >
                <Text style={styles.cardTitle}>{saved.siteName}</Text>
                <Text style={styles.meta}>{saved.feedstockName}</Text>
                <Text style={styles.status}>
                  {saved.syncStatus === "failed" ? "Failed" : "Saved on this phone"}
                </Text>
              </Pressable>
            ))}
            {rows.map((row) => {
              const key = sampleKey(row.production_batch_id, row.site_key);
              const saved = local.find((item) => sampleKey(item.productionBatchId, item.siteKey) === key);
              const status = row.sample ? "Synced" : saved?.syncStatus === "failed" ? "Failed" : saved ? "Saved on this phone" : "Sample not taken";
              return (
                <Pressable key={key} style={styles.card} onPress={() => setSelectedId(key)}>
                  <Text style={styles.cardTitle}>{row.site_name}</Text>
                  <Text style={styles.meta}>{row.feedstock_name}</Text>
                  <Text style={styles.meta}>
                    {formatTonnes(row.dry_biochar_tonnes)} · {formatRuns(row.run_count)} kiln runs · closed on {row.close_reason}
                  </Text>
                  {row.sample ? null : <Text style={styles.waiting}>{row.supervisor_notice}</Text>}
                  <Text style={styles.meta}>
                    {formatDay(row.started_on)} – {formatDay(row.ended_on)}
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

function BatchSample({
  card,
  saved,
  onChanged,
}: {
  card: SiteCompositeBatchCard;
  saved: LocalSiteCompositeSample | null;
  onChanged: () => void;
}) {
  const [draft, setDraft] = useState<Partial<Record<SiteCompositeSampleStep, DraftPhoto>>>({});
  const [sampleQr, setSampleQr] = useState("");
  const [capturing, setCapturing] = useState<SiteCompositeSampleStep | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function capture(step: SiteCompositeSampleStep) {
    setMessage("");
    setCapturing(step);
    try {
      if (step === "packet") {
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
        setSampleQr(code);
        setDraft((current) => ({ ...current, packet: { uri: photo.uri, metadata: photo.metadata } }));
        setMessage(`QR stored: ${code}`);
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
    if (SITE_COMPOSITE_SAMPLE_STEPS.some((step) => !draft[step.key])) {
      setMessage("Add the mixed pile photo and the packet photo.");
      return;
    }
    if (sampleQr.trim().length < 3) {
      setMessage("Scan the QR on the site sample packet.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const result = await saveSiteCompositeSample({ card, photos: draft, sampleQrCode: sampleQr });
      setMessage(result.message);
      onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The sample could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <View>
      <Text style={styles.cardTitle}>{card.batch_code}</Text>
      <Text style={styles.meta}>
        {card.site_name} · {card.feedstock_name} · {card.zone_name}
      </Text>
      <Text style={styles.meta}>
        {formatTonnes(card.dry_biochar_tonnes)} from {formatRuns(card.run_count)} kiln runs. Closed on {card.close_reason}, {formatDay(card.ended_on)}.
      </Text>
      <Text style={styles.body}>
        Photograph the mixed pile, then photograph the packet and scan its QR. This QR is the site sample id.
      </Text>

      {card.sample ? (
        <View>
          <Text style={styles.status}>Synced · {card.sample.collector_name}</Text>
          {card.sample.sample_qr_code ? (
            <Text style={styles.meta}>QR {card.sample.sample_qr_code}</Text>
          ) : null}
          {card.sample.photos.map((photo) => (
            <PyrolysisPhotoSlot
              key={photo.step}
              label={photo.label}
              required
              remoteUrl={photo.signed_url}
              metadata={{
                captured_at: photo.captured_at,
                latitude: photo.latitude,
                longitude: photo.longitude,
              }}
              onCapture={() => undefined}
              readOnly
            />
          ))}
        </View>
      ) : saved ? (
        <View>
          <Text style={styles.status}>
            {saved.syncStatus === "failed" ? "Failed" : "Saved on this phone"}
          </Text>
          {saved.syncError ? <Text style={styles.error}>{saved.syncError}</Text> : null}
          {saved.photos.map((photo) => {
            const copy = SITE_COMPOSITE_SAMPLE_STEPS.find((step) => step.key === photo.step);
            return (
              <PyrolysisPhotoSlot
                key={photo.step}
                label={copy?.label ?? photo.step}
                required
                localUri={photo.uri}
                metadata={photo.metadata}
                onCapture={() => undefined}
                readOnly
              />
            );
          })}
          <View style={styles.actions}>
            <PrimaryButton
              title={saved.syncStatus === "failed" ? "Retry" : "Upload now"}
              onPress={() => {
                setSaving(true);
                void retrySiteCompositeSample(card.production_batch_id, card.site_key)
                  .then((result) => {
                    setMessage(result.message);
                    onChanged();
                  })
                  .catch((err) => setMessage(err instanceof Error ? err.message : "Could not upload."))
                  .finally(() => setSaving(false));
              }}
              loading={saving}
            />
            {saved.syncStatus === "failed" ? (
              <PrimaryButton
                title="Retake photos"
                variant="outline"
                onPress={() => {
                  void discardSiteCompositeSample(card.production_batch_id, card.site_key).then(onChanged);
                }}
              />
            ) : null}
          </View>
        </View>
      ) : (
        <View>
          {SITE_COMPOSITE_SAMPLE_STEPS.map((step) => (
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
                  if (step.key === "packet") setSampleQr("");
                  setDraft((current) => ({ ...current, [step.key]: undefined }));
                }}
              />
            </View>
          ))}
          {message ? <Text style={styles.error}>{message}</Text> : null}
          <PrimaryButton title="Save sample" onPress={() => void save()} loading={saving} />
        </View>
      )}
      {card.sample && message ? <Text style={styles.body}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  back: { minHeight: 48, justifyContent: "center" },
  backText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.text,
  },
  waiting: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.warning,
  },
  card: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
    minHeight: 48,
  },
  cardTitle: {
    fontFamily: fonts.bold,
    fontSize: typeScale.heading,
    color: colors.text,
  },
  meta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
  },
  status: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.brunswick,
    marginTop: spacing.xs,
  },
  step: { gap: spacing.xs, marginBottom: spacing.sm },
  stepDetail: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    lineHeight: 21,
    color: colors.textSecondary,
  },
  error: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.error,
  },
  actions: { gap: spacing.sm, marginTop: spacing.md },
});
