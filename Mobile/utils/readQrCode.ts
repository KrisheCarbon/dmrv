import { File } from "expo-file-system";
import * as ImageManipulator from "expo-image-manipulator";
import { decode } from "jpeg-js";
import jsQR from "jsqr";
import { normalizeSampleQrCode } from "@krishecarbon/shared";

/**
 * Reads the QR in a camera photo. Tries a tighter crop of the frame first,
 * then a wider one, so a sticker that does not fill the photo still reads.
 */
export async function readQrCodeFromPhoto(uri: string): Promise<string | null> {
  for (const width of [900, 1600]) {
    try {
      const value = await decodeAtWidth(uri, width);
      if (value) return value;
    } catch {
      // The next size is the retry.
    }
  }
  return null;
}

async function decodeAtWidth(uri: string, width: number): Promise<string | null> {
  const resized = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width } }],
    { compress: 0.92, format: ImageManipulator.SaveFormat.JPEG },
  );
  const decoded = decode(await new File(resized.uri).bytes(), {
    useTArray: true,
    formatAsRGBA: true,
  });
  const pixels = new Uint8ClampedArray(
    decoded.data.buffer,
    decoded.data.byteOffset,
    decoded.data.byteLength,
  );
  const result = jsQR(pixels, decoded.width, decoded.height, {
    inversionAttempts: "attemptBoth",
  });
  return normalizeSampleQrCode(result?.data);
}
