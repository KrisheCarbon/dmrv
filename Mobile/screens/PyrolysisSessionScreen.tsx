import React, { useCallback, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Alert,
} from "react-native";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
import SyncStatusBadge, { syncBadgeState, type SyncBadgeState } from "../components/SyncStatusBadge";
import {
  ALLOW_EDIT_SYNCED_KILN_RUNS,
  ALLOW_INCOMPLETE_KILN_RUN_SUBMIT,
  getPyrolysisSession,
  getSessionKontikkis,
  isKontikkiReadyToSubmit,
  refreshPyrolysisReviewStatuses,
  submitSelectedKontikkisLocal,
} from "../services/pyrolysisService";
import {
  isPyrolysisSessionSyncing,
  processSyncQueue,
  retryFailedPyrolysisSyncs,
  subscribeSyncEvents,
} from "../services/syncService";
import {
  PYROLYSIS_STAGE_KEYS,
  isRainbowInfoComplete,
  isRainbowMoistureComplete,
  isRainbowQuenchComplete,
  isSamplePacketRecorded,
  normalizeStageSavedAt,
} from "@krishecarbon/shared";
import type { PyrolysisSession } from "../database/types";
import type { SessionKontikkiView } from "../services/pyrolysisService";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";

function formatStartedAt(createdAt: number): string {
  const date = new Date(createdAt);
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function hasPhoto(local?: string | null, remote?: string | null): boolean {
  return Boolean(local || remote);
}

function sectionState(done: boolean, started: boolean): "done" | "going" | "todo" {
  if (done) return "done";
  if (started) return "going";
  return "todo";
}

function sectionStateLabel(state: "done" | "going" | "todo"): string {
  if (state === "done") return "Done";
  if (state === "going") return "In progress";
  return "Not started";
}

function SectionStatus({
  steps,
}: {
  steps: Array<{ key: string; label: string; done: boolean; started: boolean }>;
}) {
  return (
    <View style={styles.statusWrap}>
      {steps.map((step) => {
        const state = sectionState(step.done, step.started);
        return (
          <View
            key={step.key}
            style={[
              styles.statusChip,
              state === "done" && styles.statusChipDone,
              state === "going" && styles.statusChipGoing,
            ]}
          >
            <Text
              style={[styles.statusName, state === "done" && styles.statusNameDone]}
              numberOfLines={1}
            >
              {step.label}
            </Text>
            <Text
              style={[
                styles.statusValue,
                state === "done" && styles.statusValueDone,
                state === "going" && styles.statusValueGoing,
              ]}
              numberOfLines={1}
            >
              {sectionStateLabel(state)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function KontikkiCard({
  row,
  sessionSync,
  onPress,
  onEdit,
}: {
  row: SessionKontikkiView;
  sessionSync: SyncBadgeState;
  onPress: () => void;
  onEdit?: () => void;
}) {
  const isComplete = isKontikkiReadyToSubmit(row);
  const allDone = isComplete;
  const savedStages = normalizeStageSavedAt(row.payload?.stage_saved_at);
  const isDraft = row.submissionStatus !== "submitted";
  const runSync = syncBadgeState({
    submitted: !isDraft,
    uploadStatus: row.uploadStatus,
    syncing: sessionSync === "syncing" && row.uploadStatus !== "synced",
  });

  return (
    <View style={styles.card}>
      <View style={styles.cardBody}>
      <View style={styles.cardTop}>
        <View style={styles.cardIdentity}>
          <Text style={styles.cardTitle}>{row.kontikkiCode}</Text>
          <Text style={styles.cardStarted}>{formatStartedAt(row.createdAt)}</Text>
        </View>
        {isDraft ? (
          allDone ? <Text style={[styles.badge, styles.badgeDone]}>Done</Text> : null
        ) : (
          <SyncStatusBadge state={runSync} />
        )}
      </View>

        {row.clusterName ? (
          <Text style={styles.clusterName}>{row.clusterName}</Text>
        ) : null}
        {row.reviewStatus || row.uploadStatus === "synced" ? (
          <ReviewStatusBadge status={row.reviewStatus || "pending"} />
        ) : null}
        {row.reviewerNotes ? (
          <Text style={styles.reviewNotes}>{row.reviewerNotes}</Text>
        ) : null}
        <SectionStatus
          steps={
            row.standard === "rainbow"
              ? [
                  {
                    key: "info",
                    label: "Info",
                    done:
                      row.infoCompleted ||
                      isRainbowInfoComplete({
                        batchNumber: row.payload.batch_number,
                        feedstockId: row.payload.feedstock_id,
                        feedstockName: row.payload.feedstock_name,
                        feedstockClass:
                          row.payload.feedstock_class === "woody" ||
                          row.payload.feedstock_class === "other"
                            ? row.payload.feedstock_class
                            : null,
                        feedstockPhoto:
                          row.payload.feedstock_photo_local_uri || row.payload.feedstock_photo_url,
                        kilnPhoto: row.payload.kiln_photo_local_uri || row.payload.kiln_photo_url,
                        requireSourceFarm: Boolean(
                          row.payload.source_farm_id || row.payload.source_farm_field_id,
                        ),
                        sourceFarmId: row.payload.source_farm_id,
                        sourceFarmFieldId: row.payload.source_farm_field_id,
                      }),
                    started: Boolean(
                      row.infoCompleted ||
                        hasPhoto(row.payload.kiln_photo_local_uri, row.payload.kiln_photo_url) ||
                        row.payload.batch_number?.trim() ||
                        row.payload.feedstock_id ||
                        row.payload.feedstock_name?.trim() ||
                        row.payload.feedstock_class ||
                        hasPhoto(
                          row.payload.feedstock_photo_local_uri,
                          row.payload.feedstock_photo_url,
                        ),
                    ),
                  },
                  {
                    key: "moisture",
                    label: "Moisture",
                    done: isRainbowMoistureComplete(
                      row.payload.moisture_readings ?? [],
                      row.payload.feedstock_name,
                      row.payload.feedstock_class === "woody" ||
                        row.payload.feedstock_class === "other"
                        ? row.payload.feedstock_class
                        : null,
                      row.payload.feedstock_quantity,
                    ),
                    started: (row.payload.moisture_readings ?? []).some(
                      (reading) =>
                        reading.reading != null ||
                        hasPhoto(reading.photo_local_uri, reading.photo_url),
                    ),
                  },
                  {
                    key: "loads",
                    label: "Layers",
                    done: Boolean(row.productionCompleted),
                    started: Boolean(
                      row.productionCompleted ||
                        (row.biomassLoads ?? []).some((load) =>
                          hasPhoto(load.photo_local_uri, load.photo_url),
                        ) ||
                        hasPhoto(
                          row.payload.flame_curtain_photo_local_uri,
                          row.payload.flame_curtain_photo_url,
                        ),
                    ),
                  },
                  {
                    key: "volume",
                    label: "Level",
                    done:
                      hasPhoto(
                        row.payload.volume_level_photo_local_uri,
                        row.payload.volume_level_photo_url,
                      ) &&
                      Number(row.payload.biochar_volume_liters) > 0 &&
                      Number(row.payload.biochar_mass_kg) > 0,
                    started: Boolean(
                      hasPhoto(
                        row.payload.volume_level_photo_local_uri,
                        row.payload.volume_level_photo_url,
                      ) ||
                        Number(row.payload.biochar_volume_liters) > 0 ||
                        Number(row.payload.biochar_mass_kg) > 0,
                    ),
                  },
                  {
                    key: "quench",
                    label: "Quenching",
                    done: isRainbowQuenchComplete({
                      lastLayerConfirmed: Boolean(row.payload.last_layer_confirmed),
                      quenchStartPhoto:
                        row.payload.quench_start_photo_local_uri || row.payload.quench_start_photo_url,
                      quenchEndPhoto:
                        row.payload.quench_end_photo_local_uri || row.payload.quench_end_photo_url,
                      quenchVideo: row.payload.quench_video_local_uri || row.payload.quench_video_url,
                      quenchPhotoCount: (row.payload.quench_photos ?? []).filter(
                        (photo) => photo.photo_local_uri || photo.photo_url,
                      ).length,
                    }),
                    started: Boolean(
                      hasPhoto(
                        row.payload.quench_start_photo_local_uri,
                        row.payload.quench_start_photo_url,
                      ) ||
                        hasPhoto(
                          row.payload.quench_end_photo_local_uri,
                          row.payload.quench_end_photo_url,
                        ) ||
                        hasPhoto(row.payload.quench_video_local_uri, row.payload.quench_video_url) ||
                        (row.payload.quench_photos ?? []).some((photo) =>
                          hasPhoto(photo.photo_local_uri, photo.photo_url),
                        ),
                    ),
                  },
                  ...(row.payload.source_farm_id
                    ? [
                        {
                          key: "yield",
                          label: "Yield",
                          done: Boolean(row.yieldCompleted),
                          started: Boolean(
                            row.yieldCompleted ||
                              hasPhoto(
                                row.payload.ground_pour_photo_local_uri,
                                row.payload.ground_pour_photo_url,
                              ),
                          ),
                        },
                      ]
                    : []),
                  {
                    key: "sample",
                    label: "Sample",
                    done:
                      row.sampleCompleted || isSamplePacketRecorded(row.payload),
                    started: Boolean(
                      row.sampleCompleted ||
                        row.payload.sample_qr_code?.trim() ||
                        hasPhoto(
                          row.payload.sample_packet_photo_local_uri,
                          row.payload.sample_packet_photo_url,
                        ),
                    ),
                  },
                ]
              : [
                  {
                    key: "info",
                    label: "Info",
                    done: row.infoCompleted,
                    started: Boolean(
                      row.infoCompleted ||
                        hasPhoto(row.payload.kiln_photo_local_uri, row.payload.kiln_photo_url) ||
                        row.payload.batch_number?.trim() ||
                        row.payload.feedstock_id ||
                        row.payload.feedstock_name?.trim() ||
                        hasPhoto(
                          row.payload.feedstock_photo_local_uri,
                          row.payload.feedstock_photo_url,
                        ),
                    ),
                  },
                  {
                    key: "moisture",
                    label: "Moisture",
                    done: row.moistureCompleted,
                    started: (row.payload.moisture_readings ?? []).some(
                      (reading) =>
                        reading.reading != null ||
                        hasPhoto(reading.photo_local_uri, reading.photo_url),
                    ),
                  },
                  ...PYROLYSIS_STAGE_KEYS.map((stage) => ({
                    key: stage,
                    label:
                      stage === "initial"
                        ? "Initial"
                        : stage === "middle"
                          ? "Middle"
                          : stage === "final"
                            ? "Final"
                            : "Quenching",
                    done: Boolean(savedStages[stage]),
                    started: Boolean(
                      savedStages[stage] ||
                        hasPhoto(
                          row.payload.stage_photos?.[stage]?.local_uri,
                          row.payload.stage_photos?.[stage]?.url,
                        ),
                    ),
                  })),
                  {
                    key: "yield",
                    label: "Yield",
                    done: row.pyrolysisCompleted,
                    started: Boolean(
                      row.pyrolysisCompleted ||
                        row.payload.comment?.trim() ||
                        hasPhoto(
                          row.payload.ground_pour_photo_local_uri,
                          row.payload.ground_pour_photo_url,
                        ),
                    ),
                  },
                  {
                    key: "sample",
                    label: "Sample",
                    done:
                      row.sampleCompleted || isSamplePacketRecorded(row.payload),
                    started: Boolean(
                      row.sampleCompleted ||
                        row.payload.sample_qr_code?.trim() ||
                        hasPhoto(
                          row.payload.sample_packet_photo_local_uri,
                          row.payload.sample_packet_photo_url,
                        ),
                    ),
                  },
                ]
          }
        />
        {row.kilnRunCode?.trim() ? (
          <Text style={styles.kilnRunCode}>Kiln run ID: {row.kilnRunCode.trim()}</Text>
        ) : null}
        {row.batchNumber?.trim() || row.payload?.batch_number?.trim() ? (
          <Text style={styles.sampleMeta}>
            Field batch: {(row.batchNumber || row.payload?.batch_number || "").trim()}
          </Text>
        ) : null}
        {row.generatedBatchCode?.trim() ? (
          <Text style={styles.sampleMeta}>
            Production batch: {row.generatedBatchCode.trim()}
          </Text>
        ) : null}
      </View>
      {onEdit ? (
        <PrimaryButton title="Edit" onPress={onEdit} />
      ) : (
        <PrimaryButton title="Open kiln run" variant="outline" onPress={onPress} />
      )}
    </View>
  );
}

export default function PyrolysisSessionScreen({ route, navigation }) {
  const sessionId = route.params?.sessionId;
  const [session, setSession] = useState<PyrolysisSession | null>(null);
  const [kontikkis, setKontikkis] = useState<SessionKontikkiView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const loadLocal = useCallback(async () => {
    if (!sessionId) {
      setLoading(false);
      Alert.alert("Batch not found", "This pyrolysis batch is missing.", [
        { text: "OK", onPress: () => navigation.goBack() }
      ]);
      return;
    }
    try {
      const sessionRow = await getPyrolysisSession(sessionId);
      const kontikkiRows = await getSessionKontikkis(sessionRow.id);
      setSession(sessionRow);
      setKontikkis(kontikkiRows);
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Could not open this kiln-run session.",
      );
    } finally {
      setLoading(false);
    }
  }, [sessionId, navigation]);

  // Review status/notes are cosmetic (admin feedback) — fetch them in the
  // background after the local data is already on screen instead of
  // blocking the whole screen behind a spinner on every visit.
  const refreshReviewStatusInBackground = useCallback(async () => {
    try {
      await refreshPyrolysisReviewStatuses();
      await loadLocal();
    } catch {
      // Offline or backend unreachable — keep last known review status.
    }
  }, [loadLocal]);

  React.useEffect(() => {
    const unsubscribe = navigation.addListener("focus", () => {
      // Only show the full spinner the first time this session is opened;
      // on subsequent focuses (e.g. returning from a kontikki form) just
      // refresh the already-visible data in place.
      if (!session) setLoading(true);
      loadLocal()
        .then(() => processSyncQueue())
        .then(() => loadLocal())
        .then(() => refreshReviewStatusInBackground());
    });
    const unsubscribeSync = subscribeSyncEvents((event) => {
      if (event.type === "pyrolysisSyncStart" && String(event.sessionId) === String(sessionId)) {
        setSyncing(true);
      }
      if (event.type === "pyrolysisSyncComplete" && String(event.sessionId) === String(sessionId)) {
        setSyncing(false);
        void loadLocal();
      }
      if (event.type === "syncEnd" || event.type === "syncStart") {
        void loadLocal();
      }
    });
    return () => {
      unsubscribe();
      unsubscribeSync();
    };
  }, [navigation, loadLocal, refreshReviewStatusInBackground, session, sessionId]);

  const draftRows = useMemo(
    () => kontikkis.filter((row) => row.submissionStatus !== "submitted"),
    [kontikkis],
  );
  const submittedRows = useMemo(
    () => kontikkis.filter((row) => row.submissionStatus === "submitted"),
    [kontikkis],
  );

  const startedCount = kontikkis.length;
  const completedCount = useMemo(
    () =>
      kontikkis.filter(
        (row) => row.submissionStatus === "submitted" || isKontikkiReadyToSubmit(row),
      ).length,
    [kontikkis],
  );
  const canSubmit =
    draftRows.length > 0 &&
    (ALLOW_INCOMPLETE_KILN_RUN_SUBMIT ||
      draftRows.every((row) => isKontikkiReadyToSubmit(row)));
  const sessionSync = syncBadgeState({
    submitted: submittedRows.length > 0,
    uploadStatus: session?.uploadStatus,
    syncing: syncing || (sessionId ? isPyrolysisSessionSyncing(sessionId) : false),
  });

  async function retrySync() {
    setRetrying(true);
    try {
      await retryFailedPyrolysisSyncs();
      await processSyncQueue();
      await loadLocal();
    } finally {
      setRetrying(false);
    }
  }

  function openKontikki(row: SessionKontikkiView) {
    navigation.navigate("PyrolysisKontikkiWorkflow", {
      sessionId,
      kontikkiRowId: row.id,
      kontikkiCode: row.kontikkiCode,
    });
  }

  async function submitAll(batchRowIds: string[]) {
    try {
      setSubmitting(true);
      await submitSelectedKontikkisLocal(sessionId, batchRowIds);
      const refreshed = await getPyrolysisSession(sessionId);
      await loadLocal();
      void processSyncQueue().then(() => loadLocal());

      if (refreshed.status !== "active") {
        Alert.alert(
          "Batch submitted",
          ALLOW_EDIT_SYNCED_KILN_RUNS
            ? "This batch is saved on your device and will sync to the cloud when online. You can still edit these entries today."
            : "This batch is saved on your device and will sync to the cloud when online. The entries can no longer be changed.",
          [{ text: "OK", onPress: () => navigation.navigate("PyrolysisDashboard") }],
        );
      } else {
        Alert.alert(
          "Submitted",
          ALLOW_EDIT_SYNCED_KILN_RUNS
            ? "This batch is saved on your device and will sync to the cloud when online. You can still edit these entries today."
            : "This batch is saved on your device and will sync to the cloud when online. The entries can no longer be changed.",
        );
      }
    } catch (err) {
      Alert.alert(
        "Cannot submit",
        err instanceof Error ? err.message : "Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmitBatch() {
    const draftIds = draftRows.map((row) => row.id);
    if (draftIds.length === 0 || !canSubmit) return;

    const batchWord = startedCount === 1 ? "kiln run" : "kiln runs";
    const message = ALLOW_EDIT_SYNCED_KILN_RUNS
      ? `Submit keeps every started ${batchWord} on record. You can still edit these entries today.`
      : `You have started ${startedCount} ${batchWord} in this session and every required entry is filled. Submit keeps every run on record. Once submitted, the entries cannot be changed.`;

    Alert.alert("Submit", message, [
      { text: "Cancel", style: "cancel" },
      { text: "Submit", onPress: () => void submitAll(draftIds) },
    ]);
  }

  if (loading) {
    return (
      <ScreenShell style={styles.shell}>
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      </ScreenShell>
    );
  }

  if (!session) {
    return (
      <ScreenShell style={styles.shell}>
        <ScreenHeader title="Pyrolysis batch" onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <Text style={styles.loadError}>
            {loadError ?? "This kiln-run session is not on this phone."}
          </Text>
          <PrimaryButton title="Try again" onPress={() => void loadLocal()} />
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell style={styles.shell}>
      <ScreenHeader
        title="Pyrolysis batch"
        subtitle={`${kontikkis.length} ${kontikkis.length === 1 ? "kiln run" : "kiln runs"}`}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {submittedRows.length > 0 ? (
          <View style={styles.syncHeader}>
            <SyncStatusBadge state={sessionSync} />
            {sessionSync === "failed" && session.syncError ? (
              <Text style={styles.syncError}>{session.syncError}</Text>
            ) : null}
          </View>
        ) : null}

        {draftRows.map((row) => (
          <KontikkiCard
            key={row.id}
            row={row}
            sessionSync={sessionSync}
            onPress={() => openKontikki(row)}
          />
        ))}

        {submittedRows.map((row) => (
          <KontikkiCard
            key={row.id}
            row={row}
            sessionSync={sessionSync}
            onPress={() => openKontikki(row)}
            onEdit={
              ALLOW_EDIT_SYNCED_KILN_RUNS ? () => openKontikki(row) : undefined
            }
          />
        ))}
      </ScrollView>

      {session.status === "active" && draftRows.length > 0 ? (
        <View style={styles.footer}>
          <Text style={styles.footerMeta}>
            {canSubmit
              ? `${completedCount} of ${startedCount} ${
                  startedCount === 1 ? "kiln run" : "kiln runs"
                } ready`
              : `${completedCount} of ${startedCount} ready`}
          </Text>
          {canSubmit ? (
            <PrimaryButton
              title="Submit"
              onPress={handleSubmitBatch}
              loading={submitting}
            />
          ) : null}
        </View>
      ) : sessionSync === "failed" ? (
        <View style={styles.footer}>
          <PrimaryButton
            title="Retry"
            variant="outline"
            onPress={() => void retrySync()}
            loading={retrying}
          />
        </View>
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  shell: { backgroundColor: colors.chalk },
  scroll: { flex: 1 },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  loadError: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.text,
    textAlign: "center",
  },
  syncHeader: {
    gap: spacing.xs,
  },
  syncError: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    gap: spacing.sm,
  },
  cardBody: {
    gap: spacing.xs,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  cardIdentity: {
    flex: 1,
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  cardTitle: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  cardStarted: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
  },
  collectBtn: {
    alignSelf: "flex-start",
    marginTop: spacing.sm,
    minHeight: 48,
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.chalk,
    paddingHorizontal: spacing.md,
  },
  collectBtnText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  cardMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  clusterName: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.brunswick,
  },
  reviewNotes: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  badge: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.warning,
    textTransform: "uppercase",
  },
  badgeDone: {
    color: colors.success,
  },
  statusWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  statusChip: {
    width: "31.5%",
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    gap: spacing.xs,
  },
  statusChipGoing: {
    borderColor: colors.warning,
    backgroundColor: colors.warningBg,
  },
  statusChipDone: {
    borderColor: colors.chartreuse,
    backgroundColor: colors.chartreuse,
  },
  statusName: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.text,
  },
  statusNameDone: {
    color: colors.brunswick,
  },
  statusValue: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  statusValueGoing: {
    color: colors.warning,
  },
  statusValueDone: {
    color: colors.brunswick,
  },
  kilnRunCode: {
    marginTop: spacing.xs,
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  sampleMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.brunswick,
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.white,
  },
  footerMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    textAlign: "center",
  },
});
