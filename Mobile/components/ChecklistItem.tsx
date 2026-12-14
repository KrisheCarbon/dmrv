import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { colors, fonts, spacing, typeScale } from "../constants/theme";

export type ChecklistTone = "none" | "ok" | "warn" | "error";

export default function ChecklistItem({
  done,
  label,
  tone,
}: {
  done?: boolean;
  label: string;
  tone?: ChecklistTone;
}) {
  const resolved: ChecklistTone =
    tone ?? (done ? "ok" : "none");
  const filled = resolved !== "none";

  return (
    <View
      style={styles.item}
      accessible
      accessibilityLabel={`${label}, ${filled ? "done" : "not done"}`}
    >
      <View
        style={[
          styles.circle,
          resolved === "ok" && styles.circleOn,
          resolved === "warn" && styles.circleWarn,
          resolved === "error" && styles.circleError,
        ]}
      >
        {filled ? (
          <Text
            style={[
              styles.tick,
              resolved === "warn" && styles.tickWarn,
              resolved === "error" && styles.tickError,
            ]}
          >
            ✓
          </Text>
        ) : null}
      </View>
      <Text
        style={[
          styles.label,
          resolved === "ok" && styles.labelOn,
          resolved === "warn" && styles.labelWarn,
          resolved === "error" && styles.labelError,
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  circle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: colors.smoke,
    alignItems: "center",
    justifyContent: "center",
  },
  circleOn: {
    borderColor: colors.brunswick,
    backgroundColor: colors.successBg,
  },
  circleWarn: {
    borderColor: colors.warning,
    backgroundColor: colors.warningBg,
  },
  circleError: {
    borderColor: colors.error,
    backgroundColor: colors.errorBg,
  },
  tick: {
    fontSize: typeScale.label,
    lineHeight: 16,
    fontFamily: fonts.bold,
    color: colors.brunswick,
    includeFontPadding: false,
    textAlign: "center",
  },
  tickWarn: {
    color: colors.warning,
  },
  tickError: {
    color: colors.error,
  },
  label: {
    fontSize: typeScale.label,
    fontFamily: fonts.medium,
    color: colors.textSecondary,
  },
  labelOn: {
    color: colors.brunswick,
  },
  labelWarn: {
    color: colors.warning,
  },
  labelError: {
    color: colors.error,
  },
});
