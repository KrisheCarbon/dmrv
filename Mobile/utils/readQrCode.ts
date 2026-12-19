import { File } from "expo-file-system";
import * as ImageManipulator from "expo-image-manipulator";
import { decode } from "jpeg-js";
import jsQR from "jsqr";
import { normalizeSampleQrCode } from "@krishecarbon/shared";

/**
 * Reads the QR in a camera photo. Tries the centre of the frame first, where
 * the sticker usually sits, then the full photo at two sizes.
 */
export async function readQrCodeFromPhoto(uri: string): Promise<string | null> {
  const attempts: Array<() => Promise<string | null>> = [
    () => decodeCropped(uri, 0.7),
    () => decodeAtWidth(uri, 1200),
    () => decodeAtWidth(uri, 1800),
    () => decodeOriginal(uri),
  ];
  for (const attempt of attempts) {
    try {
      const value = await attempt();
      if (value) return value;
    } catch {
      // The next attempt is the retry.
    }
  }
  return null;
}

async function decodeCropped(uri: string, keep: number): Promise<string | null> {
  const probe = await ImageManipulator.manipulateAsync(uri, [], {
    compress: 1,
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
  return decodeJpeg(cropped.uri);
}

async function decodeAtWidth(uri: string, width: number): Promise<string | null> {
  const resized = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width } }],
    { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG },
  );
  return decodeJpeg(resized.uri);
}

async function decodeOriginal(uri: string): Promise<string | null> {
  return decodeJpeg(uri);
}

async function decodeJpeg(uri: string): Promise<string | null> {
  const decoded = decode(await new File(uri).bytes(), {
    useTArray: true,
    formatAsRGBA: true,
  });
  const pixels =
    decoded.data instanceof Uint8ClampedArray
      ? decoded.data
      : new Uint8ClampedArray(decoded.data);
  const result = jsQR(pixels, decoded.width, decoded.height, {
    inversionAttempts: "attemptBoth",
  });
  return normalizeSampleQrCode(result?.data);
}
