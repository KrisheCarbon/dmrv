/**
 * Who a field user may see in biomass collection.
 * A supervisor assigned to a producer sees every site of that producer,
 * in addition to trips recorded by people in their clusters.
 */
export function biomassVisibilityClauses(
  peerIds: readonly string[],
  producerIds: readonly string[],
): string[] {
  const clauses: string[] = [];
  const peers = unique(peerIds);
  const producers = unique(producerIds);
  if (peers.length > 0) clauses.push(`operator_id.in.(${peers.join(",")})`);
  if (producers.length > 0) clauses.push(`producer_id.in.(${producers.join(",")})`);
  return clauses;
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}
