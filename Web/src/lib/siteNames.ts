/** Join site names the way the portal lists Mokla, Ananthpura inside a zone. */
export function formatSiteNames(
  sites: Array<{ site_name?: string | null } | null | undefined> | null | undefined,
): string {
  const names = (sites ?? [])
    .map((site) => site?.site_name?.trim())
    .filter((name): name is string => Boolean(name));
  return names.length > 0 ? names.join(", ") : "—";
}

export function siteNameFromJoin(
  site:
    | { site_name?: string | null }
    | { site_name?: string | null }[]
    | null
    | undefined,
): string {
  const row = Array.isArray(site) ? site[0] : site;
  return row?.site_name?.trim() || "—";
}
