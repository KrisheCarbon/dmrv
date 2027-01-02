import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Alert,
} from "react-native";
import { ScreenShell } from "../components/ScreenHeader";
import DraftEntryCard from "../components/DraftEntryCard";
import PrimaryButton from "../components/PrimaryButton";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
import SyncStatusBadge, { syncBadgeState } from "../components/SyncStatusBadge";
import { getStoredAuthUser } from "../services/auth";
import { getUserProfile } from "../services/userProfile";
import {
  ALLOW_EDIT_CLUSTER_KILN_RUNS,
  ALLOW_EDIT_SYNCED_KILN_RUNS,
  deletePyrolysisDraftSession,
  getSessionKontikkis,
  isKontikkiReadyToSubmit,
  listPyrolysisSessions,
  openClusterKilnRunForEdit,
  refreshPyrolysisReviewStatuses,
  restoreClusterKilnRunsForEdit,
  restoreOwnSubmittedKilnRuns,
} from "../services/pyrolysisService";
import {
  isPyrolysisSessionSyncing,
  processSyncQueue,
  retryFailedPyrolysisSyncs,
  subscribeSyncEvents,
} from "../services/syncService";
import type { PyrolysisSession } from "../database/types";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import ClusterRecordList from "../components/ClusterRecordList";
import {
  listClusterPyrolysisCards,
  type ClusterRecordCard,
} from "../services/clusterRecords";
import { summarizeReviewStatuses } from "../utils/reviewStatus";

function SessionCard({
  session,
  syncing,
  batchIds,
  kilnCodes,
  kilnRunCodes,
  reviewStatus,
  reviewerNotes,
  incomplete,
  onPress,
  onRetry,
  retrying,
  canEdit,
}: {
  session: PyrolysisSession;
  syncing: boolean;
  batchIds: string[];
  kilnCodes: string[];
  kilnRunCodes: string[];
  reviewStatus: string | null;
  reviewerNotes: string | null;
  incomplete: boolean;
  onPress: () => void;
  onRetry: () => void;
  retrying: boolean;
  canEdit: boolean;
}) {
  const badgeState = syncBadgeState({
    submitted: ["pending", "syncing", "synced", "error"].includes(session.uploadStatus),
    uploadStatus: session.uploadStatus,
    syncing,
  });
  const failed = badgeState === "failed";

  return (
    <View style={styles.card}>
      <TouchableOpacity onPress={onPress} activeOpacity={0.85}>
        <View style={styles.cardTop}>
          <Text style={styles.cardTitle}>
            {kilnCodes.length > 0
              ? kilnCodes.join(", ")
              : batchIds.length > 0
                ? `Batch ID: ${batchIds.join(", ")}`
                : "Kiln run"}
          </Text>
          {session.uploadStatus === "synced" || reviewStatus ? (
            <ReviewStatusBadge status={reviewStatus || "pending"} />
          ) : null}
        </View>
        {kilnRunCodes.length > 0 ? (
          <Text style={styles.kilnRunCode}>Kiln run ID: {kilnRunCodes.join(", ")}</Text>
        ) : null}
        <Text style={styles.cardMeta}>
          {new Date(session.createdAt).toLocaleDateString()}{" "}
          {new Date(session.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </Text>
        {incomplete ? (
          <Text style={styles.incompleteNote}>
            Submitted with required entries still missing.
          </Text>
        ) : null}
        {canEdit ? (
          <Text style={styles.editNote}>
            Today you can edit these kiln runs and add the sample QR.
          </Text>
        ) : null}
        {reviewerNotes ? (
          <Text style={styles.reviewNotes} numberOfLines={2}>
            {reviewerNotes}
          </Text>
        ) : null}
        <View style={styles.syncRow}>
          <SyncStatusBadge state={badgeState} />
        </View>
        {failed && session.syncError ? (
          <Text style={styles.syncError} numberOfLines={3}>
            {session.syncError}
          </Text>
        ) : null}
      </TouchableOpacity>
      <PrimaryButton
        title={canEdit ? "Edit" : "Open session"}
        variant={canEdit ? "primary" : "outline"}
        onPress={onPress}
      />
      {failed ? (
        <PrimaryButton
          title="Retry"
          variant="outline"
          onPress={onRetry}
          loading={retrying}
        />
      ) : null}
    </View>
  );
}

export default function PyrolysisDashboardScreen({ navigation }) {
  const [sessions, setSessions] = useState<PyrolysisSession[]>([]);
  const [sessionSamples, setSessionSamples] = useState<
    Record<
      string,
      {
        batchIds: string[];
        kilnCodes: string[];
        kilnRunCodes?: string[];
        reviewStatus: string | null;
        reviewerNotes: string | null;
        subtitle: string;
        incomplete: boolean;
      }
    >
  >({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingSessionIds, setSyncingSessionIds] = useState<Set<string>>(new Set());
  const [retrying, setRetrying] = useState(false);
  const [clusterRows, setClusterRows] = useState<ClusterRecordCard[]>([]);
  const [canEnter, setCanEnter] = useState(true);
  const [editingClusterId, setEditingClusterId] = useState<string | null>(null);

  // Reads everything from local SQLite only — no network calls — so the
  // dashboard renders immediately from whatever is already on the device.
  const loadLocal = useCallback(async () => {
    try {
      const user = await getStoredAuthUser();
      if (!user) return;
      const profile = await getUserProfile().catch(() => null);
      const role = profile?.role ?? "";
      setCanEnter(role !== "supervisor");
      if (role === "supervisor" || role === "climapreneur") {
        void listClusterPyrolysisCards(user.id).then(setClusterRows).catch(() => undefined);
      }
      await restoreOwnSubmittedKilnRuns(user.id).catch(() => undefined);
      if (role !== "supervisor") {
        await restoreClusterKilnRunsForEdit(user.id).catch(() => undefined);
      }
      const rows = await listPyrolysisSessions(user.id);
      const kept = [];
      const entries = [];

      for (const session of rows) {
        let kontikkis: Awaited<ReturnType<typeof getSessionKontikkis>> = [];
        try {
          kontikkis = await getSessionKontikkis(session.id);
        } catch {
          kept.push(session);
          entries.push([
            session.id,
            {
              batchIds: [],
              kilnCodes: [],
              reviewStatus: null,
              reviewerNotes: null,
              subtitle: "Kiln run",
              incomplete: session.status !== "active",
            },
          ] as const);
          continue;
        }
        if (session.status === "active" && kontikkis.length === 0) {
          await deletePyrolysisDraftSession(session.id).catch(() => {});
          continue;
        }
        if (session.status !== "active" && kontikkis.length === 0) {
          continue;
        }
        kept.push(session);
        const batchIds = kontikkis
          .map((row) => row.batchNumber?.trim() || row.payload?.batch_number?.trim())
          .filter((value): value is string => Boolean(value));
        const draftLabels = kontikkis
          .map((row) => row.batchNumber?.trim() || row.payload?.batch_number?.trim() || row.kontikkiCode)
          .filter((value): value is string => Boolean(value));
        const notes =
          kontikkis.map((row) => row.reviewerNotes).find((value) => Boolean(value)) ??
          null;
        const incomplete =
          session.status !== "active" &&
          kontikkis.some(
            (row) => row.submissionStatus === "submitted" && !isKontikkiReadyToSubmit(row),
          );
        entries.push([
          session.id,
          {
            batchIds,
            kilnCodes: kontikkis
              .map((row) => row.kontikkiCode)
              .filter((value): value is string => Boolean(value)),
            kilnRunCodes: kontikkis
              .map((row) => row.kilnRunCode?.trim())
              .filter((value): value is string => Boolean(value)),
            reviewStatus:
              session.uploadStatus === "synced"
                ? summarizeReviewStatuses(kontikkis.map((row) => row.reviewStatus))
                : null,
            reviewerNotes: notes,
            subtitle: draftLabels.join(", ") || "Kontikkis selected",
            incomplete,
          },
        ] as const);
      }

      setSessions(kept);
      setSessionSamples(Object.fromEntries(entries));
    } catch {
      // Keep the last successful list so a single read error does not
      // blank kiln runs that are already saved on this phone.
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Review status/notes are cosmetic (admin feedback) — refresh them from
  // the backend in the background, after the local list is already
  // rendered, instead of gating the dashboard behind a network call.
  const refreshReviewStatusInBackground = useCallback(async () => {
    try {
      await refreshPyrolysisReviewStatuses();
      await loadLocal();
    } catch {
      // Offline or backend unreachable — keep last known review status.
    }
  }, [loadLocal]);

  const syncPendingBatches = useCallback(async () => {
    await retryFailedPyrolysisSyncs();
    await processSyncQueue();
  }, []);

  const retryFailedSyncs = useCallback(async () => {
    setRetrying(true);
    try {
      await retryFailedPyrolysisSyncs();
      await processSyncQueue();
      await loadLocal();
    } finally {
      setRetrying(false);
    }
  }, [loadLocal]);

  React.useEffect(() => {
    const unsubscribe = navigation.addListener("focus", () => {
      setLoading(true);
      loadLocal()
        .then(() => syncPendingBatches())
        .then(() => refreshReviewStatusInBackground());
    });

    const unsubscribeSync = subscribeSyncEvents((event) => {
      if (event.type === "pyrolysisSyncStart" && event.sessionId) {
        setSyncingSessionIds((prev) => new Set(prev).add(String(event.sessionId)));
      }

      if (event.type === "pyrolysisSyncComplete" && event.sessionId) {
        setSyncingSessionIds((prev) => {
          const next = new Set(prev);
          next.delete(String(event.sessionId));
          return next;
        });
        loadLocal();
      }

      if (event.type === "syncEnd" || event.type === "syncStart") {
        loadLocal();
      }
    });

    return () => {
      unsubscribe();
      unsubscribeSync();
    };
  }, [navigation, loadLocal, syncPendingBatches, refreshReviewStatusInBackground]);

  return (
    <ScreenShell style={styles.shell}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Kiln runs</Text>
        {canEnter ? (
          <TouchableOpacity
            style={styles.addBtn}
            onPress={() => navigation.navigate("PyrolysisSelectKontikkis")}
            accessibilityLabel="Start new batch"
          >
            <Text style={styles.addBtnText}>+</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {loading && sessions.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      ) : (
        <FlatList
          data={sessions}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await loadLocal();
                await syncPendingBatches();
                await refreshReviewStatusInBackground();
              }}
            />
          }
          ListEmptyComponent={
            clusterRows.length > 0 ? null : (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>No batches yet</Text>
                <Text style={styles.emptyText}>
                  {canEnter ? "Tap + to start a kiln run." : "Kiln runs from your cluster show here."}
                </Text>
              </View>
            )
          }
          ListHeaderComponent={
            ALLOW_EDIT_SYNCED_KILN_RUNS &&
            sessions.some((session) => session.status !== "active") ? (
              <View style={styles.editBanner}>
                <Text style={styles.editBannerText}>
                  For the next 1-2 days you can edit submitted kiln runs,
                  including the ones in this cluster. Tap Edit, choose the kiln,
                  then change the entries and add the sample QR.
                </Text>
              </View>
            ) : null
          }
          ListFooterComponent={
            <ClusterRecordList
              title="In this cluster"
              rows={clusterRows}
              onEdit={
                ALLOW_EDIT_CLUSTER_KILN_RUNS && canEnter
                  ? (serverSessionId) => {
                      void (async () => {
                        setEditingClusterId(serverSessionId);
                        try {
                          const localId = await openClusterKilnRunForEdit(serverSessionId);
                          navigation.navigate("PyrolysisSession", { sessionId: localId });
                        } catch (err) {
                          Alert.alert(
                            "Cannot edit",
                            err instanceof Error
                              ? err.message
                              : "Could not open this cluster kiln run.",
                          );
                        } finally {
                          setEditingClusterId(null);
                        }
                      })();
                    }
                  : undefined
              }
              editingId={editingClusterId}
            />
          }
          renderItem={({ item }) => {
            const sample = sessionSamples[item.id];
            if (item.status === "active") {
              return (
                <DraftEntryCard
                  subtitle={sample?.subtitle || "Kontikkis selected"}
                  pillLabel="Not submitted"
                  onContinue={() =>
                    navigation.navigate("PyrolysisSession", { sessionId: item.id })
                  }
                />
              );
            }
            return (
              <SessionCard
                session={item}
                syncing={syncingSessionIds.has(item.id) || isPyrolysisSessionSyncing(item.id)}
                batchIds={sessionSamples[item.id]?.batchIds ?? []}
                kilnCodes={sessionSamples[item.id]?.kilnCodes ?? []}
                kilnRunCodes={sessionSamples[item.id]?.kilnRunCodes ?? []}
                reviewStatus={sessionSamples[item.id]?.reviewStatus ?? null}
                reviewerNotes={sessionSamples[item.id]?.reviewerNotes ?? null}
                incomplete={sessionSamples[item.id]?.incomplete === true}
                onPress={() =>
                  navigation.navigate("PyrolysisSession", { sessionId: item.id })
                }
                onRetry={() => void retryFailedSyncs()}
                retrying={retrying}
                canEdit={ALLOW_EDIT_SYNCED_KILN_RUNS}
              />
            );
          }}
        />
      )}
      {canEnter ? (
        <View style={styles.footer}>
          <PrimaryButton
            title="Start new kiln run"
            onPress={() => navigation.navigate("PyrolysisSelectKontikkis")}
          />
        </View>
      ) : null}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  shell: { backgroundColor: colors.chalk },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.chalk,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  headerTitle: {
    fontSize: typeScale.title,
    fontFamily: fonts.bold,
    color: colors.brunswick,
    letterSpacing: -0.4,
    paddingLeft: spacing.sm,
  },
  addBtn: {
    width: spacing.xxl,
    height: spacing.xxl,
    borderRadius: radius.pill,
    backgroundColor: colors.brunswick,
    alignItems: "center",
    justifyContent: "center",
  },
  addBtnText: {
    fontSize: typeScale.display,
    lineHeight: typeScale.display,
    color: colors.white,
    fontFamily: fonts.medium,
    marginTop: -1,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cardTitle: {
    flex: 1,
    marginRight: spacing.sm,
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  kilnRunCode: {
    marginVertical: spacing.xs,
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  cardMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  syncRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  syncError: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  reviewNotes: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  incompleteNote: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.warning,
    lineHeight: 18,
  },
  editNote: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.brunswick,
    lineHeight: 18,
  },
  editBanner: {
    backgroundColor: colors.chalk,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  editBannerText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.text,
    lineHeight: 22,
  },
  empty: {
    alignItems: "center",
    paddingTop: spacing.xxl,
    paddingHorizontal: spacing.lg,
  },
  emptyTitle: {
    fontSize: typeScale.heading,
    fontFamily: fonts.medium,
    color: colors.brunswick,
    marginBottom: spacing.sm,
  },
  emptyText: {
    fontSize: typeScale.bodySmall,
    fontFamily: fonts.regular,
    color: colors.textSecondary,
    textAlign: "center",
    lineHeight: 20,
  },
});
