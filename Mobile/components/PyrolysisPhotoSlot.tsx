import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import type { FieldPhotoMetadata } from "@krishecarbon/shared";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import { normalizeImageUri } from "../utils/pyrolysisLocalPhotos";
import { PhotoThumb } from "./PhotoSlot";

type PyrolysisPhotoSlotProps = {
  label: string;
  required?: boolean;
  localUri?: string | null;
  remoteUrl?: string | null;
  metadata?: FieldPhotoMetadata | null;
  capturing?: boolean;
  onCapture: () => void;
  onRemove?: () => void;
  readOnly?: boolean;
  captureLabel?: string;
  retakeLabel?: string;
  hint?: string;
};

export default function PyrolysisPhotoSlot({
  label,
  required = false,
  localUri,
  remoteUrl,
  metadata,
  capturing = false,
  onCapture,
  onRemove,
  readOnly = false,
  captureLabel = "Take photo",
  retakeLabel = "Retake photo",
  hint,
}: PyrolysisPhotoSlotProps) {
  const previewUri = normalizeImageUri(localUri || remoteUrl || null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const hasPhoto = Boolean(previewUri);

  return (
    <View style={styles.container}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>
          {label}
          {required ? " *" : " (optional)"}
        </Text>
        {hasPhoto ? <Text style={styles.savedTag}>Saved</Text> : null}
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}

      <View style={styles.row}>
        {hasPhoto ? (
          <PhotoThumb
            uri={previewUri!}
            onRemove={
              onRemove
                ? () =>
                    Alert.alert("Remove this photo?", "The photo will be cleared from this field.", [
                      { text: "Keep photo", style: "cancel" },
                      { text: "Remove", style: "destructive", onPress: onRemove },
                    ])
                : undefined
            }
            onPress={() => setViewerOpen(true)}
          />
        ) : (
          <View style={styles.placeholder}>
            <Text style={styles.placeholderIcon}>📷</Text>
          </View>
        )}

        <View style={styles.rowBody}>
          {metadata && hasPhoto ? (
            <Text style={styles.meta} numberOfLines={2}>
              {metadata.captured_at.slice(0, 19).replace("T", " ")} IST
              {"\n"}
              {metadata.latitude.toFixed(5)}, {metadata.longitude.toFixed(5)}
            </Text>
          ) : null}

          {readOnly ? null : (
            <TouchableOpacity
              style={[styles.button, capturing && styles.buttonDisabled]}
              onPress={onCapture}
              disabled={capturing}
              activeOpacity={0.85}
            >
              {capturing ? (
                <ActivityIndicator color={colors.brunswick} size="small" />
              ) : (
                <Text style={styles.buttonText}>{hasPhoto ? retakeLabel : captureLabel}</Text>
              )}
            </TouchableOpacity>
          )}
        </View>
      </View>

      <Modal
        visible={viewerOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setViewerOpen(false)}
      >
        <View style={styles.viewerBackdrop}>
          {previewUri ? (
            <Image
              source={{ uri: previewUri }}
              style={styles.viewerImage}
              resizeMode="contain"
            />
          ) : null}
          <TouchableOpacity style={styles.viewerClose} onPress={() => setViewerOpen(false)}>
            <Text style={styles.viewerCloseText}>Close</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  labelRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  label: {
    flex: 1,
    flexShrink: 1,
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    lineHeight: 18,
    color: colors.brunswick,
  },
  hint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  savedTag: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.success,
    flexShrink: 0,
    marginTop: 1,
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    alignItems: "flex-start",
  },
  rowBody: {
    flex: 1,
    minWidth: 140,
    gap: 6,
    justifyContent: "center",
  },
  placeholder: {
    width: 64,
    height: 64,
    flexShrink: 0,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: "dashed",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.chalk,
  },
  placeholderIcon: {
    fontSize: 22,
  },
  meta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.label,
    color: colors.textSecondary,
    lineHeight: 18,
    flexShrink: 1,
  },
  button: {
    alignSelf: "flex-start",
    minHeight: 48,
    justifyContent: "center",
    backgroundColor: colors.chalk,
    borderWidth: 1,
    borderColor: colors.brunswick,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
  },
  buttonDisabled: { opacity: 0.7 },
  buttonText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  viewerBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    padding: spacing.lg,
    gap: spacing.md,
  },
  viewerImage: {
    flex: 1,
    width: "100%",
  },
  viewerClose: {
    alignSelf: "center",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.white,
  },
  viewerCloseText: {
    fontFamily: fonts.medium,
    fontSize: 15,
    color: colors.brunswick,
  },
});
