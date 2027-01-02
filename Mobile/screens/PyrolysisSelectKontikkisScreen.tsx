import React, { useCallback, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from "react-native";
import {
  clusterRegistryLabel,
  type PyrolysisKontikkiOption,
} from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import { getStoredAuthUser } from "../services/auth";
import {
  createPyrolysisSessionLocal,
  fetchAvailableKontikkis,
} from "../services/pyrolysisService";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";

function formatCapacity(capacity: number | null | undefined) {
  if (capacity == null || Number.isNaN(Number(capacity))) return null;
  const value = Number(capacity);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function KontikkiRow({
  item,
  selected,
  disabled,
  disabledLabel,
  onToggle,
}: {
  item: PyrolysisKontikkiOption;
  selected: boolean;
  disabled: boolean;
  disabledLabel?: string;
  onToggle: () => void;
}) {
  return (
    <TouchableOpacity
      style={[
        styles.row,
        selected && styles.rowSelected,
        disabled && styles.rowDisabled,
      ]}
      onPress={onToggle}
      disabled={disabled}
      activeOpacity={0.85}
    >
      <View style={styles.rowLeft}>
        <Text style={styles.rowTitle}>{item.kontikki_code}</Text>
        {item.cluster_name ? (
          <Text style={styles.rowMeta}>
            {item.cluster_name}
            {item.cluster_registry
              ? ` · ${clusterRegistryLabel(item.cluster_registry)}`
              : ""}
          </Text>
        ) : null}
        {formatCapacity(item.capacity) ? (
          <Text style={styles.rowMeta}>Capacity: {formatCapacity(item.capacity)}</Text>
        ) : null}
      </View>
      <View style={[styles.check, selected && styles.checkSelected]}>
        {selected ? <Text style={styles.checkMark}>✓</Text> : null}
      </View>
      {disabled && disabledLabel ? (
        <Text style={styles.busyLabel}>{disabledLabel}</Text>
      ) : null}
    </TouchableOpacity>
  );
}

export default function PyrolysisSelectKontikkisScreen({ navigation }) {
  const [kontikkis, setKontikkis] = useState<PyrolysisKontikkiOption[]>([]);
  const [occupiedIds, setOccupiedIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const { kontikkis: rows, occupiedIds: busy } =
        await fetchAvailableKontikkis();
      setKontikkis(rows);
      setOccupiedIds(busy);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load kontikkis");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedItems = useMemo(
    () => kontikkis.filter((row) => selectedIds.includes(row.id)),
    [kontikkis, selectedIds],
  );

  function toggleSelection(id: string) {
    const row = kontikkis.find((item) => item.id === id);
    if (!row || row.status !== "active" || occupiedIds.has(id)) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id],
    );
  }

  function handleNext() {
    if (selectedItems.length === 0) {
      Alert.alert("Select kontikkis", "Choose at least one kontikki to continue.");
      return;
    }

    Alert.alert(
      "Start batch?",
      "Once this batch is started you cannot add more kontikkis until it is completed. Selected kontikkis will be locked for this batch.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Start batch",
          onPress: () => startBatch(),
        },
      ],
    );
  }

  async function startBatch() {
    try {
      setSubmitting(true);
      const user = await getStoredAuthUser();
      if (!user) {
        Alert.alert("Error", "You must be signed in.");
        return;
      }

      const sessionId = await createPyrolysisSessionLocal(
        user.id,
        selectedItems,
      );

      navigation.replace("PyrolysisSession", { sessionId });
    } catch (err) {
      Alert.alert(
        "Could not start batch",
        err instanceof Error ? err.message : "Unknown error",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScreenShell style={styles.shell}>
      <ScreenHeader
        title="Select kontikkis"
        onBack={() => navigation.goBack()}
      />

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      ) : (
        <>
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            {kontikkis.length === 0 ? (
              <Text style={styles.emptyText}>No kontikkis available for you.</Text>
            ) : (
              kontikkis.map((item) => {
                const inactive = item.status !== "active";
                const occupied = occupiedIds.has(item.id);
                return (
                  <KontikkiRow
                    key={item.id}
                    item={item}
                    selected={selectedIds.includes(item.id)}
                    disabled={inactive || occupied}
                    disabledLabel={
                      inactive ? "Inactive" : occupied ? "Already in a batch" : undefined
                    }
                    onToggle={() => toggleSelection(item.id)}
                  />
                );
              })
            )}
          </ScrollView>

          <View style={styles.footer}>
            <Text style={styles.footerMeta}>
              {selectedIds.length} kontikki(s) selected
            </Text>
            <PrimaryButton
              title="Next"
              onPress={handleNext}
              loading={submitting}
              disabled={selectedIds.length === 0}
            />
          </View>
        </>
      )}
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
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
    minHeight: 48,
  },
  rowSelected: {
    borderColor: colors.brunswick,
    backgroundColor: colors.overlay,
  },
  rowDisabled: {
    opacity: 0.55,
  },
  rowLeft: { flex: 1, gap: spacing.xs },
  rowTitle: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  rowMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  check: {
    width: spacing.lg,
    height: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDark,
    alignItems: "center",
    justifyContent: "center",
  },
  checkSelected: {
    backgroundColor: colors.brunswick,
    borderColor: colors.brunswick,
  },
  checkMark: {
    color: colors.white,
    fontSize: typeScale.label,
    fontFamily: fonts.bold,
  },
  busyLabel: {
    position: "absolute",
    right: spacing.md,
    bottom: spacing.sm,
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.warning,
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
  errorText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.error,
  },
  emptyText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
  },
});
