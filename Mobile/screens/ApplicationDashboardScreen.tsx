import React, { useCallback, useState } from "react";
import {
  Alert,
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
} from "react-native";
import { applicationAreaAcres, applicationMediaTypeLabel, formatApplicationAcres } from "@krishecarbon/shared";
import { ScreenShell } from "../components/ScreenHeader";
import DraftEntryCard from "../components/DraftEntryCard";
import ReviewStatusBadge from "../components/ReviewStatusBadge";
import { getStoredAuthUser } from "../services/auth";
import { getUserProfile } from "../services/userProfile";
import {
  applicationDraftHasContent,
  applicationDraftSubtitle,
  deleteApplicationDraft,
  listApplicationEntries,
  refreshApplicationReviewStatuses,
  toApplicationEntryView,
  type ApplicationEntryView,
} from "../services/applicationService";
import {
  isApplicationEntrySyncing,
  processSyncQueue,
  retryFailedApplicationSyncs,
  subscribeSyncEvents,
} from "../services/syncService";
import { areaByFieldId, syncPhoneDirectoryIfStale } from "../services/phoneDirectory";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import ClusterRecordList from "../components/ClusterRecordList";
import {
  listClusterApplicationCards,
  type ClusterRecordCard,
} from "../services/clusterRecords";

function farmAcresFor(entry: ApplicationEntryView, areas: Map<string, number>) {
  if (!entry.farmFieldId) return null;
  return areas.get(entry.farmFieldId) ?? null;
}

function EntryCard({
  entry,
  farmAcres,
  syncing,
  onPress,
}: {
  entry: ApplicationEntryView;
  farmAcres: number | null;
  syncing: boolean;
  onPress: () => void;
}) {
  const deliveredKg = entry.bagLinks.reduce((sum, link) => sum + (link.weightKg ?? 0), 0);
  const batchLabel =
    entry.bagLinks.length > 0
      ? `${entry.bagLinks.length} bag(s) · ${deliveredKg.toFixed(1)} kg`
      : entry.pyrolysisLinks.length === 0
        ? "No batch IDs stored"
        : `${entry.pyrolysisLinks.length} batch ID${entry.pyrolysisLinks.length === 1 ? "" : "s"} stored`;

  const reviewLabel =
    entry.status === "draft"
      ? "Draft"
      : entry.uploadStatus === "synced"
        ? entry.reviewStatus || "pending_review"
        : entry.status === "submitted"
          ? "Submitted"
          : entry.status;

  const syncLabel =
    entry.status === "draft"
      ? "Draft on device"
      : syncing || entry.uploadStatus === "syncing"
        ? "Syncing…"
        : entry.uploadStatus === "error"
          ? "Sync failed — pull to retry"
          : entry.uploadStatus === "synced"
            ? "Uploaded to dashboard"
            : "Waiting to sync";

  return (
    <TouchableOpacity style={styles.card} onPress={onPress} activeOpacity={0.85}>
      <View style={styles.cardTop}>
        <Text style={styles.cardTitle}>
          Application · {new Date(entry.appliedAt).toLocaleString()}
        </Text>
        {entry.uploadStatus === "synced" ? (
          <ReviewStatusBadge status={reviewLabel} />
        ) : (
          <Text style={styles.cardBadge}>{reviewLabel}</Text>
        )}
      </View>
      <Text style={styles.cardMeta}>{entry.farmName || "Farm not set"}</Text>
      {entry.applicationBoundary.length >= 3 || farmAcres ? (
        <Text style={styles.cardAcres}>
          {farmAcres ? `Farm ${formatApplicationAcres(farmAcres)}` : "Farm area not on this phone"}
          {entry.applicationBoundary.length >= 3
            ? ` · Applied ${formatApplicationAcres(applicationAreaAcres(entry.applicationBoundary))}`
            : ""}
          {entry.fieldCode ? ` · ${entry.fieldCode}` : ""}
        </Text>
      ) : null}
      <Text style={styles.cardMeta}>
        {batchLabel}
        {entry.mediaType ? ` · ${applicationMediaTypeLabel(entry.mediaType)}` : ""}
      </Text>
      {entry.reviewerNotes ? (
        <Text style={styles.reviewNotes} numberOfLines={2}>
          {entry.reviewerNotes}
        </Text>
      ) : null}
      <View style={styles.syncRow}>
        {syncing || entry.uploadStatus === "syncing" ? (
          <ActivityIndicator size="small" color={colors.brunswick} />
        ) : null}
        <Text
          style={[
            styles.cardSync,
            (syncing || entry.uploadStatus === "syncing") && styles.cardSyncActive,
            entry.uploadStatus === "error" && styles.cardSyncError,
            entry.uploadStatus === "synced" && styles.cardSyncDone,
          ]}
        >
          {syncLabel}
        </Text>
      </View>
      {entry.uploadStatus === "error" && entry.syncError ? (
        <Text style={styles.syncError} numberOfLines={3}>
          {entry.syncError}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

export default function ApplicationDashboardScreen({ navigation }) {
  const [entries, setEntries] = useState<ApplicationEntryView[]>([]);
  const [fieldAreas, setFieldAreas] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingEntryIds, setSyncingEntryIds] = useState<Set<string>>(new Set());
  const [clusterRows, setClusterRows] = useState<ClusterRecordCard[]>([]);
  const [canEnter, setCanEnter] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const user = await getStoredAuthUser();
      if (!user) return;
      const profile = await getUserProfile().catch(() => null);
      const role = profile?.role ?? "";
      setCanEnter(role !== "supervisor");
      if (role === "supervisor" || role === "climapreneur") {
        void listClusterApplicationCards(user.id).then(setClusterRows).catch(() => undefined);
      }
      try {
        await refreshApplicationReviewStatuses();
      } catch {
        // Keep last known review status when offline.
      }
      const rows = await listApplicationEntries(user.id);
      const views = await Promise.all(rows.map((row) => toApplicationEntryView(row)));
      const kept: ApplicationEntryView[] = [];
      for (const entry of views) {
        if (
          entry.status === "draft" &&
          !applicationDraftHasContent(entry) &&
          !entry.serverId &&
          entry.uploadStatus === "local"
        ) {
          await deleteApplicationDraft(entry.id).catch(() => {});
          continue;
        }
        kept.push(entry);
      }
      setEntries(kept);
      try {
        await syncPhoneDirectoryIfStale();
        setFieldAreas(await areaByFieldId());
      } catch {
        setFieldAreas(await areaByFieldId().catch(() => new Map()));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const syncPendingEntries = useCallback(async () => {
    await retryFailedApplicationSyncs();
    await processSyncQueue();
  }, []);

  React.useEffect(() => {
    const unsubscribe = navigation.addListener("focus", () => {
      setLoading(true);
      loadData().then(() => syncPendingEntries());
    });

    const unsubscribeSync = subscribeSyncEvents((event) => {
      if (event.type === "applicationSyncStart" && event.entryId) {
        setSyncingEntryIds((prev) => new Set(prev).add(String(event.entryId)));
      }

      if (event.type === "applicationSyncComplete" && event.entryId) {
        setSyncingEntryIds((prev) => {
          const next = new Set(prev);
          next.delete(String(event.entryId));
          return next;
        });
        loadData();
      }

      if (event.type === "syncEnd" || event.type === "syncStart") {
        loadData();
      }
    });

    return () => {
      unsubscribe();
      unsubscribeSync();
    };
  }, [navigation, loadData, syncPendingEntries]);

  async function startNewEntry() {
    const profile = await getUserProfile();
    if (!profile || profile.role === "supervisor") return;

    const { createApplicationEntryLocal } = await import("../services/applicationService");
    const entryId = await createApplicationEntryLocal(profile.id);
    navigation.navigate("ApplicationEntry", { entryId });
  }

  return (
    <ScreenShell>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Application</Text>
        {canEnter ? (
          <TouchableOpacity
            style={styles.addBtn}
            onPress={startNewEntry}
            accessibilityLabel="Start new application entry"
          >
            <Text style={styles.addBtnText}>+</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {loading && entries.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      ) : (
        <FlatList
          data={entries}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await loadData();
                await syncPendingEntries();
                await loadData();
              }}
            />
          }
          ListEmptyComponent={
            clusterRows.length > 0 ? null : (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>No application entries yet</Text>
                <Text style={styles.emptyText}>
                  {canEnter
                    ? "Tap + to record biochar application on a farm."
                    : "Application entries from your cluster show here. Supervisors can view them, and do not start new ones."}
                </Text>
              </View>
            )
          }
          ListFooterComponent={<ClusterRecordList title="In this cluster" rows={clusterRows} />}
          renderItem={({ item }) =>
            item.status === "draft" ? (
              <DraftEntryCard
                subtitle={applicationDraftSubtitle(item)}
                onContinue={() => navigation.navigate("ApplicationEntry", { entryId: item.id })}
                onDelete={() => {
                  void deleteApplicationDraft(item.id)
                    .then(() => loadData())
                    .catch((err) => {
                      Alert.alert(
                        "Could not delete draft",
                        err instanceof Error ? err.message : "Please try again.",
                      );
                    });
                }}
              />
            ) : (
            <EntryCard
              entry={item}
              farmAcres={farmAcresFor(item, fieldAreas)}
              syncing={syncingEntryIds.has(item.id) || isApplicationEntrySyncing(item.id)}
              onPress={() => navigation.navigate("ApplicationEntry", { entryId: item.id })}
            />
          )}
        />
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  headerTitle: {
    fontSize: 22,
    fontFamily: fonts.bold,
    color: colors.brunswick,
  },
  addBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.brunswick,
    alignItems: "center",
    justifyContent: "center",
  },
  addBtnText: {
    color: colors.white,
    fontSize: 24,
    lineHeight: 28,
    fontFamily: fonts.medium,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    gap: spacing.md,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  cardTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  cardTitle: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  cardBadge: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    textTransform: "capitalize",
  },
  cardMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  cardAcres: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.text,
  },
  syncRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  cardSync: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  cardSyncActive: {
    color: colors.brunswick,
  },
  cardSyncError: {
    color: colors.error,
  },
  cardSyncDone: {
    color: colors.success,
  },
  syncError: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.error,
  },
  reviewNotes: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  empty: {
    paddingTop: spacing.xl,
    alignItems: "center",
    gap: spacing.sm,
  },
  emptyTitle: {
    fontFamily: fonts.bold,
    fontSize: typeScale.heading,
    color: colors.brunswick,
  },
  emptyText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
    textAlign: "center",
    paddingHorizontal: spacing.lg,
  },
});
