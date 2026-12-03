import { storageRefFromValue, storedObjectUrl } from "@krishecarbon/shared";
import { ensureCognitoIdToken } from "@/lib/cognitoSession";
import { getBackendUrl } from "@/lib/env";
import { signStorageUrl } from "@/lib/signStorageUrl";

export const ZONE_DOCS_BUCKET = "biochar-producers";
export const PARTNER_DOCS_BUCKET = "partners";
export const FEEDSTOCK_DOCS_BUCKET = "feedstocks";

export const ORGANIZATION_DOCUMENT_ACCEPT =
  "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif";

export const ORGANIZATION_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

export function storagePathFromValue(
  value: string,
  defaultBucket?: string,
): { bucket: string; path: string } | null {
  return storageRefFromValue(value, defaultBucket);
}

async function storageApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await ensureCognitoIdToken();
  if (!token) {
    throw new Error("You must be signed in.");
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${getBackendUrl()}${path}`, { ...init, headers });
  const text = await response.text();
  const body = text ? (JSON.parse(text) as { message?: string }) : null;
  if (!response.ok) {
    throw new Error(body?.message || "The file could not be saved.");
  }
  return body as T;
}

export async function uploadStorageObject(
  bucket: string,
  path: string,
  body: Blob,
  contentType: string,
): Promise<void> {
  const { uploadUrl } = await storageApi<{ uploadUrl: string }>("/storage/upload-url", {
    method: "POST",
    body: JSON.stringify({ bucket, path, contentType }),
  });
  const saved = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
  });
  if (!saved.ok) {
    throw new Error("The file could not be saved.");
  }
}

export function publicObjectUrl(bucket: string, path: string): string {
  return storedObjectUrl(bucket, path);
}

/**
 * A link the browser can open as-is. Stored-file references, including the
 * storage.krishecarbon.com form and older stored-file links, are private and
 * still have to be signed.
 */
function openableFileUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  if (trimmed.includes("/storage/v1/object/")) return null;
  if (trimmed.includes("://storage.krishecarbon.com/")) return null;
  return trimmed;
}

function storedFileRef(bucket: string, pathOrValue: string) {
  try {
    return storagePathFromValue(pathOrValue, bucket);
  } catch (error) {
    console.error("Failed to read stored file:", error);
    return null;
  }
}

/** Same-origin image address. The server signs the private file and redirects. */
export function storedImageHref(bucket: string, pathOrValue: string): string | null {
  const trimmed = pathOrValue.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("blob:") || trimmed.startsWith("data:")) return trimmed;

  const ref = storedFileRef(bucket, trimmed);
  if (!ref) return openableFileUrl(trimmed);

  const params = new URLSearchParams({ bucket: ref.bucket, value: trimmed });
  return `/api/stored-image?${params.toString()}`;
}

export async function createSignedStorageUrl(
  bucket: string,
  pathOrValue: string,
  expiresInSeconds = 300,
): Promise<string | null> {
  const ref = storedFileRef(bucket, pathOrValue);
  if (ref) {
    try {
      return await signStorageUrl(ref.bucket, ref.path, expiresInSeconds);
    } catch (error) {
      console.error("Failed to create signed URL:", error);
      return null;
    }
  }

  return openableFileUrl(pathOrValue);
}

export async function deleteStorageObject(
  bucket: string,
  pathOrValue: string,
): Promise<void> {
  const ref = storagePathFromValue(pathOrValue, bucket);
  if (!ref) return;

  await storageApi("/storage/delete", {
    method: "POST",
    body: JSON.stringify({ bucket: ref.bucket, path: ref.path }),
  });
}

export function fileNameFromStoragePath(path: string) {
  const segment = path.split("/").pop() ?? "document";
  return decodeURIComponent(segment.split("?")[0] ?? segment);
}

export function extensionFromFile(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  if (fromName && fromName.length <= 10) return fromName;

  switch (file.type) {
    case "application/pdf":
      return "pdf";
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "image/heif":
      return "heif";
    default:
      return "bin";
  }
}
