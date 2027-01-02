import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";

export type SyncBadgeState =
  | "saved"
  | "waiting"
  | "syncing"
  | "synced"
  | "failed";

const COPY: Record<SyncBadgeState, { label: string; glyph: string; bg: string; fg: string }> = {
  saved: {
    label: "Saved on this phone",
    glyph: "•",
    bg: colors.chalk,
    fg: colors.brunswick,
  },
  waiting: {
    label: "Waiting to sync",
    glyph: "↑",
    bg: colors.warningBg,
    fg: colors.warning,
  },
  syncing: {
    label: "Syncing",
    glyph: "↑",
    bg: colors.warningBg,
    fg: colors.warning,
  },
  synced: {
    label: "Synced",
    glyph: "✓",
    bg: colors.successBg,
    fg: colors.success,
  },
  failed: {
    label: "Failed",
    glyph: "!",
    bg: colors.errorBg,
    fg: colors.error,
  },
};

export function syncBadgeState(input: {
  submitted: boolean;
  uploadStatus: string | null | undefined;
  syncing?: boolean;
}): SyncBadgeState {
  if (input.syncing || input.uploadStatus === "syncing") return "syncing";
  if (input.uploadStatus === "error" || input.uploadStatus === "failed") return "failed";
  if (input.uploadStatus === "synced") return "synced";
  if (input.submitted) return "waiting";
  return "saved";
}

/** Sync state of a field record. Colour is never the only signal. */
export default function SyncStatusBadge({ state }: { state: SyncBadgeState }) {
  const copy = COPY[state];
  return (
    <View style={[styles.badge, { backgroundColor: copy.bg }]}>
      {state === "syncing" ? (
        <ActivityIndicator size="small" color={copy.fg} />
      ) : (
        <Text style={[styles.glyph, { color: copy.fg }]}>{copy.glyph}</Text>
      )}
      <Text style={[styles.label, { color: copy.fg }]}>{copy.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    minHeight: spacing.xl,
  },
  glyph: {
    fontFamily: fonts.bold,
    fontSize: typeScale.label,
  },
  label: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
  },
});
