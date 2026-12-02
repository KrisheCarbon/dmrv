import React, { useCallback, useState } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { kilnUseLabel } from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import FormPicker from "../components/FormPicker";
import PrimaryButton from "../components/PrimaryButton";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import { colors, fonts, spacing, typeScale } from "../constants/theme";
import { backendFetch, fetchMobileNetworkOverview, type NetworkKontikki } from "../services/backendApi";
import { getDb } from "../database/db";
import { captureAndSaveFieldPhoto } from "../services/photoWatermark";
import { uploadPackedBagPhotos } from "../utils/packingPhotoUpload";

type StoreRow = {
  id: string;
  batch_label?: string | null;
  stored_at: string;
};

export default function OnSiteStoreScreen({ navigation }) {
  const [kilns, setKilns] = useState<NetworkKontikki[]>([]);
  const [kilnId, setKilnId] = useState("");
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<Record<string, unknown> | null>(null);
  const [rows, setRows] = useState<StoreRow[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [overview, stores] = await Promise.all([
      fetchMobileNetworkOverview().catch(() => null),
      backendFetch<StoreRow[]>("/kiln-custody/stores").catch(() => [] as StoreRow[]),
    ]);
    const live = (overview?.kontikkis ?? []).filter((kiln) => kiln.use_model === "mobile");
    if (live.length > 0) {
      setKilns(live);
    } else {
      const db = await getDb();
      const stored = await db.getAllAsync<{ id: string; kontikki_code: string | null }>(
        "SELECT id, kontikki_code FROM directory_kontikkis WHERE use_model = 'mobile'",
      );
      setKilns(
        stored.map((row) => ({
          id: row.id,
          kontikki_code: row.kontikki_code ?? "Kiln",
          status: "active",
          use_model: "mobile" as const,
        })),
      );
    }
    setRows(stores);
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    const kiln = kilns.find((item) => item.id === kilnId);
    if (!kiln || !photoUri || !metadata) {
      Alert.alert("Left on site", "Choose the mobile kiln and photograph the pile.");
      return;
    }
    setSaving(true);
    try {
      const uploaded = await uploadPackedBagPhotos({
        id: `store-${kiln.id}`,
        qrPhotoLocalUri: null,
        qrPhotoUrl: null,
        packPhotoLocalUri: photoUri,
        packPhotoUrl: null,
        weighPhotoLocalUri: null,
        weighPhotoUrl: null,
      });
      await backendFetch("/kiln-custody/stores", {
        method: "POST",
        body: JSON.stringify({
          kontikki_id: kiln.id,
          batch_label: kiln.kontikki_code,
          photo_url: uploaded.packPhotoUrl,
          photo_metadata: metadata,
          stored_at: new Date().toISOString(),
        }),
      });
      setPhotoUri(null);
      setMetadata(null);
      await load();
      Alert.alert("Saved", "This biochar stays where it was made.");
    } catch (err) {
      Alert.alert("Left on site", err instanceof Error ? err.message : "Could not save the pile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScreenShell>
      <ScreenHeader title="Left on site" onBack={() => navigation.goBack()} />
      <KeyboardSafeScroll contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          A mobile kiln leaves the biochar on the field. There is no bag and no trip.
        </Text>
        <FormPicker
          label="Mobile kiln *"
          value={kilnId}
          options={kilns.map((kiln) => ({
            value: kiln.id,
            label: `${kiln.kontikki_code} · ${kilnUseLabel(kiln.use_model)}`,
          }))}
          onValueChange={setKilnId}
          searchable
          searchPlaceholder="Search kiln"
        />
        <PyrolysisPhotoSlot
          label="Pile where it was made"
          required
          localUri={photoUri}
          onCapture={() => {
            void (async () => {
              const photo = await captureAndSaveFieldPhoto();
              if (!photo) return;
              setPhotoUri(photo.uri);
              setMetadata(photo.metadata);
            })();
          }}
        />
        <PrimaryButton title={saving ? "Saving…" : "Save pile on site"} loading={saving} onPress={() => void save()} />
        {rows.map((row) => (
          <View key={row.id} style={styles.card}>
            <Text style={styles.cardTitle}>{row.batch_label || "Pile"}</Text>
            <Text style={styles.meta}>{new Date(row.stored_at).toLocaleString()}</Text>
          </View>
        ))}
      </KeyboardSafeScroll>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md },
  intro: { fontFamily: fonts.regular, fontSize: typeScale.body, color: colors.text },
  card: { paddingVertical: spacing.sm },
  cardTitle: { fontFamily: fonts.medium, fontSize: typeScale.body, color: colors.brunswick },
  meta: { fontFamily: fonts.regular, fontSize: typeScale.label, color: colors.textSecondary },
});
