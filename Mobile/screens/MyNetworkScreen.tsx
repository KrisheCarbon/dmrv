import React, { useCallback, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
} from "react-native";
import { contactEmail, formatRoleLabel, villagePlaceLine } from "@krishecarbon/shared";
import ScreenHeader, { ScreenShell } from "../components/ScreenHeader";
import { colors, fonts, spacing, radius, typeScale } from "../constants/theme";
import {
  backendFetch,
  fetchMobileNetworkOverview,
  type MobileNetworkOverview,
  type NetworkKontikki,
  type NetworkPerson,
  type NetworkCluster,
  type NetworkVillage,
} from "../services/backendApi";
import { loadClusterVillages } from "../services/clusterVillageService";

type ClusterVillage = NetworkVillage & {
  cluster_id?: string;
  cluster_name?: string | null;
};

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {count != null ? <Text style={styles.sectionCount}>{count}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function EmptyRow({ message }: { message: string }) {
  return <Text style={styles.emptyText}>{message}</Text>;
}

function PersonCard({ person }: { person: NetworkPerson }) {
  const email = contactEmail(person.email);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{person.full_name}</Text>
      <Text style={styles.cardMeta}>{formatRoleLabel(person.role)}</Text>
      {person.phone ? (
        <Text style={styles.cardDetail}>{person.phone}</Text>
      ) : null}
      {email ? <Text style={styles.cardDetail}>{email}</Text> : null}
    </View>
  );
}

function formatCapacity(capacity: number | null | undefined) {
  if (capacity == null || Number.isNaN(Number(capacity))) return null;
  const value = Number(capacity);
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function KontikkiRow({ kontikki }: { kontikki: NetworkKontikki }) {
  const operatorNames = (kontikki.operators ?? [])
    .map((person) => person.full_name)
    .join(", ");
  const capacity = formatCapacity(kontikki.capacity);

  return (
    <View style={styles.nestedCard}>
      <Text style={styles.cardTitle}>{kontikki.kontikki_code}</Text>
      <Text style={styles.cardDetail}>
        Status: {kontikki.status}
        {capacity ? ` · ${capacity} capacity` : ""}
      </Text>
      {operatorNames ? (
        <Text style={styles.cardDetail}>Operators: {operatorNames}</Text>
      ) : null}
    </View>
  );
}

function peopleForCluster(people: NetworkPerson[], clusterId: string) {
  const assigned = people.filter((person) =>
    (person.cluster_ids ?? []).includes(clusterId),
  );
  return assigned;
}

function normalizeName(value?: string | null) {
  return value?.trim().toLowerCase() ?? "";
}

function villagesForCluster(
  cluster: NetworkCluster,
  fetched: ClusterVillage[],
): ClusterVillage[] {
  if ((cluster.villages ?? []).length > 0) return cluster.villages ?? [];
  const byId = fetched.filter((village) => village.cluster_id === cluster.id);
  if (byId.length > 0) return byId;
  const clusterName = normalizeName(cluster.name);
  return fetched.filter(
    (village) => normalizeName(village.cluster_name) === clusterName,
  );
}

function kontikkisForCluster(
  cluster: NetworkCluster,
  kontikkis: NetworkKontikki[],
) {
  const byId = kontikkis.filter((kontikki) => kontikki.cluster_id === cluster.id);
  if (byId.length > 0) return byId;
  const clusterName = normalizeName(cluster.name);
  return kontikkis.filter(
    (kontikki) => normalizeName(kontikki.cluster?.name) === clusterName,
  );
}

function clustersFromVillages(villages: ClusterVillage[]): NetworkCluster[] {
  const byId = new Map<string, NetworkCluster>();
  for (const village of villages) {
    if (!village.cluster_id) continue;
    const existing = byId.get(village.cluster_id);
    if (existing) {
      existing.villages = [...(existing.villages ?? []), village];
      continue;
    }
    byId.set(village.cluster_id, {
      id: village.cluster_id,
      name: village.cluster_name?.trim() || "Cluster",
      villages: [village],
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export default function MyNetworkScreen({ navigation }) {
  const [data, setData] = useState<MobileNetworkOverview | null>(null);
  const [clusters, setClusters] = useState<NetworkCluster[]>([]);
  const [clusterVillages, setClusterVillages] = useState<ClusterVillage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [overview, villages] = await Promise.all([
        fetchMobileNetworkOverview(),
        loadClusterVillages().catch(() => []),
      ]);
      const mappedVillages = villages.map((village) => ({
        id: village.id,
        village_name: village.village_name,
        mandal: village.mandal ?? null,
        district: village.district ?? null,
        state: village.state ?? null,
        cluster_id: village.cluster_id,
        cluster_name: village.cluster_name,
      }));
      setClusterVillages(mappedVillages);

      let nextClusters = overview.clusters;
      if (overview.role === "admin" || overview.role === "manager") {
        const listed = await backendFetch<
          Array<NetworkCluster & { villages?: NetworkVillage[] }>
        >("/clusters").catch(() => null);
        if (listed?.length) {
          nextClusters = listed.map((cluster) => ({
            id: cluster.id,
            name: cluster.name,
            registry: cluster.registry ?? null,
            villages: cluster.villages ?? [],
          }));
        }
      } else if (mappedVillages.length > 0) {
        nextClusters = clustersFromVillages(mappedVillages);
      }

      setClusters(nextClusters);
      setData(overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load network");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    const unsubscribe = navigation.addListener("focus", () => {
      setLoading(true);
      loadData();
    });
    return unsubscribe;
  }, [navigation, loadData]);

  async function onRefresh() {
    setRefreshing(true);
    await loadData();
  }

  const kontikkis = data?.kontikkis ?? [];
  const supervisors = data?.supervisors ?? [];
  const climapreneurs = data?.climapreneurs ?? [];
  const showSupervisors = data?.role !== "supervisor";
  const climapreneursHaveClusters = climapreneurs.some(
    (person) => (person.cluster_ids ?? []).length > 0,
  );

  const visibleClusters = useMemo(() => {
    const withContent = clusters.filter((cluster) => {
      const villages = villagesForCluster(cluster, clusterVillages);
      const clusterKontikkis = kontikkisForCluster(cluster, kontikkis);
      const clusterClimapreneurs = climapreneursHaveClusters
        ? peopleForCluster(climapreneurs, cluster.id)
        : [];
      return (
        villages.length > 0 ||
        clusterKontikkis.length > 0 ||
        clusterClimapreneurs.length > 0
      );
    });
    return withContent.length > 0 ? withContent : clusters;
  }, [clusters, clusterVillages, kontikkis, climapreneurs, climapreneursHaveClusters]);

  const unassignedKontikkis = useMemo(
    () =>
      kontikkis.filter(
        (kontikki) =>
          !visibleClusters.some(
            (cluster) => kontikkisForCluster(cluster, [kontikki]).length > 0,
          ),
      ),
    [visibleClusters, kontikkis],
  );

  return (
    <ScreenShell>
      <ScreenHeader
        title="My Network"
        subtitle="Clusters, kontikkis, villages, and people"
      />

      {loading && !data ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.brunswick} />
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
          }
          showsVerticalScrollIndicator={false}
        >
          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {data ? (
            <>
              <Section title="Clusters" count={visibleClusters.length}>
                {visibleClusters.length === 0 ? (
                  <EmptyRow message="No clusters assigned yet." />
                ) : (
                  visibleClusters.map((cluster) => {
                    const clusterKontikkis = kontikkisForCluster(
                      cluster,
                      kontikkis,
                    );
                    const villagesInCluster = villagesForCluster(
                      cluster,
                      clusterVillages,
                    );
                    const clusterClimapreneurs = climapreneursHaveClusters
                      ? peopleForCluster(climapreneurs, cluster.id)
                      : [];

                    return (
                      <View key={cluster.id} style={styles.clusterCard}>
                        <Text style={styles.clusterName}>{cluster.name}</Text>

                        <Text style={styles.groupLabel}>
                          Villages · {villagesInCluster.length}
                        </Text>
                        {villagesInCluster.length === 0 ? (
                          <EmptyRow message="No villages in this cluster yet." />
                        ) : (
                          villagesInCluster.map((village) => (
                            <View key={village.id} style={styles.nestedCard}>
                              <Text style={styles.cardTitle}>
                                {village.village_name}
                              </Text>
                              {villagePlaceLine(village) ? (
                                <Text style={styles.cardMeta}>
                                  {villagePlaceLine(village)}
                                </Text>
                              ) : null}
                            </View>
                          ))
                        )}

                        <Text style={styles.groupLabel}>
                          Kontikkis · {clusterKontikkis.length}
                        </Text>
                        {clusterKontikkis.length === 0 ? (
                          <EmptyRow message="No kontikkis in this cluster yet." />
                        ) : (
                          clusterKontikkis.map((kontikki) => (
                            <KontikkiRow key={kontikki.id} kontikki={kontikki} />
                          ))
                        )}

                        {climapreneursHaveClusters ? (
                          <>
                            <Text style={styles.groupLabel}>
                              Climapreneurs · {clusterClimapreneurs.length}
                            </Text>
                            {clusterClimapreneurs.length === 0 ? (
                              <EmptyRow message="No climapreneurs in this cluster yet." />
                            ) : (
                              clusterClimapreneurs.map((person) => (
                                <PersonCard key={person.id} person={person} />
                              ))
                            )}
                          </>
                        ) : null}
                      </View>
                    );
                  })
                )}
              </Section>

              {unassignedKontikkis.length > 0 ? (
                <Section title="Other kontikkis" count={unassignedKontikkis.length}>
                  {unassignedKontikkis.map((kontikki) => (
                    <KontikkiRow key={kontikki.id} kontikki={kontikki} />
                  ))}
                </Section>
              ) : null}

              {!climapreneursHaveClusters ? (
                <Section title="Climapreneurs" count={climapreneurs.length}>
                  {climapreneurs.length === 0 ? (
                    <EmptyRow message="No climapreneurs in your clusters yet." />
                  ) : (
                    climapreneurs.map((person) => (
                      <PersonCard key={person.id} person={person} />
                    ))
                  )}
                </Section>
              ) : null}

              {showSupervisors ? (
                <Section title="Supervisors" count={supervisors.length}>
                  {supervisors.length === 0 ? (
                    <EmptyRow message="No supervisor assigned yet." />
                  ) : (
                    supervisors.map((person) => (
                      <PersonCard key={person.id} person={person} />
                    ))
                  )}
                </Section>
              ) : null}
            </>
          ) : null}
        </ScrollView>
      )}
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  errorCard: {
    backgroundColor: colors.errorBg,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.error,
  },
  errorText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.body,
    color: colors.error,
    lineHeight: 22,
  },
  section: {
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    fontFamily: fonts.bold,
    fontSize: typeScale.heading,
    color: colors.brunswick,
  },
  sectionCount: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.textSecondary,
  },
  emptyText: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
  },
  clusterCard: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  clusterName: {
    fontFamily: fonts.bold,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  groupLabel: {
    marginTop: spacing.xs,
    fontFamily: fonts.medium,
    fontSize: typeScale.label,
    color: colors.textSecondary,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  nestedCard: {
    backgroundColor: colors.chalk,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  cardTitle: {
    fontFamily: fonts.medium,
    fontSize: typeScale.body,
    color: colors.brunswick,
  },
  cardMeta: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
  },
  cardDetail: {
    fontFamily: fonts.regular,
    fontSize: typeScale.bodySmall,
    color: colors.textSecondary,
    lineHeight: 20,
  },
});
