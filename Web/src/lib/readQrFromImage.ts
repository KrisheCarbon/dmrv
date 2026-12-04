import { normalizeSampleQrCode } from "@krishecarbon/shared";

type DetectedBarcode = { rawValue?: string };

type BarcodeDetectorLike = {
  detect: (source: ImageBitmap) => Promise<DetectedBarcode[]>;
};

/**
 * Reads a QR from a photo in browsers that provide BarcodeDetector.
 * Returns null when the photo has no readable code.
 */
export async function readQrFromImage(file: Blob): Promise<string | null> {
  const Detector = (
    window as Window & {
      BarcodeDetector?: new (options: { formats: string[] }) => BarcodeDetectorLike;
    }
  ).BarcodeDetector;
  if (!Detector) return null;
  const detector = new Detector({ formats: ["qr_code"] });
  const bitmap = await createImageBitmap(file);
  try {
    const codes = await detector.detect(bitmap);
    return normalizeSampleQrCode(codes[0]?.rawValue);
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}
