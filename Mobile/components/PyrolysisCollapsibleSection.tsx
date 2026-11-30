import React, { type ReactNode } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from "react-native";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";

export default function PyrolysisCollapsibleSection({
  title,
  subtitle,
  detail,
  expanded,
  unlocked,
  completed,
  savedLocally,
  saving,
  onToggle,
  children,
}: {
  title: string;
  subtitle?: string;
  detail?: string;
  expanded: boolean;
  unlocked: boolean;
  completed: boolean;
  savedLocally: boolean;
  saving?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const statusLabel = saving
    ? "Saving…"
    : savedLocally
      ? "Saved"
      : null;

  return (
    <View
      style={[
        styles.wrap,
        !unlocked && styles.wrapLocked,
        completed && styles.wrapCompleted,
      ]}
    >
      <TouchableOpacity
        style={styles.header}
        onPress={onToggle}
        disabled={!unlocked}
        activeOpacity={0.85}
      >
        <View style={styles.headerLeft}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>{title}</Text>
            {completed ? (
              <View style={styles.completeDot}>
                <Text style={styles.completeDotText}>✓</Text>
              </View>
            ) : null}
          </View>
          {statusLabel ? (
            <Text style={[styles.statusLabel, savedLocally && styles.statusLabelDone]}>
              {statusLabel}
            </Text>
          ) : null}
          {detail ? <Text style={styles.detail}>{detail}</Text> : null}
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          {!unlocked ? (
            <Text style={styles.lockedHint}>Complete the section above first</Text>
          ) : null}
        </View>
        <Text style={styles.chevron}>{expanded ? "▾" : "▸"}</Text>
      </TouchableOpacity>

      {expanded && unlocked ? <View style={styles.body}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  wrapLocked: {
    opacity: 0.55,
  },
  wrapCompleted: {
    borderColor: colors.chartreuseMuted,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: spacing.md,
    gap: spacing.sm,
    minHeight: 48,
  },
  headerLeft: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
    paddingRight: spacing.xs,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  title: {
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: typeScale.bodySmall,
    lineHeight: 20,
    color: colors.brunswick,
  },
  completeDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.success,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  completeDotText: {
    color: colors.white,
    fontSize: typeScale.label,
    fontFamily: fonts.bold,
  },
  detail: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.text,
  },
  subtitle: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  lockedHint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.warning,
    marginTop: spacing.xs,
  },
  statusLabel: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  statusLabelDone: {
    color: colors.success,
  },
  chevron: {
    fontSize: typeScale.body,
    color: colors.brunswick,
    fontFamily: fonts.medium,
    flexShrink: 0,
  },
  body: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
});
