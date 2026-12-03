import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { ScreenShell } from "../components/ScreenHeader";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import { readScreenshotIds, showScreenshotModel, type ScreenshotIds } from "../screenshots/seed";

type Shot = {
  title: string;
  model: "hub" | "mobile";
  screen: string;
  params?: Record<string, unknown>;
};

function shots(ids: ScreenshotIds): Shot[] {
  return [
    { title: "Hub home", model: "hub", screen: "Home" },
    { title: "Hub packing", model: "hub", screen: "PackingDashboard" },
    { title: "Hub pack a bag", model: "hub", screen: "PackingBag", params: { bagId: ids.bagId } },
    {
      title: "Hub mixing delivery",
      model: "hub",
      screen: "MixingEntry",
      params: { entryId: ids.hubMixingId },
    },
    {
      title: "Hub application",
      model: "hub",
      screen: "ApplicationEntry",
      params: { entryId: ids.hubApplicationId },
    },
    { title: "Mobile home", model: "mobile", screen: "Home" },
    {
      title: "Mobile kiln farmer",
      model: "mobile",
      screen: "PyrolysisKontikkiWorkflow",
      params: {
        sessionId: ids.mobileSessionId,
        kontikkiRowId: ids.mobileBatchId,
        kontikkiCode: "KK-MOB-01",
        openSection: "info",
      },
    },
    {
      title: "Mobile sample",
      model: "mobile",
      screen: "PyrolysisKontikkiWorkflow",
      params: {
        sessionId: ids.mobileSessionId,
        kontikkiRowId: ids.mobileBatchId,
        kontikkiCode: "KK-MOB-01",
        openSection: "sample",
      },
    },
    {
      title: "Mobile kiln ground pour",
      model: "mobile",
      screen: "PyrolysisKontikkiWorkflow",
      params: {
        sessionId: ids.mobileSessionId,
        kontikkiRowId: ids.mobileBatchId,
        kontikkiCode: "KK-MOB-01",
        openSection: "yield",
      },
    },
    { title: "Mobile packing", model: "mobile", screen: "PackingDashboard" },
    {
      title: "Mobile mixing",
      model: "mobile",
      screen: "MixingEntry",
      params: { entryId: ids.mobileMixingId },
    },
    {
      title: "Mobile application",
      model: "mobile",
      screen: "ApplicationEntry",
      params: { entryId: ids.mobileApplicationId },
    },
  ];
}

export default function ScreenshotBoardScreen({ navigation }) {
  const [ids, setIds] = useState<ScreenshotIds | null>(null);

  useEffect(() => {
    void readScreenshotIds().then(setIds);
  }, []);

  async function open(shot: Shot) {
    await showScreenshotModel(shot.model);
    navigation.navigate(shot.screen, shot.params);
  }

  return (
    <ScreenShell>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Screenshot tour</Text>
        <Text style={styles.body}>
          Temporary build on this phone. Sample records stay on the device and are not synced.
        </Text>
        {ids
          ? shots(ids).map((shot) => (
              <Pressable key={shot.title} style={styles.row} onPress={() => void open(shot)}>
                <Text style={styles.rowText}>{shot.title}</Text>
              </Pressable>
            ))
          : null}
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    gap: spacing.sm,
    paddingBottom: spacing.xxl,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: typeScale.title,
    color: colors.text,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  row: {
    minHeight: 56,
    borderRadius: radius.sm,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  rowText: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.text,
  },
});
