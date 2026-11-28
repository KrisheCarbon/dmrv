export const HARDWARE_PORTS = ["T1", "T2", "T3", "T4"] as const;

export type HardwarePort = (typeof HARDWARE_PORTS)[number];

const TEMPERATURE_MIN = -40;
const TEMPERATURE_MAX = 1300;

export interface PortReading {
  raw: string | null;
  celsius: number | null;
  outOfRange: boolean;
  usedSingleTemperature: boolean;
}

export function flattenPayload(
  payload: Record<string, unknown> | null | undefined,
  prefix = "",
): Record<string, string> {
  const flat: Record<string, string> = {};
  if (!payload) return flat;
  for (const [key, value] of Object.entries(payload)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(flat, flattenPayload(value as Record<string, unknown>, name));
    } else if (value != null && typeof value !== "object") {
      flat[name] = String(value);
    }
  }
  return flat;
}

function bareKey(key: string) {
  return (key.split(".").pop() ?? key).toLowerCase();
}

function matchesPort(key: string, port: HardwarePort) {
  const bare = bareKey(key);
  const wanted = port.toLowerCase();
  return bare === wanted || bare === `${wanted}_c` || bare.endsWith(`_${wanted}`);
}

function isSingleTemperature(key: string) {
  const bare = bareKey(key);
  return bare === "temperature" || bare === "temperature_c" || bare === "temp" || bare === "temp_c";
}

function asCelsius(raw: string): { celsius: number | null; outOfRange: boolean } {
  const number = Number(raw.trim());
  if (!Number.isFinite(number)) return { celsius: null, outOfRange: false };
  if (number < TEMPERATURE_MIN || number > TEMPERATURE_MAX) {
    return { celsius: null, outOfRange: true };
  }
  return { celsius: number, outOfRange: false };
}

export function payloadHasPortFields(payload: Record<string, unknown> | null | undefined) {
  const flat = flattenPayload(payload);
  return HARDWARE_PORTS.some((port) =>
    Object.keys(flat).some((key) => matchesPort(key, port)),
  );
}

export function readPort(
  payload: Record<string, unknown> | null | undefined,
  port: HardwarePort,
  allowSingleTemperature: boolean,
): PortReading {
  const flat = flattenPayload(payload);
  const portKey = Object.keys(flat).find((key) => matchesPort(key, port));
  if (portKey) {
    const parsed = asCelsius(flat[portKey]);
    return {
      raw: flat[portKey],
      celsius: parsed.celsius,
      outOfRange: parsed.outOfRange,
      usedSingleTemperature: false,
    };
  }
  if (allowSingleTemperature) {
    const temperatureKey = Object.keys(flat).find((key) => isSingleTemperature(key));
    if (temperatureKey) {
      const parsed = asCelsius(flat[temperatureKey]);
      return {
        raw: flat[temperatureKey],
        celsius: parsed.celsius,
        outOfRange: parsed.outOfRange,
        usedSingleTemperature: true,
      };
    }
  }
  return { raw: null, celsius: null, outOfRange: false, usedSingleTemperature: false };
}
