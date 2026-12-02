import {
  ZONE_DOCS_BUCKET,
  deleteStorageObject,
  extensionFromFile,
  fileNameFromStoragePath,
  uploadStorageObject,
} from "@/lib/privateStorage";

export type ZoneDocType =
  | "contract"
  | "training_cert"
  | "other_document";

export { ZONE_DOCS_BUCKET };

const DOC_FILENAMES: Record<ZoneDocType, string> = {
  contract: "contract",
  training_cert: "training-cert",
  other_document: "other",
};

export function buildZoneDocPath(
  zoneId: string,
  type: ZoneDocType,
  ext: string,
): string {
  return `${zoneId}/documents/${DOC_FILENAMES[type]}.${ext}`;
}

export { fileNameFromStoragePath as fileNameFromZoneDocPath };

export function buildZoneOtherDocPath(
  zoneId: string,
  file: File,
): string {
  const ext = extensionFromFile(file);
  return `${zoneId}/documents/other/${crypto.randomUUID()}.${ext}`;
}

export async function uploadZoneOtherDoc({
  file,
  zoneId,
}: {
  file: File;
  zoneId: string;
}): Promise<string> {
  const path = buildZoneOtherDocPath(zoneId, file);

  await uploadStorageObject(
    ZONE_DOCS_BUCKET,
    path,
    file,
    file.type || "application/octet-stream",
  );

  return path;
}

export async function uploadZoneDoc({
  file,
  zoneId,
  type,
}: {
  file: File;
  zoneId: string;
  type: ZoneDocType;
}): Promise<string> {
  const ext = extensionFromFile(file);
  const path = buildZoneDocPath(zoneId, type, ext);

  await uploadStorageObject(
    ZONE_DOCS_BUCKET,
    path,
    file,
    file.type || "application/octet-stream",
  );

  return path;
}

export async function deleteZoneDoc({
  path,
}: {
  path: string;
}): Promise<void> {
  await deleteStorageObject(ZONE_DOCS_BUCKET, path);
}
