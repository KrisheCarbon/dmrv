import { decode as decodeBase64 } from "base64-arraybuffer";
import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import * as ImageManipulator from "expo-image-manipulator";
import { decode } from "jpeg-js";
import jsQR from "jsqr";
import { normalizeSampleQrCode } from "@krishecarbon/shared";
import { isLiveQrScannerAvailable } from "./liveQrScanner";

const NATIVE_SCAN_TIMEOUT_MS = 4000;
const PHOTO_READ_TIMEOUT_MS = 8000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

async function readQrWithExpoCamera(uri: string): Promise<string | null> {
  if (!isLiveQrScannerAvailable()) return null;
  try {
    const { scanFromURLAsync } = require("expo-camera") as typeof import("expo-camera");
    const results = await scanFromURLAsync(uri, ["qr"]);
    for (const result of results) {
      const code = normalizeSampleQrCode(result.data);
      if (code) return code;
    }
  } catch {
    // Older APKs and unreadable photos fall through to the JPEG decoder.
  }
  return null;
}

/**
 * Reads a sample sticker from a camera photo. Native scan is tried first,
 * then resized copies. The original full-resolution JPEG is not decoded in
 * JavaScript, because that can freeze the phone after the shutter.
 */
export async function readQrCodeFromPhoto(
  uri: string,
  _base64?: string | null,
): Promise<string | null> {
  return withTimeout(readQrCodeFromPhotoNow(uri), PHOTO_READ_TIMEOUT_MS);
}

async function readQrCodeFromPhotoNow(uri: string): Promise<string | null> {
  const native = await withTimeout(readQrWithExpoCamera(uri), NATIVE_SCAN_TIMEOUT_MS);
  if (native) return native;

  const localUri = await copyForDecode(uri);
  const attempts: Array<() => Promise<string | null>> = [
    () => decodeAtWidth(localUri, 1400),
    () => decodeCropped(localUri, 0.72),
    () => decodeAtWidth(localUri, 900),
    () => decodeAtWidth(localUri, 1800),
  ];
  for (const attempt of attempts) {
    try {
      const value = await attempt();
      if (value) return value;
    } catch {
      // The next size is the retry.
    }
  }
  return null;
}

async function copyForDecode(uri: string): Promise<string> {
  const cache = FileSystem.cacheDirectory;
  if (!cache) return uri;
  const destination = `${cache}qr-scan-${Date.now()}.jpg`;
  try {
    await FileSystem.copyAsync({ from: uri, to: destination });
    return destination;
  } catch {
    return uri;
  }
}

function base64ToBytes(value: string | null | undefined): Uint8Array | null {
  const cleaned = value?.replace(/\s/g, "");
  if (!cleaned) return null;
  try {
    return new Uint8Array(decodeBase64(cleaned));
  } catch {
    return null;
  }
}

async function readPhotoBytes(uri: string): Promise<Uint8Array | null> {
  try {
    const bytes = await new File(uri).bytes();
    if (bytes && bytes.length > 20) return bytes;
  } catch {
    // Fall through to the legacy file reader.
  }
  try {
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return base64ToBytes(base64);
  } catch {
    return null;
  }
}

async function decodeCropped(uri: string, keep: number): Promise<string | null> {
  const probe = await ImageManipulator.manipulateAsync(uri, [], {
    compress: 0.92,
    format: ImageManipulator.SaveFormat.JPEG,
  });
  const width = probe.width ?? 0;
  const height = probe.height ?? 0;
  if (width < 40 || height < 40) return decodeAtWidth(uri, 1200);
  const cropWidth = Math.max(40, Math.round(width * keep));
  const cropHeight = Math.max(40, Math.round(height * keep));
  const cropped = await ImageManipulator.manipulateAsync(
    uri,
    [
      {
        crop: {
          originX: Math.round((width - cropWidth) / 2),
          originY: Math.round((height - cropHeight) / 2),
          width: cropWidth,
          height: cropHeight,
        },
      },
      { resize: { width: Math.min(1400, cropWidth) } },
    ],
    { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG },
  );
  return decodeJpegUri(cropped.uri);
}

async function decodeAtWidth(uri: string, width: number): Promise<string | null> {
  const resized = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width } }],
    { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG },
  );
  return decodeJpegUri(resized.uri);
}

async function decodeJpegUri(uri: string): Promise<string | null> {
  return decodeJpegBytes(await readPhotoBytes(uri));
}

async function decodeJpegBytes(bytes: Uint8Array | null): Promise<string | null> {
  if (!bytes || bytes.length < 20) return null;
  let decoded: { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
  try {
    decoded = decode(bytes, { useTArray: true, formatAsRGBA: true });
  } catch {
    return null;
  }
  const pixels =
    decoded.data instanceof Uint8ClampedArray
      ? decoded.data
      : new Uint8ClampedArray(decoded.data);
  const plain = readPixels(pixels, decoded.width, decoded.height);
  if (plain) return plain;
  return readPixels(thresholdPixels(pixels), decoded.width, decoded.height);
}

function readPixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (width < 21 || height < 21 || pixels.length < width * height * 4) return null;
  const result = jsQR(pixels, width, height, { inversionAttempts: "attemptBoth" });
  return normalizeSampleQrCode(payloadFromQr(result));
}

function thresholdPixels(source: Uint8ClampedArray): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(source);
  for (let index = 0; index < pixels.length; index += 4) {
    const luminance = pixels[index] * 0.3 + pixels[index + 1] * 0.59 + pixels[index + 2] * 0.11;
    const value = luminance < 150 ? 0 : 255;
    pixels[index] = value;
    pixels[index + 1] = value;
    pixels[index + 2] = value;
    pixels[index + 3] = 255;
  }
  return pixels;
}

function payloadFromQr(
  result: { data?: string; binaryData?: number[] | Uint8ClampedArray } | null,
): string | null {
  const text = result?.data?.trim();
  if (text) return text;
  const bytes = result?.binaryData;
  if (!bytes || bytes.length === 0) return null;
  const buffer = bytes instanceof Uint8ClampedArray ? bytes : Uint8Array.from(bytes);
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buffer).trim();
    if (utf8) return utf8;
  } catch {
    // Fall through to a byte-for-byte reading.
  }
  let latin1 = "";
  for (const value of buffer) latin1 += String.fromCharCode(value);
  return latin1.trim() || null;
}
