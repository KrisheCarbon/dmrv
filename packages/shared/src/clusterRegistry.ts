export const CLUSTER_REGISTRIES = ["csi", "rainbow", "both"] as const;

export type ClusterRegistry = (typeof CLUSTER_REGISTRIES)[number];

/** New clusters must pick CSI or Rainbow. "both" is legacy-only. */
export const ASSIGNABLE_CLUSTER_REGISTRIES = ["csi", "rainbow"] as const;

export type AssignableClusterRegistry =
  (typeof ASSIGNABLE_CLUSTER_REGISTRIES)[number];

export const PYROLYSIS_PROTOCOLS = ["csi", "rainbow"] as const;

export type PyrolysisProtocol = (typeof PYROLYSIS_PROTOCOLS)[number];

export function isClusterRegistry(value: unknown): value is ClusterRegistry {
  return (
    typeof value === "string" &&
    (CLUSTER_REGISTRIES as readonly string[]).includes(value)
  );
}

export function isAssignableClusterRegistry(
  value: unknown,
): value is AssignableClusterRegistry {
  return (
    typeof value === "string" &&
    (ASSIGNABLE_CLUSTER_REGISTRIES as readonly string[]).includes(value)
  );
}

export function pyrolysisProtocolForRegistry(
  registry?: string | null,
): PyrolysisProtocol {
  if (registry === "rainbow" || registry === "both") return "rainbow";
  return "csi";
}

export function clusterRegistryLabel(registry?: string | null): string {
  if (registry === "csi") return "CSI";
  if (registry === "rainbow") return "Rainbow";
  if (registry === "both") return "CSI + Rainbow";
  return "CSI";
}
