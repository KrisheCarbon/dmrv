import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import type { ClusterRecordCard } from "../services/clusterRecords";

/** Submitted work from other people this user can see. View only. */
export default function ClusterRecordList({
  title,
  note = "Visible to this cluster. Submitted entries cannot be edited.",
  rows,
}: {
  title: string;
  note?: string;
  rows: ClusterRecordCard[];
}) {
  if (rows.length === 0) return null;
  return (
    <View style={styles.wrap}>
      <Text style={styles.heading}>{title}</Text>
      <Text style={styles.note}>{note}</Text>
      {rows.map((row) => (
        <View key={row.id} style={styles.card}>
          <Text style={styles.title}>{row.title}</Text>
          {row.subtitle ? <Text style={styles.subtitle}>{row.subtitle}</Text> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  heading: {
    fontFamily: fonts.medium,
    color: colors.brunswick,
    fontSize: typeScale.body,
  },
  note: {
    fontFamily: fonts.regular,
    color: colors.textSecondary,
    fontSize: typeScale.label,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.xs,
  },
  title: {
    fontFamily: fonts.medium,
    color: colors.text,
    fontSize: typeScale.bodySmall,
  },
  subtitle: {
    fontFamily: fonts.regular,
    color: colors.textSecondary,
    fontSize: typeScale.label,
  },
});
