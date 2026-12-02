import React, { useCallback, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import FormInput from "../components/FormInput";
import PrimaryButton from "../components/PrimaryButton";
import KeyboardSafeScroll from "../components/KeyboardSafeScroll";
import { colors, fonts, spacing, typeScale } from "../constants/theme";
import { backendFetch } from "../services/backendApi";
import { getStoredAuthUser } from "../services/auth";
import { listPackedBags } from "../services/packingService";
import type { PackedBiocharBag } from "../database/types";

type Trip = {
  id: string;
  destination: string;
  departed_at: string;
  bag_transport_items?: Array<{ qr_code: string }>;
};

export default function BagTransportScreen({ navigation }) {
  const [bags, setBags] = useState<PackedBiocharBag[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [destination, setDestination] = useState("");
  const [trips, setTrips] = useState<Trip[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const user = await getStoredAuthUser();
    const [localBags, remote] = await Promise.all([
      user ? listPackedBags(user.id) : Promise.resolve([]),
      backendFetch<Trip[]>("/kiln-custody/transports").catch(() => [] as Trip[]),
    ]);
    setBags(localBags.filter((bag) => bag.qrCode && bag.status === "submitted" && bag.serverId));
    setTrips(remote);
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  function toggle(qr: string) {
    setSelected((current) =>
      current.includes(qr) ? current.filter((item) => item !== qr) : [...current, qr],
    );
  }

  async function save() {
    if (!destination.trim() || selected.length === 0) {
      Alert.alert("Transport", "Choose the bags and where they are going.");
      return;
    }
    setSaving(true);
    try {
      await backendFetch("/kiln-custody/transports", {
        method: "POST",
        body: JSON.stringify({
          destination: destination.trim(),
          departed_at: new Date().toISOString(),
          bag_qr_codes: selected,
        }),
      });
      setSelected([]);
      setDestination("");
      await load();
      Alert.alert("Trip saved", "These bags have left the hub.");
    } catch (err) {
      Alert.alert("Transport", err instanceof Error ? err.message : "Could not save the trip.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScreenShell>
      <ScreenHeader title="Transport" onBack={() => navigation.goBack()} />
      <KeyboardSafeScroll contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          Hub bags leave the site on a trip. Scan and pack them first, then choose the bags here.
        </Text>
        {bags.length === 0 ? (
          <Text style={styles.meta}>No packed bags on this phone yet.</Text>
        ) : (
          bags.map((bag) => {
            const on = selected.includes(bag.qrCode ?? "");
            return (
              <Pressable key={bag.id} style={styles.row} onPress={() => bag.qrCode && toggle(bag.qrCode)}>
                <Text style={styles.cardTitle}>{on ? "Selected · " : ""}{bag.qrCode}</Text>
                <Text style={styles.meta}>{bag.weightKg != null ? `${bag.weightKg} kg` : "Weight missing"}</Text>
              </Pressable>
            );
          })
        )}
        <FormInput label="Going to *" value={destination} onChangeText={setDestination} placeholder="Farm, cluster, or site" />
        <PrimaryButton title={saving ? "Saving…" : "Send bags"} loading={saving} onPress={() => void save()} />
        {trips.map((trip) => (
          <View key={trip.id} style={styles.row}>
            <Text style={styles.cardTitle}>{trip.destination}</Text>
            <Text style={styles.meta}>
              {(trip.bag_transport_items ?? []).map((item) => item.qr_code).join(", ") || "No bags"}
            </Text>
          </View>
        ))}
      </KeyboardSafeScroll>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md },
  intro: { fontFamily: fonts.regular, fontSize: typeScale.body, color: colors.text },
  row: { paddingVertical: spacing.sm },
  cardTitle: { fontFamily: fonts.medium, fontSize: typeScale.body, color: colors.brunswick },
  meta: { fontFamily: fonts.regular, fontSize: typeScale.label, color: colors.textSecondary },
});
