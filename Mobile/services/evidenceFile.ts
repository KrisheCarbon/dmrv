import { File } from "expo-file-system";
import * as Crypto from "expo-crypto";
import { embedEvidence, type FieldPhotoMetadata } from "@krishecarbon/shared";

function sha256Hex(digest: ArrayBuffer): string {
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Writes the capture time and GPS into the file, then hashes those bytes.
 * The hash is returned on the metadata. It is not written into the file,
 * so hashing the stored file again produces the same value.
 */
export async function stampEvidenceFile(
  uri: string,
  metadata: FieldPhotoMetadata,
): Promise<{ uri: string; metadata: FieldPhotoMetadata }> {
  const file = new File(uri);
  const embedded = embedEvidence(await file.bytes(), {
    capturedAt: metadata.captured_at,
    latitude: metadata.latitude,
    longitude: metadata.longitude,
  });
  const bytes = new Uint8Array(embedded.byteLength);
  bytes.set(embedded);
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes);
  file.write(bytes);
  return {
    uri: file.uri,
    metadata: { ...metadata, sha256: sha256Hex(digest) },
  };
}
