export const ZONE_REGISTRIES = ["csi", "rainbow", "both"] as const;

export type ZoneRegistry = (typeof ZONE_REGISTRIES)[number];

/** New zones must pick CSI or Rainbow. "both" is legacy-only. */
export const ASSIGNABLE_ZONE_REGISTRIES = ["csi", "rainbow"] as const;

export type AssignableZoneRegistry =
  (typeof ASSIGNABLE_ZONE_REGISTRIES)[number];

export const PYROLYSIS_PROTOCOLS = ["csi", "rainbow"] as const;

export type PyrolysisProtocol = (typeof PYROLYSIS_PROTOCOLS)[number];

export function isZoneRegistry(value: unknown): value is ZoneRegistry {
  return (
    typeof value === "string" &&
    (ZONE_REGISTRIES as readonly string[]).includes(value)
  );
}

export function isAssignableZoneRegistry(
  value: unknown,
): value is AssignableZoneRegistry {
  return (
    typeof value === "string" &&
    (ASSIGNABLE_ZONE_REGISTRIES as readonly string[]).includes(value)
  );
}

export function pyrolysisProtocolForRegistry(
  registry?: string | null,
): PyrolysisProtocol {
  if (registry === "rainbow" || registry === "both") return "rainbow";
  return "csi";
}

export function zoneRegistryLabel(registry?: string | null): string {
  if (registry === "csi") return "CSI";
  if (registry === "rainbow") return "Rainbow";
  if (registry === "both") return "CSI + Rainbow";
  return "CSI";
}
