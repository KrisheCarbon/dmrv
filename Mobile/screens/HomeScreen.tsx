import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Pressable,
  StyleSheet,
  ScrollView,
  Alert,
  Image,
  Modal,
  ActivityIndicator
} from "react-native";
import { signOut } from "../services/cognitoSession";
import {
  clearUserProfileCache,
  getUserProfile,
  type UserProfile,
} from "../services/userProfile";
import { ScreenShell } from "../components/ScreenHeader";
import { getEntitySyncSummary, getSyncStatusSummary, processSyncQueue } from "../services/syncService";
import {
  readDirectorySyncedAt,
  syncPhoneDirectory,
} from "../services/phoneDirectory";
import { listPyrolysisSessions } from "../services/pyrolysisService";
import { resetOfflineAppData } from "../utils/appDataReset";
import { colors, fonts, spacing, radius, logos, typeScale } from "../constants/theme";
import { listUpdateInbox } from "../services/updatesService";
import { getDb } from "../database/db";

const BASE_MODULES = [
  {
    id: "dashboard",
    title: "Dashboard",
    desc: "Farmers, pyrolysis, mixing, and payment stats",
    active: true,
    screen: "DashboardHub",
    roles: ["admin", "manager", "supervisor"]
  },
  {
    id: "dashboard-cluster",
    title: "Dashboard",
    desc: "Your cluster totals, your entries, and payment stats",
    active: true,
    screen: "DashboardHub",
    roles: ["climapreneur"]
  },
  {
    id: "biomass",
    title: "Biomass Collection",
    desc: "Tractor loads from farms to the production site",
    active: true,
    screen: "BiomassCollectionDashboard",
    roles: ["admin", "manager", "supervisor", "climapreneur"],
    showSyncStatus: true
  },
  {
    id: "pyrolysis",
    title: "Kiln runs",
    desc: "Log a kiln run and the biochar pile",
    active: true,
    screen: "PyrolysisDashboard",
    roles: ["admin", "manager", "supervisor", "climapreneur"],
    showSyncStatus: true
  },
  {
    id: "packing",
    title: "Packing",
    desc: "Scan the bag QR, photograph the bag, and weigh it",
    active: true,
    screen: "PackingDashboard",
    roles: ["admin", "manager", "supervisor", "climapreneur"],
    showSyncStatus: true
  },
  {
    id: "mixing",
    title: "Mixing",
    desc: "Record material and mixing photos",
    active: true,
    screen: "MixingDashboard",
    roles: ["admin", "manager", "supervisor", "climapreneur"],
    showSyncStatus: true
  },
  {
    id: "application",
    title: "Delivery",
    desc: "Scan packed bags for a farmer and take the delivery photo",
    active: true,
    screen: "ApplicationDashboard",
    roles: ["admin", "manager", "supervisor", "climapreneur"],
    showSyncStatus: true
  },
  {
    id: "kiln",
    title: "Kiln Sensor",
    desc: "Connect to ESP32 sensors linked to your kontikkis",
    active: true,
    screen: "KilnSelectKontikki",
    roles: ["admin", "manager", "supervisor", "climapreneur"]
  },
  {
    id: "farms",
    title: "Farmers Network",
    desc: "Onboard and manage farmers",
    active: true,
    screen: "FarmersNetwork",
    showSyncStatus: true
  },
  {
    id: "trainings",
    title: "Trainings",
    desc: "Sessions, attendance, and photos",
    active: true,
    screen: "Trainings",
    roles: ["admin", "manager"]
  },
  {
    id: "inspections",
    title: "Inspections",
    desc: "Cluster visits, reports, and photos",
    active: true,
    screen: "Inspections",
    roles: ["admin", "manager"]
  },
  {
    id: "sample",
    title: "Sample",
    desc: "Production batches, site samples, and the final lab sample",
    active: true,
    screen: "SiteCompositeSample",
    roles: ["admin", "manager", "supervisor"]
  }
];

const TONE = {
  success: {
    dot: colors.success,
    bg: colors.successBg,
    text: colors.success
  },
  warning: {
    dot: colors.warning,
    bg: colors.warningBg,
    text: colors.warning
  },
  error: {
    dot: colors.error,
    bg: colors.errorBg,
    text: colors.error
  },
  neutral: {
    dot: colors.smoke,
    bg: colors.chalk,
    text: colors.textSecondary
  }
};

function firstName(fullName: string) {
  return fullName.trim().split(/\s+/)[0] || "";
}

function formatLastSynced(syncedAt: number | null) {
  if (!syncedAt) return "Not synced yet";
  return `Last synced ${new Date(syncedAt).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit"
  })}`;
}

function StatusPill({ tone, label }) {
  const palette = TONE[tone] || TONE.neutral;
  return (
    <View style={[styles.statusPill, { backgroundColor: palette.bg }]}>
      <View style={[styles.statusDot, { backgroundColor: palette.dot }]} />
        <Text
          style={[styles.statusText, { color: palette.text }]}
          numberOfLines={1}
        >
          {label}
        </Text>
    </View>
  );
}

function getEntityStatusLabel(sync) {
  if (!sync) return null;
  if (sync.errors > 0) {
    return { tone: "error", label: `${sync.errors} sync issue(s)` };
  }
  if (!sync.online && sync.pending > 0) {
    return { tone: "warning", label: "Offline · sync pending" };
  }
  if (sync.pending > 0) {
    return { tone: "warning", label: "Sync pending" };
  }
  if (!sync.online) {
    return { tone: "neutral", label: "Offline" };
  }
  return { tone: "success", label: "All synced" };
}

function getModuleStatus(module, syncByModule) {
  if (module.demoStatus) {
    return module.demoStatus;
  }
  if (module.showSyncStatus) {
    return getEntityStatusLabel(syncByModule[module.id]);
  }
  return null;
}

function buildActionCards(sync, dismissedCardIds) {
  const cards = [];

  if (sync.errors > 0 && !dismissedCardIds.includes("sync_error")) {
    cards.push({
      id: "sync_error",
      tone: "error",
      title: `${sync.errors} sync issue(s)`,
      message: "Some farm entries could not upload. Review them in Farms.",
      actionLabel: "View farmers",
      screen: "FarmersNetwork"
    });
  } else if (
    !sync.online &&
    sync.pending > 0 &&
    !dismissedCardIds.includes("offline_pending")
  ) {
    cards.push({
      id: "offline_pending",
      tone: "warning",
      title: `${sync.pending} item(s) saved offline`,
      message: "Your data is safe on this device and will sync when you're online.",
      actionLabel: "View farmers",
      screen: "FarmersNetwork"
    });
  } else if (sync.pending > 0 && !dismissedCardIds.includes("sync_pending")) {
    cards.push({
      id: "sync_pending",
      tone: "warning",
      title: `Syncing ${sync.pending} item(s)…`,
      message: "Your latest entries are being uploaded.",
      actionLabel: "View farmers",
      screen: "FarmersNetwork"
    });
  }

  return cards;
}

function getVisibleModules(role?: string | null, kilnUses?: { hub: boolean; mobile: boolean } | null) {
  return BASE_MODULES.filter((module) => {
    if (module.roles && !(role && module.roles.includes(role))) return false;
    if (!module.kilnUse) return true;
    if (!kilnUses || (!kilnUses.hub && !kilnUses.mobile)) return module.kilnUse === "hub";
    return module.kilnUse === "hub" ? kilnUses.hub : kilnUses.mobile;
  });
}

export default function HomeScreen({ navigation }) {
  const [userName, setUserName] = useState("");
  const [userRole, setUserRole] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [sync, setSync] = useState({
    pending: 0,
    errors: 0,
    online: true
  });
  const [syncByModule, setSyncByModule] = useState({});
  const [dismissedCardIds, setDismissedCardIds] = useState([]);
  const [showHeroCard, setShowHeroCard] = useState(true);
  const [menuVisible, setMenuVisible] = useState(false);
  const [directorySyncing, setDirectorySyncing] = useState(false);
  const [directorySyncedAt, setDirectorySyncedAt] = useState<number | null>(null);
  const [inProgressPyrolysis, setInProgressPyrolysis] = useState([]);
  const [unreadUpdates, setUnreadUpdates] = useState(0);
  const [kilnUses, setKilnUses] = useState<{ hub: boolean; mobile: boolean } | null>(null);

  useEffect(() => {
    loadSummary();
    const unsubscribe = navigation.addListener("focus", loadSummary);
    return unsubscribe;
  }, [navigation]);

  async function loadSummary() {
    let profile: UserProfile | null = null;

    try {
      profile = await getUserProfile();
      setUserRole(profile);
      if (profile) {
        setUserName(firstName(profile.full_name));
      }
    } finally {
      setLoading(false);
    }

    try {
      const [summary, pyrolysisSync, mixingSync, applicationSync, biomassSync, packingSync] = await Promise.all([
        getSyncStatusSummary(profile?.id, profile?.role),
        getEntitySyncSummary("pyrolysis_sessions", profile?.id),
        getEntitySyncSummary("mixing_entries", profile?.id),
        getEntitySyncSummary("application_entries", profile?.id),
        getEntitySyncSummary("biomass_collections", profile?.id),
        getEntitySyncSummary("packed_biochar_bags", profile?.id)
      ]);
      setSync(summary);
      setSyncByModule({
        farms: summary,
        pyrolysis: pyrolysisSync,
        mixing: mixingSync,
        application: applicationSync,
        biomass: biomassSync,
        packing: packingSync
      });

      if (profile?.id) {
        try {
          const sessions = await listPyrolysisSessions(profile.id);
          setInProgressPyrolysis(sessions.filter((session) => session.status === "active"));
        } catch {
          setInProgressPyrolysis([]);
        }
      } else {
        setInProgressPyrolysis([]);
      }
    } catch {
      // Sync status can fill in on the next focus refresh.
    }

    try {
      const db = await getDb();
      const kilnRows = await db.getAllAsync<{ use_model: string | null }>(
        "SELECT use_model FROM directory_kontikkis",
      );
      setKilnUses({
        hub: kilnRows.some((row) => row.use_model === "hub"),
        mobile: kilnRows.some((row) => row.use_model === "mobile"),
      });
    } catch {
      setKilnUses(null);
    }

    try {
      const inbox = await listUpdateInbox();
      setUnreadUpdates(inbox.unread_count);
    } catch {
      // Updates need a connection. The home screen still works offline.
    }
  }

  const modules = useMemo(
    () => getVisibleModules(userRole?.role, kilnUses),
    [userRole?.role, kilnUses]
  );

  const actionCards = useMemo(
    () => buildActionCards(sync, dismissedCardIds),
    [sync, dismissedCardIds]
  );

  const inProgressCount = inProgressPyrolysis.length;
  const heroCard = useMemo(() => {
    if (inProgressCount === 0) return null;
    return {
      title: `${inProgressCount} batch${inProgressCount === 1 ? "" : "es"} in progress`,
      message: "Pick up where you left off in Pyrolysis.",
      actionLabel: "Continue work"
    };
  }, [inProgressCount]);

  function continuePyrolysisWork() {
    if (inProgressPyrolysis.length === 1) {
      navigation.navigate("PyrolysisSession", {
        sessionId: inProgressPyrolysis[0].id
      });
    } else {
      navigation.navigate("PyrolysisDashboard");
    }
  }

  function openModule(module) {
    if (!module.active) {
      Alert.alert(
        "Coming soon",
        `${module.title} will be available in a future update.`
      );
      return;
    }
    navigation.navigate(module.screen);
  }

  function dismissCard(cardId) {
    setDismissedCardIds((prev) =>
      prev.includes(cardId) ? prev : [...prev, cardId]
    );
  }

  async function openMenu() {
    setMenuVisible(true);
    setDirectorySyncedAt(await readDirectorySyncedAt().catch(() => null));
  }

  async function handleSyncData() {
    if (directorySyncing) return;
    setDirectorySyncing(true);
    try {
      await processSyncQueue();
      await syncPhoneDirectory();
      const syncedAt = await readDirectorySyncedAt();
      setDirectorySyncedAt(syncedAt);
      setMenuVisible(false);
      Alert.alert(
        "Sync data",
        "Farmer, farm, and kontikki basics saved on this phone are up to date.",
      );
    } catch (error) {
      Alert.alert(
        "Could not sync",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setDirectorySyncing(false);
    }
  }

  const canClearOfflineData =
    userRole?.role === "admin" || userRole?.role === "manager";

  async function handleClearOfflineData() {
    if (!canClearOfflineData) return;
    setMenuVisible(false);
    Alert.alert(
      "Clear offline data",
      "This deletes all farmers, pyrolysis, mixing, and application records saved on this phone. Your login stays signed in. Unsynced data cannot be recovered.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear data",
          style: "destructive",
          onPress: async () => {
            try {
              await resetOfflineAppData();
              setDismissedCardIds([]);
              await loadSummary();
              Alert.alert("Offline data deleted");
            } catch (error) {
              Alert.alert(
                "Could not clear data",
                error instanceof Error ? error.message : "Please try again."
              );
            }
          }
        }
      ]
    );
  }

  async function handleLogout() {
    setMenuVisible(false);
    Alert.alert("Log out", "Are you sure you want to log out?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Log out",
        style: "destructive",
        onPress: async () => {
          await clearUserProfileCache();
          await signOut();
        }
      }
    ]);
  }

  if (loading) {
    return (
      <ScreenShell>
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={colors.brunswick} />
          <Text style={styles.loadingText}>Loading your workspace…</Text>
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell>
      <ScrollView
        style={styles.container}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <View style={styles.topBar}>
          <View style={styles.brandLockup}>
            <Image
              source={logos.symbolWhiteBg}
              style={styles.logoMark}
              resizeMode="contain"
            />
            <Text style={styles.brandName} numberOfLines={1}>
              KriSHE Carbon
            </Text>
          </View>
          <TouchableOpacity
            style={styles.profileBtn}
            onPress={() => {
              void openMenu();
            }}
            activeOpacity={0.85}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel={
              unreadUpdates > 0
                ? `${userRole?.role_label || "Menu"}, ${unreadUpdates} unread notifications`
                : userRole?.role_label || "Menu"
            }
          >
            <Text style={styles.profileRole} numberOfLines={1}>
              {userRole?.role_label || "···"}
            </Text>
            {unreadUpdates > 0 ? <View style={styles.notifyUnreadDot} /> : null}
          </TouchableOpacity>
        </View>

        <Text style={styles.greeting} numberOfLines={1}>
          Hello{userName ? `, ${userName}` : ""}
        </Text>

        {showHeroCard && heroCard ? (
          <View style={styles.heroCard}>
            <TouchableOpacity
              style={styles.heroDismissBtn}
              onPress={() => setShowHeroCard(false)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityLabel="Dismiss"
            >
              <Text style={styles.heroDismissText}>×</Text>
            </TouchableOpacity>

            <Text style={styles.heroEyebrow}>In progress</Text>
            <Text style={styles.heroTitle}>{heroCard.title}</Text>
            <Text style={styles.heroMessage}>{heroCard.message}</Text>

            <TouchableOpacity
              style={styles.heroBtn}
              onPress={continuePyrolysisWork}
              activeOpacity={0.85}
            >
              <Text style={styles.heroBtnText}>{heroCard.actionLabel}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {actionCards.map((card) => (
          <View key={card.id} style={styles.syncNoticeCard}>
            <TouchableOpacity
              style={styles.syncDismissBtn}
              onPress={() => dismissCard(card.id)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Text style={styles.syncDismissText}>×</Text>
            </TouchableOpacity>

            <Text style={styles.syncNoticeTitle}>{card.title}</Text>
            <Text style={styles.syncNoticeMessage}>{card.message}</Text>

            {card.actionLabel ? (
              <TouchableOpacity
                style={styles.heroBtn}
                onPress={() => navigation.navigate(card.screen)}
                activeOpacity={0.85}
              >
                <Text style={styles.heroBtnText}>{card.actionLabel}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ))}

        <View style={styles.moduleList}>
          {modules.map((module) => {
            const syncStatus = getModuleStatus(module, syncByModule);

            return (
              <Pressable
                key={module.id}
                style={({ pressed }) => [
                  styles.moduleCard,
                  pressed && module.active && styles.moduleCardPressed,
                  !module.active && styles.moduleDisabled
                ]}
                onPress={() => openModule(module)}
              >
                <View style={styles.moduleBody}>
                  <View style={styles.moduleTitleRow}>
                    <Text
                      style={[
                        styles.moduleTitle,
                        !module.active && styles.moduleTitleDisabled
                      ]}
                    >
                      {module.title}
                    </Text>
                    {!module.active ? (
                      <View style={styles.soonBadge}>
                        <Text style={styles.soonText}>Soon</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.moduleDesc}>{module.desc}</Text>
                </View>
                {syncStatus ? (
                  <StatusPill tone={syncStatus.tone} label={syncStatus.label} />
                ) : null}
                {module.active ? (
                  <Text style={styles.chevron}>›</Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      <Modal
        visible={menuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuVisible(false)}
      >
        <View style={styles.menuOverlay}>
          <Pressable
            style={styles.menuBackdrop}
            onPress={() => setMenuVisible(false)}
          />
          <View style={styles.menuSheet}>
            {userName || userRole ? (
              <View style={styles.menuHeader}>
                {userName ? (
                  <Text style={styles.menuName}>{userName}</Text>
                ) : null}
                <Text style={styles.menuHint}>
                  {userRole?.role_label || "Role unavailable"}
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => {
                setMenuVisible(false);
                navigation.navigate("Updates");
              }}
            >
              <Text style={styles.menuItemText}>Notifications</Text>
              {unreadUpdates > 0 ? (
                <Text style={styles.menuSyncTime} numberOfLines={1}>
                  {unreadUpdates === 1
                    ? "1 unread"
                    : `${unreadUpdates} unread`}
                </Text>
              ) : null}
            </TouchableOpacity>

            {userRole?.role &&
            ["admin", "manager", "supervisor", "climapreneur"].includes(
              userRole.role
            ) ? (
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => {
                  setMenuVisible(false);
                  navigation.navigate("MyNetwork");
                }}
              >
                <Text style={styles.menuItemText}>My Network</Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={styles.menuItem}
              disabled={directorySyncing}
              onPress={() => {
                void handleSyncData();
              }}
            >
              <Text style={styles.menuItemText}>
                {directorySyncing ? "Syncing data…" : "Sync data"}
              </Text>
              <Text style={styles.menuSyncTime} numberOfLines={1}>
                {formatLastSynced(directorySyncedAt)}
              </Text>
            </TouchableOpacity>

            {canClearOfflineData ? (
              <TouchableOpacity
                style={[styles.menuItem, styles.menuItemDangerSection]}
                onPress={handleClearOfflineData}
              >
                <Text style={styles.menuItemDanger}>Clear offline data</Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              style={[
                styles.menuItem,
                styles.menuItemLast,
                !canClearOfflineData && styles.menuItemDangerSection,
              ]}
              onPress={handleLogout}
            >
              <Text style={styles.menuItemDanger}>Log out</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.white
  },
  loadingWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: spacing.lg
  },
  loadingText: {
    marginTop: spacing.md,
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
    textAlign: "center"
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.md,
    gap: spacing.sm
  },
  brandLockup: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingRight: spacing.sm
  },
  logoMark: {
    width: 36,
    height: 36,
    backgroundColor: colors.white
  },
  brandName: {
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    color: colors.brunswick
  },
  notifyUnreadDot: {
    position: "absolute",
    right: 2,
    bottom: 2,
    width: 12,
    height: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.warning,
    borderWidth: 2,
    borderColor: colors.white
  },
  profileBtn: {
    minWidth: 56,
    maxWidth: 148,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.chartreuse,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md
  },
  profileRole: {
    fontFamily: fonts.bold,
    fontSize: typeScale.label,
    color: colors.brunswick,
    textTransform: "uppercase",
    letterSpacing: 0.3
  },
  greeting: {
    fontSize: typeScale.title,
    fontFamily: fonts.bold,
    color: colors.brunswick,
    letterSpacing: -0.5,
    lineHeight: 28,
    marginBottom: spacing.lg
  },
  heroCard: {
    backgroundColor: colors.brunswick,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    marginBottom: spacing.md
  },
  heroDismissBtn: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2
  },
  heroDismissText: {
    fontSize: 24,
    lineHeight: 26,
    color: colors.white,
    fontWeight: "300"
  },
  heroEyebrow: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.chartreuse,
    marginBottom: 4,
    textTransform: "uppercase",
    letterSpacing: 0.6
  },
  heroTitle: {
    fontSize: typeScale.heading,
    fontFamily: fonts.bold,
    fontWeight: "700",
    color: colors.white,
    marginBottom: 4,
    paddingRight: spacing.lg,
    letterSpacing: -0.3
  },
  heroMessage: {
    fontSize: typeScale.label,
    fontFamily: fonts.regular,
    color: colors.white,
    lineHeight: 18,
    marginBottom: spacing.md
  },
  heroBtn: {
    alignSelf: "flex-start",
    backgroundColor: colors.chartreuse,
    paddingHorizontal: spacing.md,
    minHeight: 48,
    justifyContent: "center",
    borderRadius: radius.sm
  },
  heroBtnText: {
    fontFamily: fonts.bold,
    fontWeight: "700",
    fontSize: typeScale.body,
    color: colors.brunswick
  },
  syncNoticeCard: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: spacing.md,
    paddingTop: spacing.lg,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.border
  },
  syncDismissBtn: {
    position: "absolute",
    top: 10,
    right: 12,
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1
  },
  syncDismissText: {
    fontSize: 24,
    lineHeight: 26,
    color: colors.textSecondary,
    fontFamily: fonts.regular
  },
  syncNoticeTitle: {
    fontSize: typeScale.body,
    fontFamily: fonts.bold,
    color: colors.brunswick,
    marginBottom: 4,
    paddingRight: spacing.lg
  },
  syncNoticeMessage: {
    fontSize: typeScale.label,
    fontFamily: fonts.regular,
    color: colors.textSecondary,
    lineHeight: 18,
    marginBottom: spacing.sm
  },
  moduleList: {
    gap: spacing.sm
  },
  moduleCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border
  },
  moduleCardPressed: {
    backgroundColor: colors.chalk
  },
  moduleDisabled: {
    opacity: 0.72
  },
  moduleBody: {
    flex: 1
  },
  moduleTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4
  },
  moduleTitle: {
    fontSize: typeScale.body,
    fontFamily: fonts.medium,
    color: colors.brunswick,
    flexShrink: 1
  },
  moduleTitleDisabled: {
    color: colors.textSecondary
  },
  soonBadge: {
    backgroundColor: colors.chalk,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill
  },
  soonText: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.5
  },
  moduleDesc: {
    fontSize: typeScale.label,
    fontFamily: fonts.regular,
    color: colors.textSecondary,
    lineHeight: 18,
    paddingRight: spacing.sm
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
    gap: 5,
    marginLeft: spacing.sm,
    maxWidth: 148
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  statusText: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    flexShrink: 1
  },
  chevron: {
    fontSize: 24,
    color: colors.textSecondary,
    marginLeft: spacing.sm
  },
  menuOverlay: {
    flex: 1
  },
  menuBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(26, 60, 42, 0.25)"
  },
  menuSheet: {
    position: "absolute",
    top: 56,
    right: spacing.lg,
    width: 248,
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden"
  },
  menuHeader: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border
  },
  menuName: {
    fontFamily: fonts.bold,
    fontSize: typeScale.bodySmall,
    color: colors.brunswick
  },
  menuHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    marginTop: 2
  },
  menuItem: {
    paddingHorizontal: spacing.md,
    minHeight: 48,
    justifyContent: "center"
  },
  menuItemDangerSection: {
    borderTopWidth: 1,
    borderTopColor: colors.border
  },
  menuItemLast: {},
  menuItemText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.bodySmall,
    color: colors.brunswick
  },
  menuSyncTime: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    marginTop: 2
  },
  menuItemDanger: {
    fontFamily: fonts.medium,
    fontSize: typeScale.bodySmall,
    color: colors.error
  }
});
