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

/** Prefer the kiln's assigned site; if none is set, list the sites inside its cluster. */
export function siteNameForKontikki(row: {
  cluster_site?:
    | { site_name?: string | null }
    | { site_name?: string | null }[]
    | null;
  cluster?:
    | {
        cluster_sites?: Array<{ site_name?: string | null } | null | undefined> | null;
      }
    | {
        cluster_sites?: Array<{ site_name?: string | null } | null | undefined> | null;
      }[]
    | null;
}): string {
  const assigned = siteNameFromJoin(row.cluster_site);
  if (assigned !== "—") return assigned;
  const cluster = Array.isArray(row.cluster) ? row.cluster[0] : row.cluster;
  return formatSiteNames(cluster?.cluster_sites);
}
