import { requireOptionalNativeModule } from "expo";

/**
 * True when this installed app includes the Expo camera native module.
 * Older APKs do not, so Scan QR must keep the photo fallback there.
 */
export function isLiveQrScannerAvailable(): boolean {
  try {
    return requireOptionalNativeModule("ExpoCamera") != null;
  } catch {
    return false;
  }
}
