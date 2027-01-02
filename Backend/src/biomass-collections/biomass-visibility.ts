/**
 * Who a field user may see in biomass collection.
 * A supervisor assigned to a cluster sees every site of that cluster,
 * in addition to trips recorded by people in their clusters.
 */
export function biomassVisibilityClauses(
  peerIds: readonly string[],
  clusterIds: readonly string[],
): string[] {
  const clauses: string[] = [];
  const peers = unique(peerIds);
  const clusters = unique(clusterIds);
  if (peers.length > 0) clauses.push(`operator_id.in.(${peers.join(",")})`);
  if (clusters.length > 0) clauses.push(`cluster_id.in.(${clusters.join(",")})`);
  return clauses;
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}
