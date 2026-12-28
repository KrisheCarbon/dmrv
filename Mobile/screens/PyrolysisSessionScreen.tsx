import React, { useCallback, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
import {
  getPyrolysisSession,
  getSessionKontikkis,
  isKontikkiReadyToSubmit,
  kontikkiSectionProgress,
  refreshPyrolysisReviewStatuses,
  submitSelectedKontikkisLocal,
} from "../services/pyrolysisService";
import {
  PYROLYSIS_STAGE_KEYS,
  normalizeStageSavedAt,
} from "@krishecarbon/shared";
import type { PyrolysisSession } from "../database/types";
import type { SessionKontikkiView } from "../services/pyrolysisService";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";

function KontikkiCard({
  row,
  onPress,
}: {
  row: SessionKontikkiView;
  onPress: () => void;
}) {
  const progress = kontikkiSectionProgress(row);
  const isComplete = isKontikkiReadyToSubmit(row);
  const allDone = isComplete;
  const savedStages = normalizeStageSavedAt(row.payload?.stage_saved_at);
  const isDraft = row.submissionStatus !== "submitted";

  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <Text style={styles.cardTitle}>{row.kontikkiCode}</Text>
        <Text style={[styles.badge, allDone && styles.badgeDone]}>
          {!isDraft ? "Submitted" : allDone ? "Done" : `${progress}%`}
        </Text>
      </View>

      {isDraft && !isComplete ? (
        <Text style={styles.incompleteHint}>Not fully completed.</Text>
      ) : null}

      <TouchableOpacity onPress={onPress} activeOpacity={0.85}>
        {row.zoneName ? (
          <Text style={styles.zoneName}>{row.zoneName}</Text>
        ) : null}
        {row.reviewStatus || row.uploadStatus === "synced" ? (
          <ReviewStatusBadge status={row.reviewStatus || "pending"} />
        ) : null}
        {row.reviewerNotes ? (
          <Text style={styles.reviewNotes}>{row.reviewerNotes}</Text>
        ) : null}
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progress}%` }]} />
        </View>
        <View style={styles.stepRow}>
          {(row.standard === "rainbow"
            ? [
                { key: "info", label: `Info ${row.infoCompleted ? "✓" : "·"}` },
                { key: "moisture", label: `Moisture ${row.moistureCompleted ? "✓" : "·"}` },
                { key: "loads", label: `Loads ${row.productionCompleted ? "✓" : "·"}` },
                {
                  key: "volume",
                  label: `Level ${
                    row.payload.volume_level_photo_local_uri || row.payload.volume_level_photo_url
                      ? "✓"
                      : "·"
                  }`,
                },
                ...(row.payload.source_farm_id
                  ? [{ key: "yield", label: `Ground ${row.yieldCompleted ? "✓" : "·"}` }]
                  : []),
                { key: "sample", label: `Sample ${row.sampleCompleted ? "✓" : "·"}` },
              ]
            : [
                { key: "info", label: `Info ${row.infoCompleted ? "✓" : "·"}` },
                { key: "moisture", label: `Moisture ${row.moistureCompleted ? "✓" : "·"}` },
                ...PYROLYSIS_STAGE_KEYS.map((stage) => ({
                  key: stage,
                  label: `${
                    stage === "initial"
                      ? "Init"
                      : stage === "middle"
                        ? "Mid"
                        : stage === "final"
                          ? "Fin"
                          : "Quench"
                  } ${savedStages[stage] ? "✓" : "·"}`,
                })),
                { key: "yield", label: `Yield ${row.pyrolysisCompleted ? "✓" : "·"}` },
                { key: "sample", label: `Sample ${row.sampleCompleted ? "✓" : "·"}` },
              ]
          ).map((step) => (
            <View key={step.key} style={styles.stepChip}>
              <Text style={styles.stepChipText}>{step.label}</Text>
            </View>
          ))}
        </View>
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
      </TouchableOpacity>
    </View>
  );
}

export default function PyrolysisSessionScreen({ route, navigation }) {
  const sessionId = route.params?.sessionId;
  const [session, setSession] = useState<PyrolysisSession | null>(null);
  const [kontikkis, setKontikkis] = useState<SessionKontikkiView[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadLocal = useCallback(async () => {
    if (!sessionId) {
      setLoading(false);
      Alert.alert("Batch not found", "This pyrolysis batch is missing.", [
        { text: "OK", onPress: () => navigation.goBack() }
      ]);
      return;
    }
    try {
      const [sessionRow, kontikkiRows] = await Promise.all([
        getPyrolysisSession(sessionId),
        getSessionKontikkis(sessionId),
      ]);
      setSession(sessionRow);
      setKontikkis(kontikkiRows);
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
      loadLocal().then(() => refreshReviewStatusInBackground());
    });
    return unsubscribe;
  }, [navigation, loadLocal, refreshReviewStatusInBackground, session]);

  const batchProgress = useMemo(() => {
    if (kontikkis.length === 0) return 0;
    const total = kontikkis.reduce((sum, row) => sum + kontikkiSectionProgress(row), 0);
    return Math.round(total / kontikkis.length);
  }, [kontikkis]);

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

      if (refreshed.status !== "active") {
        Alert.alert(
          "Batch submitted",
          "This batch is saved on your device and will sync to the cloud when online. The entries can no longer be changed.",
          [{ text: "OK", onPress: () => navigation.navigate("PyrolysisDashboard") }],
        );
      } else {
        Alert.alert(
          "Submitted",
          "This batch is saved on your device and will sync to the cloud when online. The entries can no longer be changed.",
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
    if (draftIds.length === 0) return;

    const batchWord = startedCount === 1 ? "batch" : "batches";
    const completedVerb = completedCount === 1 ? "is" : "are";
    const allComplete = startedCount > 0 && completedCount === startedCount;
    const message = allComplete
      ? `You have started ${startedCount} ${batchWord} in this session and all of them are fully completed. Submit keeps every run on record. Once submitted, the entries cannot be changed.`
      : `You have started ${startedCount} ${batchWord} in this session. Only ${completedCount} of them ${completedVerb} fully completed. Incomplete and failed runs are submitted with the rest. Once submitted, the entries cannot be changed.`;

    Alert.alert("Submit", message, [
      { text: "Cancel", style: "cancel" },
      { text: "Submit", onPress: () => void submitAll(draftIds) },
    ]);
  }

  if (loading || !session) {
    return (
      <ScreenShell>
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScreenHeader
        title="Pyrolysis batch"
        subtitle={`${batchProgress}% complete · ${kontikkis.length} kontikki(s)`}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.noteCard}>
          <Text style={styles.noteText}>
            Tap a kontikki to record batch info, moisture, pyrolysis stages, yield,
            and sample. Every run stays on record, including ones that fail or stay
            incomplete. Submit is available as soon as this session is started.
            Once submitted, the entries cannot be changed.
          </Text>
        </View>

        {draftRows.map((row) => (
          <KontikkiCard
            key={row.id}
            row={row}
            onPress={() => openKontikki(row)}
          />
        ))}

        {submittedRows.map((row) => (
          <KontikkiCard
            key={row.id}
            row={row}
            onPress={() => openKontikki(row)}
          />
        ))}
      </ScrollView>

      {session.status === "active" && draftRows.length > 0 ? (
        <View style={styles.footer}>
          <Text style={styles.footerMeta}>
            {completedCount} of {startedCount}{" "}
            {startedCount === 1 ? "batch" : "batches"} fully completed
          </Text>
          <PrimaryButton
            title="Submit"
            onPress={handleSubmitBatch}
            loading={submitting}
          />
        </View>
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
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
  },
  noteCard: {
    backgroundColor: colors.chalk,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  noteText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  cardTitle: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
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
  incompleteHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    lineHeight: 18,
    color: colors.warning,
    fontStyle: "italic",
  },
  cardMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  zoneName: {
    fontFamily: fonts.bold,
    fontSize: typeScale.bodySmall,
    color: colors.brunswick,
    marginBottom: 2,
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
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.chalk,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: colors.brunswick,
    borderRadius: 3,
  },
  stepRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  stepChip: {
    backgroundColor: colors.chalk,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  stepChipText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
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
