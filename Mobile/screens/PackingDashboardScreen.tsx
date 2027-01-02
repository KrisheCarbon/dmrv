import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { ScreenShell } from "../components/ScreenHeader";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import { getStoredAuthUser } from "../services/auth";
import { getUserProfile } from "../services/userProfile";
import {
  deletePackedDraft,
  listPackedBags,
  packedBagHasContent,
  packedBagReady,
} from "../services/packingService";
import { directoryKilnUses } from "../services/phoneDirectory";
import { processSyncQueue, retryFailedPackedBagSyncs } from "../services/syncService";
import SyncStatusBadge, { syncBadgeState } from "../components/SyncStatusBadge";
import type { PackedBiocharBag } from "../database/types";

export default function PackingDashboardScreen({ navigation }) {
  const [bags, setBags] = useState<PackedBiocharBag[]>([]);
  const [loading, setLoading] = useState(true);
  const [canEnter, setCanEnter] = useState(true);
  const [mobileOnly, setMobileOnly] = useState(false);

  const load = useCallback(async () => {
    const user = await getStoredAuthUser();
    if (!user) return;
    const profile = await getUserProfile().catch(() => null);
    setCanEnter((profile?.role ?? "") !== "supervisor");
    const uses = await directoryKilnUses().catch(() => null);
    setMobileOnly(Boolean(uses?.mobile && !uses.hub));
    if (uses?.mobile && !uses.hub) {
      setBags([]);
      return;
    }
    const rows = await listPackedBags(user.id);
    const kept: PackedBiocharBag[] = [];
    for (const bag of rows) {
      if (
        bag.status === "draft" &&
        !bag.serverId &&
        bag.uploadStatus === "local" &&
        !packedBagHasContent(bag)
      ) {
        await deletePackedDraft(bag.id).catch(() => {});
        continue;
      }
      kept.push(bag);
    }
    setBags(kept);
  }, []);

  React.useEffect(() => {
    const unsubscribe = navigation.addListener("focus", () => {
      setLoading(true);
      load()
        .then(() => retryFailedPackedBagSyncs().then(() => processSyncQueue()))
        .finally(() => setLoading(false));
    });
    return unsubscribe;
  }, [navigation, load]);

  async function startBag() {
    const profile = await getUserProfile();
    if (!profile || profile.role === "supervisor") return;
    const { createPackedBagLocal } = await import("../services/packingService");
    const bagId = await createPackedBagLocal(profile.id);
    navigation.navigate("PackingBag", { bagId });
  }

  return (
    <ScreenShell>
      <View style={styles.header}>
        <Text style={styles.title}>Packing</Text>
        {canEnter && !mobileOnly ? (
          <TouchableOpacity style={styles.addBtn} onPress={() => void startBag()} accessibilityLabel="Pack a bag">
            <Text style={styles.addBtnText}>+</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {mobileOnly ? (
        <Text style={styles.empty}>
          Packing stays on this phone. A mobile kontikki does not pack bags, so there is nothing to scan here.
        </Text>
      ) : loading && bags.length === 0 ? (
        <ActivityIndicator color={colors.brunswick} style={styles.loader} />
      ) : (
        <FlatList
          data={bags}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl refreshing={loading} onRefresh={() => load().finally(() => setLoading(false))} />
          }
          ListEmptyComponent={
            <Text style={styles.empty}>No bags packed yet. Pack a bag after a kiln run is finished.</Text>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              style={styles.card}
              onPress={() => navigation.navigate("PackingBag", { bagId: item.id })}
            >
              <Text style={styles.cardTitle}>{item.qrCode || "QR not scanned"}</Text>
              <Text style={styles.cardMeta}>
                {[
                  item.batchNumber || item.kontikkiCode,
                  item.productionBatchLabel,
                  item.weightKg != null ? `${item.weightKg} kg` : "Weight missing",
                  packedBagReady(item) ? "Ready" : "Incomplete",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
              <SyncStatusBadge
                state={syncBadgeState({
                  submitted: item.status === "submitted",
                  uploadStatus: item.uploadStatus,
                })}
              />
            </TouchableOpacity>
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
    paddingBottom: spacing.md,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: typeScale.title,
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
  loader: { marginTop: spacing.xl },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.sm },
  empty: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.textSecondary,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
    minHeight: 48,
  },
  cardTitle: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    color: colors.text,
  },
  cardMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    lineHeight: 18,
    color: colors.textSecondary,
  },
});
