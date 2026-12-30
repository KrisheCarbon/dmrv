export const SENSOR_NAMES_KEY = "krishe-sensor-names";

export const EMPTY_SENSOR_NAMES: Record<string, string> = {};

export function parseSensorNames(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const names: Record<string, string> = {};
  for (const [imei, name] of Object.entries(value as Record<string, unknown>)) {
    if (typeof name !== "string") continue;
    const trimmed = name.trim();
    if (!imei.trim() || !trimmed) continue;
    names[imei.trim()] = trimmed;
  }
  return names;
}

export function sensorDisplayName(imei: string, names: Record<string, string>) {
  return names[imei]?.trim() || "";
}
