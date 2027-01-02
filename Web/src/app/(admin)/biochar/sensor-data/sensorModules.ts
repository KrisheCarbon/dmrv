import {
  hardwareImei,
  hardwarePortFromKilnPortId,
  resolveHardwareImei,
} from "../production/productionHardware";
import type { LiveSensor } from "./liveActions";
import type { KontikkiDetail } from "@/types";

export interface SensorModuleKontikki {
  code: string;
  portId: string | null;
}

export interface SensorModule {
  imei: string;
  live: boolean;
  first_at: string;
  last_at: string;
  reading_count: number;
  deviceIds: string[];
  primaryDeviceId: string;
  latest_payload: Record<string, unknown> | null;
  kontikkis: SensorModuleKontikki[];
}

function earlier(a: string, b: string) {
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

function later(a: string, b: string) {
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

function kontikkisForImei(imei: string, kontikkis: KontikkiDetail[]): SensorModuleKontikki[] {
  const attached: SensorModuleKontikki[] = [];
  for (const kiln of kontikkis) {
    const kilnImei = resolveHardwareImei(kiln.module_id) ?? hardwareImei(kiln.module_id ?? "");
    if (kilnImei !== imei) continue;
    const code = kiln.kontikki_code?.trim();
    if (!code) continue;
    const port = hardwarePortFromKilnPortId(kiln.port_id);
    const portId = port ? port.slice(1) : null;
    if (attached.some((item) => item.code === code && item.portId === portId)) continue;
    attached.push({ code, portId });
  }
  return attached.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
}

/** One row per IMEI. Kiln-name aliases and duplicate device ids collapse into that module. */
export function groupSensorModules(
  sensors: LiveSensor[],
  kontikkis: KontikkiDetail[],
): SensorModule[] {
  const byImei = new Map<string, SensorModule>();
  const counts = new Map<string, number>();

  for (const sensor of sensors) {
    const imei = resolveHardwareImei(sensor.device_id, sensor.latest_payload);
    if (!imei) continue;
    const deviceId = sensor.device_id?.trim() || imei;
    counts.set(deviceId, sensor.reading_count);
    const current = byImei.get(imei);
    if (!current) {
      byImei.set(imei, {
        imei,
        live: sensor.live,
        first_at: sensor.first_at,
        last_at: sensor.last_at,
        reading_count: sensor.reading_count,
        deviceIds: [deviceId],
        primaryDeviceId: deviceId,
        latest_payload: sensor.latest_payload,
        kontikkis: [],
      });
      continue;
    }
    if (!current.deviceIds.some((id) => id.toLowerCase() === deviceId.toLowerCase())) {
      current.deviceIds.push(deviceId);
    }
    current.live = current.live || sensor.live;
    current.first_at = earlier(current.first_at, sensor.first_at);
    const newer = Date.parse(sensor.last_at) >= Date.parse(current.last_at);
    current.last_at = later(current.last_at, sensor.last_at);
    current.reading_count += sensor.reading_count;
    if (sensor.reading_count > (counts.get(current.primaryDeviceId) ?? 0)) {
      current.primaryDeviceId = deviceId;
    }
    if (newer) current.latest_payload = sensor.latest_payload ?? current.latest_payload;
  }

  return [...byImei.values()]
    .map((module) => ({
      ...module,
      deviceIds: [
        module.primaryDeviceId,
        ...module.deviceIds.filter((id) => id !== module.primaryDeviceId),
      ],
      kontikkis: kontikkisForImei(module.imei, kontikkis),
    }))
    .sort((a, b) => a.imei.localeCompare(b.imei, "en", { numeric: true }));
}
