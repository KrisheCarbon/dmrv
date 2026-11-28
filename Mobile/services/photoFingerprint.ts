import { File } from "expo-file-system";
import * as ImageManipulator from "expo-image-manipulator";
import { decode } from "jpeg-js";
import { DHASH_HEIGHT, DHASH_WIDTH, differenceHashFromLuma } from "@krishecarbon/shared";

/** Difference hash of the camera JPEG, before the watermark bar is drawn. */
export async function differenceHashOfPhoto(uri: string): Promise<string> {
  const tiny = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width: DHASH_WIDTH, height: DHASH_HEIGHT } }],
    { compress: 1, format: ImageManipulator.SaveFormat.JPEG },
  );
  const decoded = decode(await new File(tiny.uri).bytes(), {
    useTArray: true,
    formatAsRGBA: true,
  });
  if (decoded.width !== DHASH_WIDTH || decoded.height !== DHASH_HEIGHT) {
    throw new Error("Difference hash image is the wrong size.");
  }

  const luma = new Uint8Array(DHASH_WIDTH * DHASH_HEIGHT);
  for (let i = 0; i < luma.length; i += 1) {
    const offset = i * 4;
    const red = decoded.data[offset] ?? 0;
    const green = decoded.data[offset + 1] ?? 0;
    const blue = decoded.data[offset + 2] ?? 0;
    luma[i] = Math.round(0.299 * red + 0.587 * green + 0.114 * blue);
  }
  return differenceHashFromLuma(luma);
}
