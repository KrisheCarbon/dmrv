import React from "react";
import { StyleSheet, Text, View } from "react-native";
import PrimaryButton from "./PrimaryButton";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import type { ClusterRecordCard } from "../services/clusterRecords";

/** Submitted work from other people this user can see. */
export default function ClusterRecordList({
  title,
  note,
  rows,
  onEdit,
  editingId,
}: {
  title: string;
  note?: string;
  rows: ClusterRecordCard[];
  onEdit?: (id: string) => void;
  editingId?: string | null;
}) {
  if (rows.length === 0) return null;
  return (
    <View style={styles.wrap}>
      <Text style={styles.heading}>{title}</Text>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {rows.map((row) => (
        <View key={row.id} style={styles.card}>
          <Text style={styles.title}>{row.title}</Text>
          {row.subtitle ? <Text style={styles.subtitle}>{row.subtitle}</Text> : null}
          {onEdit ? (
            <PrimaryButton
              title="Edit"
              onPress={() => onEdit(row.id)}
              loading={editingId === row.id}
            />
          ) : null}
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
    gap: spacing.sm,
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
