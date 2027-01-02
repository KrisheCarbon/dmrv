import React from "react";
import { Image, Modal, StyleSheet, Text, View } from "react-native";
import PrimaryButton from "./PrimaryButton";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";

export default function QrScanConfirmModal({
  visible,
  code,
  photoUri,
  storing = false,
  onStore,
  onScanAgain,
}: {
  visible: boolean;
  code: string;
  photoUri: string | null;
  storing?: boolean;
  onStore: () => void;
  onScanAgain: () => void;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onScanAgain}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>QR scanned</Text>
          <Text style={styles.help}>Check the ID, then store it on this kiln run.</Text>
          {!photoUri ? (
            <Text style={styles.help}>The sample photo is the next field.</Text>
          ) : null}
          {photoUri ? (
            <Image source={{ uri: photoUri }} style={styles.photo} resizeMode="contain" />
          ) : null}
          <Text style={styles.label}>Sample ID</Text>
          <Text style={styles.code} selectable>
            {code}
          </Text>
          <PrimaryButton
            title="Store this ID"
            onPress={onStore}
            loading={storing}
          />
          <PrimaryButton
            title="Scan again"
            variant="outline"
            onPress={onScanAgain}
            disabled={storing}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.brunswick,
    justifyContent: "flex-end",
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    zIndex: 1,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: typeScale.heading,
    color: colors.brunswick,
  },
  help: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
    lineHeight: 22,
  },
  photo: {
    width: "100%",
    height: spacing.xxl * 4,
    backgroundColor: colors.chalk,
    borderRadius: radius.md,
  },
  label: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  code: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    color: colors.text,
    lineHeight: 22,
  },
});
