/** How a feedstock is shown when someone chooses it. Type stays the material. */
export function feedstockOptionLabel(item: {
  name?: string | null;
  biomass_type?: string | null;
}): string {
  const type = item.biomass_type?.trim() ?? '';
  const name = item.name?.trim() ?? '';
  if (!name) return type || 'Feedstock';
  if (!type) return name;
  const nameKey = name.toLowerCase();
  const typeKey = type.toLowerCase();
  if (
    nameKey === typeKey ||
    nameKey.startsWith(`${typeKey} `) ||
    nameKey.startsWith(`${typeKey}-`)
  ) {
    return name;
  }
  return `${name} · ${type}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Next unused label for a material. Cotton that already has "cotton - 1"
 * becomes "cotton - 2".
 */
export function nextFeedstockName(type: string, existingNames: string[]): string {
  const material = type.trim();
  const pattern = new RegExp(`^${escapeRegExp(material)}\\s*-\\s*(\\d+)$`, 'i');
  let max = 0;
  for (const existing of existingNames) {
    const match = existing.trim().match(pattern);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${material} - ${max + 1}`;
}
