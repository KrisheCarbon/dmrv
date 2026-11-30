import { getModuleBucket } from "./moduleStorage";

export const PACKING_BUCKET = getModuleBucket("packing");

export function buildPackingPhotoPath(
  bagId: string,
  kind: "qr" | "pack" | "weigh",
  ext = "jpg",
): string {
  return `bags/${bagId}/${kind}.${ext}`;
}
