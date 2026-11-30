import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";

export function useQrScannedNotice() {
  const [code, setCode] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function showQrScanned(next: string) {
    if (timer.current) clearTimeout(timer.current);
    setCode(next);
    timer.current = setTimeout(() => setCode(null), 1800);
  }

  return { qrNotice: code, showQrScanned };
}

export default function QrScannedNotice({ code }: { code: string | null }) {
  if (!code) return null;
  return (
    <View pointerEvents="none" style={styles.wrap}>
      <View style={styles.card}>
        <Text style={styles.title}>QR scanned</Text>
        <Text style={styles.code}>{code}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    top: spacing.lg,
    left: spacing.md,
    right: spacing.md,
    zIndex: 20,
    alignItems: "center",
  },
  card: {
    backgroundColor: colors.brunswick,
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: spacing.xs,
    maxWidth: "100%",
  },
  title: {
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.white,
  },
  code: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    lineHeight: 22,
    color: colors.white,
  },
});
