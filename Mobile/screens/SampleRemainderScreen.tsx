import React, { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { FieldPhotoMetadata, SampleRemainderStock } from "@krishecarbon/shared";
import { ScreenShell } from "../components/ScreenHeader";
import ScreenHeader from "../components/ScreenHeader";
import PrimaryButton from "../components/PrimaryButton";
import FormInput from "../components/FormInput";
import PyrolysisPhotoSlot from "../components/PyrolysisPhotoSlot";
import { colors, fonts, radius, spacing, typeScale } from "../constants/theme";
import { captureFieldPhotoFromCamera } from "../services/fieldPhoto";
import {
  listLocalRemainderActions,
  listSampleRemainders,
  retryRemainderAction,
  saveRemainderApplication,
  saveRemainderWeight,
  searchLocalFarms,
  type LocalRemainderAction,
} from "../services/sampleRemainderService";

type DraftPhoto = { uri: string; metadata: FieldPhotoMetadata };

export default function SampleRemainderScreen({ navigation }) {
  const [rows, setRows] = useState<SampleRemainderStock[]>([]);
  const [local, setLocal] = useState<LocalRemainderAction[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [remote, saved] = await Promise.all([
        listSampleRemainders(),
        listLocalRemainderActions(),
      ]);
      setRows(remote);
      setLocal(saved);
    } catch (err) {
      setLocal(await listLocalRemainderActions().catch(() => []));
      setError(err instanceof Error ? err.message : "Could not load sample remainders.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const selected = rows.find((row) => `${row.source}:${row.stock_id}` === selectedKey) ?? null;

  return (
    <ScreenShell>
      <ScrollView contentContainerStyle={styles.content} style={styles.scroll} keyboardShouldPersistTaps="handled">
        <Pressable style={styles.back} onPress={() => (selectedKey ? setSelectedKey(null) : navigation.goBack())}>
          <Text style={styles.backText}>{selectedKey ? "All piles" : "Back"}</Text>
        </Pressable>
        <ScreenHeader title="Sample remainder" />
        {selected ? (
          <RemainderDetail stock={selected} local={local.filter((item) => item.stockKey === selectedKey)} onChanged={() => void load()} />
        ) : (
          <>
            <Text style={styles.body}>
              Biochar left after sampling is weighed and applied here. It is not part of bag mixing. A site pile can be applied once the lab report is uploaded. The retention pile stays in storage for two years.
            </Text>
            {loading ? <ActivityIndicator color={colors.brunswick} /> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {!loading && rows.length === 0 ? <Text style={styles.body}>No sampling pile is ready to weigh yet.</Text> : null}
            {rows.map((row) => {
              const key = `${row.source}:${row.stock_id}`;
              const pending = local.some((item) => item.stockKey === key);
              const title = row.source === "retention" ? "Retention pile" : row.site_name ?? "Site pile";
              return (
                <Pressable key={key} style={styles.card} onPress={() => setSelectedKey(key)}>
                  <Text style={styles.cardTitle}>{title}</Text>
                  <Text style={styles.meta}>{row.zone_name} · {row.batch_code}</Text>
                  <Text style={styles.meta}>
                    {row.weighed_kg == null ? "Not weighed" : `${row.remaining_kg} kg left of ${row.weighed_kg} kg`}
                  </Text>
                  <Text style={styles.status}>{pending ? "Saved on this phone" : row.eligible ? "Ready to apply" : row.blocked_reason}</Text>
                </Pressable>
              );
            })}
          </>
        )}
      </ScrollView>
    </ScreenShell>
  );
}

function RemainderDetail({
  stock,
  local,
  onChanged,
}: {
  stock: SampleRemainderStock;
  local: LocalRemainderAction[];
  onChanged: () => void;
}) {
  const [weight, setWeight] = useState(stock.weighed_kg == null ? "" : String(stock.weighed_kg));
  const [applyKg, setApplyKg] = useState("");
  const [farmerQuery, setFarmerQuery] = useState("");
  const [farmers, setFarmers] = useState<Array<{ id: string; farmer_name: string; village: string | null }>>([]);
  const [farmId, setFarmId] = useState("");
  const [farmerName, setFarmerName] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<DraftPhoto | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function weigh() {
    const kilograms = Number(weight.replace(/,/g, ""));
    if (!Number.isFinite(kilograms) || kilograms <= 0) {
      setMessage("Enter the weight in kilograms.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      setMessage(await saveRemainderWeight({ source: stock.source, stockId: stock.stock_id, weightKg: kilograms }));
      onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The weight could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function search(text: string) {
    setFarmerQuery(text);
    setFarmers(await searchLocalFarms(text).catch(() => []));
  }

  async function apply() {
    const kilograms = Number(applyKg.replace(/,/g, ""));
    if (!farmId || !photo) {
      setMessage("Choose the farmer and photograph the application.");
      return;
    }
    if (!Number.isFinite(kilograms) || kilograms <= 0) {
      setMessage("Enter how many kilograms are being applied.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      setMessage(
        await saveRemainderApplication({
          source: stock.source,
          stockId: stock.stock_id,
          weightKg: kilograms,
          farmId,
          appliedOn: photo.metadata.captured_at.slice(0, 10),
          latitude: photo.metadata.latitude,
          longitude: photo.metadata.longitude,
          notes,
          photo,
        }),
      );
      onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "The application could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const title = stock.source === "retention" ? "Retention pile" : stock.site_name ?? "Site pile";

  return (
    <View style={styles.stack}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={styles.meta}>{stock.zone_name}</Text>
      <Text style={styles.body}>
        {stock.source === "retention"
          ? "This is what remained after the lab packet was taken. It is stored apart from every other batch."
          : "This is what remained in the site pile after the site composite sample was bagged."}
      </Text>
      {local.map((item) => (
        <View key={item.id} style={styles.card}>
          <Text style={styles.status}>{item.syncStatus === "failed" ? "Failed" : "Saved on this phone"}</Text>
          {item.syncError ? <Text style={styles.error}>{item.syncError}</Text> : null}
          <PrimaryButton
            title={item.syncStatus === "failed" ? "Retry" : "Upload now"}
            onPress={() => {
              setSaving(true);
              void retryRemainderAction(item.id)
                .then((text) => {
                  setMessage(text);
                  onChanged();
                })
                .finally(() => setSaving(false));
            }}
            loading={saving}
          />
        </View>
      ))}
      <FormInput label="Pile weight (kg)" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" />
      <PrimaryButton title="Save weight" onPress={() => void weigh()} loading={saving} />
      {stock.applications.map((application) => (
        <Text key={application.id} style={styles.meta}>
          {application.applied_on}: {application.weight_kg} kg applied to {application.farmer_name}
        </Text>
      ))}
      {stock.eligible ? (
        <View style={styles.stack}>
          <Text style={styles.cardTitle}>Apply to a farmer</Text>
          <FormInput label="Kilograms to apply" value={applyKg} onChangeText={setApplyKg} keyboardType="decimal-pad" />
          <FormInput label="Farmer" value={farmerQuery} onChangeText={(text) => void search(text)} placeholder="Search by name" />
          {farmerName ? <Text style={styles.status}>Selected · {farmerName}</Text> : null}
          {farmers.map((farmer) => (
            <Pressable
              key={farmer.id}
              style={styles.card}
              onPress={() => {
                setFarmId(farmer.id);
                setFarmerName(farmer.farmer_name);
                setFarmers([]);
              }}
            >
              <Text style={styles.meta}>{farmer.farmer_name}{farmer.village ? ` · ${farmer.village}` : ""}</Text>
            </Pressable>
          ))}
          <FormInput label="Notes" value={notes} onChangeText={setNotes} />
          <PyrolysisPhotoSlot
            label="Application photo"
            required
            localUri={photo?.uri}
            metadata={photo?.metadata}
            onCapture={() => {
              void captureFieldPhotoFromCamera({ preciseLocation: true }).then((taken) => {
                if (taken) setPhoto({ uri: taken.uri, metadata: taken.metadata });
              });
            }}
            onRemove={() => setPhoto(null)}
          />
          <PrimaryButton title="Save application" onPress={() => void apply()} loading={saving} />
        </View>
      ) : (
        <Text style={styles.body}>{stock.blocked_reason}</Text>
      )}
      {message ? <Text style={styles.body}>{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  stack: { gap: spacing.sm },
  back: { minHeight: 48, justifyContent: "center" },
  backText: { fontFamily: fonts.medium, fontSize: typeScale.body, color: colors.brunswick },
  body: { fontFamily: fonts.regular, fontSize: typeScale.body, lineHeight: 22, color: colors.text },
  card: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
    minHeight: 48,
  },
  cardTitle: { fontFamily: fonts.bold, fontSize: typeScale.heading, color: colors.text },
  meta: { fontFamily: fonts.regular, fontSize: typeScale.bodySmall, color: colors.textSecondary },
  status: { fontFamily: fonts.medium, fontSize: typeScale.label, color: colors.brunswick },
  error: { fontFamily: fonts.regular, fontSize: typeScale.bodySmall, color: colors.error },
});
