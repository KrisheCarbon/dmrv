import React, { useEffect, useRef, useState } from "react";
import { Modal, StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { normalizeSampleQrCode } from "@krishecarbon/shared";
import PrimaryButton from "./PrimaryButton";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";

export default function QrScannerModal({
  visible,
  title = "Scan the QR",
  hint = "Hold the sticker inside the frame. The ID is read as soon as the QR is clear.",
  onClose,
  onScanned,
}: {
  visible: boolean;
  title?: string;
  hint?: string;
  onClose: () => void;
  onScanned: (code: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [scanError, setScanError] = useState("");
  const lockedRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      lockedRef.current = false;
      setTorch(false);
      setScanError("");
    }
  }, [visible]);

  function handleBarcode({ data }: { data: string }) {
    if (lockedRef.current) return;
    const code = normalizeSampleQrCode(data);
    if (!code) {
      setScanError("This QR is not a sample ID. Scan the sticker again.");
      return;
    }
    lockedRef.current = true;
    onScanned(code);
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={[styles.screen, { paddingTop: insets.top + spacing.md }]}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.hint}>{hint}</Text>

        {!permission ? (
          <View style={styles.center}>
            <Text style={styles.body}>Checking camera permission…</Text>
          </View>
        ) : !permission.granted ? (
          <View style={styles.center}>
            <Text style={styles.body}>
              Camera access is needed to scan the QR sticker.
            </Text>
            <PrimaryButton
              title="Allow camera"
              onPress={() => void requestPermission()}
            />
          </View>
        ) : visible ? (
          <View style={styles.previewWrap}>
            <CameraView
              style={styles.preview}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={handleBarcode}
            />
            <View pointerEvents="none" style={styles.frame} />
          </View>
        ) : (
          <View style={styles.previewWrap} />
        )}

        {scanError ? <Text style={styles.error}>{scanError}</Text> : null}

        <View style={[styles.actions, { paddingBottom: insets.bottom + spacing.md }]}>
          {permission?.granted ? (
            <PrimaryButton
              title={torch ? "Light off" : "Light on"}
              variant="outline"
              onPress={() => setTorch((current) => !current)}
            />
          ) : null}
          <PrimaryButton title="Cancel" variant="outline" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.chalk,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: typeScale.title,
    color: colors.brunswick,
  },
  hint: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.text,
    lineHeight: 22,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.text,
    lineHeight: 22,
    textAlign: "center",
  },
  center: {
    flex: 1,
    justifyContent: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
  },
  previewWrap: {
    flex: 1,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: colors.brunswick,
    minHeight: spacing.xxl * 6,
  },
  preview: {
    flex: 1,
  },
  frame: {
    position: "absolute",
    top: "18%",
    left: "12%",
    right: "12%",
    bottom: "18%",
    borderWidth: 3,
    borderColor: colors.chartreuse,
    borderRadius: radius.md,
  },
  error: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.error,
    lineHeight: 22,
  },
  actions: {
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
});
