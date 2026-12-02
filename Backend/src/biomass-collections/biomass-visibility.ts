/**
 * Who a field user may see in biomass collection.
 * A supervisor assigned to a zone sees every site of that zone,
 * in addition to trips recorded by people in their clusters.
 */
export function biomassVisibilityClauses(
  peerIds: readonly string[],
  zoneIds: readonly string[],
): string[] {
  const clauses: string[] = [];
  const peers = unique(peerIds);
  const zones = unique(zoneIds);
  if (peers.length > 0) clauses.push(`operator_id.in.(${peers.join(",")})`);
  if (zones.length > 0) clauses.push(`zone_id.in.(${zones.join(",")})`);
  return clauses;
}

function unique(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}
