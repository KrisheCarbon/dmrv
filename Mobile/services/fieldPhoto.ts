import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import { toPostgresJson, type FieldPhotoMetadata, type LocationValue } from "@krishecarbon/shared";
import {
  getLocationForPhotoCapture,
  startLocationCache,
} from "./locationCache";
import { clockSnapshot, getCurrentIST } from "./trustedtime";
import { stampEvidenceFile } from "./evidenceFile";
import { savePhotoToGallery } from "./permissions";
import {
  assertRealLocationFix,
  isUsingMockLocation,
  LocationUnavailableError,
  MockLocationError,
} from "../utils/mockLocation";

export { LocationUnavailableError, MockLocationError };

const APPLICATION_VIDEO_DIR = `${FileSystem.documentDirectory}application-videos/`;

export type CapturedFieldPhoto = {
  uri: string;
  metadata: FieldPhotoMetadata;
};

export type CapturedApplicationVideo = {
  uri: string;
  metadata: FieldPhotoMetadata;
  durationSeconds: number | null;
};

function normalizeMediaUri(uri: string | null | undefined): string | null {
  if (!uri) return null;
  if (
    uri.startsWith("file://") ||
    uri.startsWith("content://") ||
    uri.startsWith("http://") ||
    uri.startsWith("https://")
  ) {
    return uri;
  }
  return `file://${uri}`;
}

async function persistApplicationVideo(localUri: string): Promise<string> {
  const normalized = normalizeMediaUri(localUri);
  if (!normalized) {
    throw new Error("Invalid video path.");
  }

  if (normalized.startsWith(APPLICATION_VIDEO_DIR)) {
    return normalized;
  }

  await FileSystem.makeDirectoryAsync(APPLICATION_VIDEO_DIR, { intermediates: true });

  const ext = normalized.split(".").pop()?.split("?")[0] || "mp4";
  const destination = `${APPLICATION_VIDEO_DIR}video_${Date.now()}.${ext}`;
  await FileSystem.copyAsync({ from: normalized, to: destination });

  return destination;
}

function currentTimestamp(): string {
  try {
    return getCurrentIST();
  } catch {
    return new Date().toISOString();
  }
}

export function formatWatermarkTime(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} IST`;
}

export function formatWatermarkGps(latitude: number, longitude: number): string {
  if (!latitude && !longitude) return "GPS unavailable";
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
}

const LOCATION_WAIT_TIMEOUT_MS = 12000;
const LOCATION_POLL_INTERVAL_MS = 300;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Resolves the device's current location, waiting (polling the location
 * cache / requesting a fresh fix) for up to `LOCATION_WAIT_TIMEOUT_MS`
 * before giving up. This is used so a captured photo's watermark always
 * has a real GPS fix instead of silently falling back to "0,0".
 */
async function locationForCapture(): Promise<LocationValue | null> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== "granted") return null;

  const servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => false);
  if (!servicesEnabled) return null;

  void startLocationCache();

  const deadline = Date.now() + LOCATION_WAIT_TIMEOUT_MS;
  let liveChecked = false;

  const freshFix = Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced,
  })
    .then((position) => {
      liveChecked = true;
      assertRealLocationFix(position);
      return {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
    })
    .catch((err) => {
      liveChecked = true;
      if (err instanceof MockLocationError) throw err;
      return null;
    });

  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const race = await Promise.race([
      freshFix,
      sleep(Math.min(LOCATION_POLL_INTERVAL_MS, Math.max(remaining, 0))).then(
        () => "poll" as const,
      ),
    ]);

    if (race && race !== "poll") {
      return getLocationForPhotoCapture() ?? race;
    }
    if (liveChecked) break;
  }

  if (isUsingMockLocation()) throw new MockLocationError();
  return getLocationForPhotoCapture();
}

/**
 * A fresh high-accuracy fix taken right after the shutter. The shared cache
 * uses balanced accuracy and only moves every 15 m, which is too coarse to
 * tell whether a photo was taken inside a small farm boundary.
 */
async function preciseLocationForCapture(): Promise<
  (LocationValue & { accuracy: number | null }) | null
> {
  const fix = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest }).catch(
      (err) => {
        if (err instanceof MockLocationError) throw err;
        return null;
      },
    ),
    sleep(LOCATION_WAIT_TIMEOUT_MS).then(() => null),
  ]);
  assertRealLocationFix(fix);
  if (!fix) return null;
  return {
    lat: fix.coords.latitude,
    lng: fix.coords.longitude,
    accuracy: fix.coords.accuracy ?? null,
  };
}

export async function captureCameraImage(options?: {
  highQuality?: boolean;
  includeBase64?: boolean;
}): Promise<{
  uri: string;
  exif: Record<string, unknown> | null;
  base64: string | null;
} | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (permission.status !== "granted") {
    throw new Error(
      "Camera permission is required. Open Settings and allow camera access for KC.",
    );
  }

  // Warm up the GPS fix before opening the camera so it's likely ready by
  // the time the user snaps the photo. A fake-GPS rejection is handled
  // again after the shutter, once the caller can show it.
  void locationForCapture().catch(() => undefined);

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    quality: options?.highQuality ? 1 : 0.85,
    base64: options?.includeBase64 ?? false,
    exif: true,
    allowsEditing: false,
  });

  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  return {
    uri: asset.uri,
    exif: asset.exif ? (asset.exif as Record<string, unknown>) : null,
    base64: asset.base64 ?? null,
  };
}

export async function attachFieldPhotoMetadata(
  uri: string,
  options?: {
    preciseLocation?: boolean;
    exif?: Record<string, unknown> | null;
  },
): Promise<CapturedFieldPhoto> {
  const precise = options?.preciseLocation ? await preciseLocationForCapture() : null;
  // Always confirm the live fix. A cached point from before Flying GPS was
  // switched on must not be written onto the photo.
  const location = precise ?? (await locationForCapture());

  if (!location) {
    throw new LocationUnavailableError();
  }

  const capturedAt = currentTimestamp();
  const clock = clockSnapshot();

  const metadata: FieldPhotoMetadata = {
    captured_at: capturedAt,
    latitude: location.lat,
    longitude: location.lng,
    address: location.address ?? null,
    device_time_iso: clock.device_time_iso,
    exif: options?.exif ? toPostgresJson(options.exif) : null,
    accuracy_m: precise?.accuracy ?? null,
    time_source: clock.time_source,
    clock_skew_detected: clock.clock_skew_detected,
    device_clock_offset_ms: clock.device_clock_offset_ms,
  };

  return { uri, metadata };
}

export async function captureFieldPhotoFromCamera(options?: {
  preciseLocation?: boolean;
  highQuality?: boolean;
}): Promise<CapturedFieldPhoto | null> {
  const captured = await captureCameraImage({ highQuality: options?.highQuality });
  if (!captured) return null;
  return attachFieldPhotoMetadata(captured.uri, {
    preciseLocation: options?.preciseLocation,
    exif: captured.exif,
  });
}

export async function captureApplicationVideo(options?: {
  requireLocation?: boolean;
  maxDurationSeconds?: number;
}): Promise<CapturedApplicationVideo | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (permission.status !== "granted") {
    throw new Error(
      "Camera permission is required. Open Settings and allow camera access for KC.",
    );
  }

  await locationForCapture();
  if (isUsingMockLocation()) throw new MockLocationError();

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["videos"],
    quality: 0.85,
    videoMaxDuration: options?.maxDurationSeconds ?? 120,
    allowsEditing: false,
  });

  if (result.canceled || !result.assets[0]) return null;

  const asset = result.assets[0];
  const location = await locationForCapture();
  if (isUsingMockLocation()) throw new MockLocationError();
  if (!location) {
    throw new LocationUnavailableError();
  }
  const capturedAt = currentTimestamp();
  const clock = clockSnapshot();

  const metadata: FieldPhotoMetadata = {
    captured_at: capturedAt,
    latitude: location.lat,
    longitude: location.lng,
    address: location.address ?? null,
    device_time_iso: clock.device_time_iso,
    exif: null,
    time_source: clock.time_source,
    clock_skew_detected: clock.clock_skew_detected,
    device_clock_offset_ms: clock.device_clock_offset_ms,
  };

  const persistedUri = await persistApplicationVideo(asset.uri);
  const stamped = await stampEvidenceFile(persistedUri, metadata);
  void savePhotoToGallery(stamped.uri);
  const durationMs = typeof asset.duration === "number" ? asset.duration : null;
  const durationSeconds =
    durationMs == null ? null : durationMs > 1000 ? Math.round(durationMs / 1000) : Math.round(durationMs);
  return { uri: stamped.uri, metadata: stamped.metadata, durationSeconds };
}
