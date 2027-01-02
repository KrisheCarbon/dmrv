import NetInfo from "@react-native-community/netinfo";
import { publicObjectUrl, uploadStorageObject } from "../services/objectStorage";
import { PACKING_BUCKET, buildPackingPhotoPath } from "./packingStorage";

async function uploadOne(
  bagId: string,
  kind: "qr" | "pack" | "weigh",
  localUri: string | null,
  existingUrl: string | null,
): Promise<string | null> {
  if (!localUri) return existingUrl;
  if (localUri.startsWith("http://") || localUri.startsWith("https://")) return localUri;
  if (existingUrl) return existingUrl;
  const net = await NetInfo.fetch();
  if (net.isConnected !== true || net.isInternetReachable === false) {
    throw new Error("Internet required to upload packing photos.");
  }
  const ext = localUri.split(".").pop()?.split("?")[0] || "jpg";
  const path = buildPackingPhotoPath(bagId, kind, ext);
  await uploadStorageObject(
    PACKING_BUCKET,
    path,
    localUri,
    ext === "png" ? "image/png" : "image/jpeg",
  );
  return publicObjectUrl(PACKING_BUCKET, path);
}

export async function uploadPackedBagPhotos(bag: {
  id: string;
  qrPhotoLocalUri: string | null;
  qrPhotoUrl: string | null;
  packPhotoLocalUri: string | null;
  packPhotoUrl: string | null;
  weighPhotoLocalUri: string | null;
  weighPhotoUrl: string | null;
}) {
  const [qr, pack, weigh] = await Promise.all([
    uploadOne(bag.id, "qr", bag.qrPhotoLocalUri, bag.qrPhotoUrl),
    uploadOne(bag.id, "pack", bag.packPhotoLocalUri, bag.packPhotoUrl),
    uploadOne(bag.id, "weigh", bag.weighPhotoLocalUri, bag.weighPhotoUrl),
  ]);
  return { qrPhotoUrl: qr, packPhotoUrl: pack, weighPhotoUrl: weigh };
}
