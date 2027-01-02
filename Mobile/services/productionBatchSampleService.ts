import * as FileSystem from "expo-file-system/legacy";
import NetInfo from "@react-native-community/netinfo";
import {
  PRODUCTION_BATCH_SAMPLE_BUCKET,
  productionBatchSampleSteps,
  type FieldPhotoMetadata,
  type ProductionBatchSampleDetail,
  type ProductionBatchSamplePhotoInput,
  type ProductionBatchSampleStep,
  type ProductionBatchSampleSummary,
} from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { generateId } from "../database/sqlHelpers";
import { backendFetch } from "./backendApi";
import { getStoredAuthUser } from "./auth";
import { uploadStorageObject } from "./objectStorage";
import { normalizeImageUri } from "../utils/pyrolysisLocalPhotos";

const PHOTO_DIR = `${FileSystem.documentDirectory}production-batch-samples/`;

export interface LocalProductionBatchPhoto {
  step: ProductionBatchSampleStep;
  uri: string;
  metadata: FieldPhotoMetadata;
  path?: string;
}

export interface LocalProductionBatchSample {
  id: string;
  phase: "collect" | "dispatch";
  productionBatchId: string;
  sampleId: string | null;
  batchCode: string;
  clusterName: string;
  singleSite: boolean;
  collectedAt: string;
  latitude: number;
  longitude: number;
  sampleQrCode: string;
  siteQrCodes: string[];
  photos: LocalProductionBatchPhoto[];
  dispatch: LocalProductionBatchPhoto | null;
  syncStatus: "pending" | "failed";
  syncError: string | null;
}

export async function listProductionBatchSamples(): Promise<ProductionBatchSampleSummary[]> {
  return backendFetch<ProductionBatchSampleSummary[]>("/production-batch-samples");
}

export async function loadProductionBatchSample(productionBatchId: string): Promise<ProductionBatchSampleDetail> {
  return backendFetch<ProductionBatchSampleDetail>(`/production-batch-samples/${productionBatchId}`);
}

export async function listLocalProductionBatchSamples(): Promise<LocalProductionBatchSample[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ payload_json: string; sync_status: string; sync_error: string | null }>(
    "SELECT payload_json, sync_status, sync_error FROM production_batch_samples ORDER BY created_at DESC",
  );
  return rows.flatMap((row) => {
    const parsed = parseLocal(row.payload_json);
    if (!parsed) return [];
    return [{ ...parsed, syncStatus: row.sync_status === "failed" ? "failed" : "pending", syncError: row.sync_error }];
  });
}

export async function saveProductionBatchSample(input: {
  summary: ProductionBatchSampleSummary;
  sampleQrCode: string;
  siteQrCodes: string[];
  photos: Partial<Record<ProductionBatchSampleStep, { uri: string; metadata: FieldPhotoMetadata }>>;
}): Promise<string> {
  const steps = productionBatchSampleSteps(input.summary.single_site);
  const stored: LocalProductionBatchPhoto[] = [];
  for (const step of steps) {
    const photo = input.photos[step.key];
    if (!photo) throw new Error(`Add the photo for ${step.label}.`);
    stored.push({
      step: step.key,
      uri: await persistPhoto(photo.uri, input.summary.production_batch_id, step.key),
      metadata: photo.metadata,
    });
  }
  const samplePhoto = stored.find((photo) => photo.step === "sample") ?? stored[stored.length - 1];
  const record: LocalProductionBatchSample = {
    id: generateId(),
    phase: "collect",
    productionBatchId: input.summary.production_batch_id,
    sampleId: null,
    batchCode: input.summary.batch_code,
    clusterName: input.summary.cluster_name,
    singleSite: input.summary.single_site,
    collectedAt: samplePhoto.metadata.captured_at,
    latitude: samplePhoto.metadata.latitude,
    longitude: samplePhoto.metadata.longitude,
    sampleQrCode: input.sampleQrCode.trim(),
    siteQrCodes: input.siteQrCodes.map((code) => code.trim()),
    photos: stored,
    dispatch: null,
    syncStatus: "pending",
    syncError: null,
  };
  await writeLocal(record);
  const result = await syncProductionBatchSample(record.productionBatchId);
  return result.message;
}

export async function saveProductionBatchDispatch(input: {
  summary: ProductionBatchSampleSummary;
  photo: { uri: string; metadata: FieldPhotoMetadata };
}): Promise<string> {
  if (!input.summary.sample_id) throw new Error("Collect the production batch sample first.");
  const record: LocalProductionBatchSample = {
    id: generateId(),
    phase: "dispatch",
    productionBatchId: input.summary.production_batch_id,
    sampleId: input.summary.sample_id,
    batchCode: input.summary.batch_code,
    clusterName: input.summary.cluster_name,
    singleSite: input.summary.single_site,
    collectedAt: input.photo.metadata.captured_at,
    latitude: input.photo.metadata.latitude,
    longitude: input.photo.metadata.longitude,
    sampleQrCode: input.summary.sample_qr_code ?? "",
    siteQrCodes: [],
    photos: [],
    dispatch: {
      step: "stored",
      uri: await persistPhoto(input.photo.uri, input.summary.production_batch_id, "dispatch"),
      metadata: input.photo.metadata,
    },
    syncStatus: "pending",
    syncError: null,
  };
  await writeLocal(record);
  const result = await syncProductionBatchSample(record.productionBatchId);
  return result.message;
}

export async function retryProductionBatchSample(productionBatchId: string): Promise<string> {
  const result = await syncProductionBatchSample(productionBatchId);
  return result.message;
}

export async function discardProductionBatchSample(productionBatchId: string): Promise<void> {
  const current = await readLocal(productionBatchId);
  const db = await getDb();
  await db.runAsync("DELETE FROM production_batch_samples WHERE production_batch_id = ?", [productionBatchId]);
  if (!current) return;
  const photos = [...current.photos, ...(current.dispatch ? [current.dispatch] : [])];
  await Promise.all(photos.map((photo) => FileSystem.deleteAsync(photo.uri, { idempotent: true })));
}

export async function syncPendingProductionBatchSamples(): Promise<{ synced: number; failed: number }> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ production_batch_id: string }>(
    "SELECT production_batch_id FROM production_batch_samples WHERE sync_status IN ('pending', 'failed')",
  );
  const results = await Promise.all(
    rows.map((row) => syncProductionBatchSample(row.production_batch_id).catch(() => null)),
  );
  let synced = 0;
  let failed = 0;
  for (const result of results) {
    if (!result) {
      failed += 1;
      continue;
    }
    if (result.uploaded) synced += 1;
    else if (result.failed) failed += 1;
  }
  return { synced, failed };
}

async function syncProductionBatchSample(
  productionBatchId: string,
): Promise<{ uploaded: boolean; failed: boolean; message: string }> {
  const current = await readLocal(productionBatchId);
  if (!current) throw new Error("That sample is not on this phone.");
  const net = await NetInfo.fetch();
  if (net.isConnected === false) {
    await mark(current, "pending", null);
    return { uploaded: false, failed: false, message: "Saved on this phone. It will upload when there is a connection." };
  }
  try {
    const user = await getStoredAuthUser();
    if (!user) throw new Error("You must be signed in.");
    if (current.phase === "collect") {
      const photos = await uploadPhotos(user.id, current);
      const saved = await backendFetch<ProductionBatchSampleDetail>("/production-batch-samples", {
        method: "POST",
        body: JSON.stringify({
          production_batch_id: current.productionBatchId,
          collected_at: current.collectedAt,
          latitude: current.latitude,
          longitude: current.longitude,
          sample_qr_code: current.sampleQrCode,
          site_qr_codes: current.siteQrCodes ?? [],
          photos,
        }),
      });
      if (current.dispatch && saved.sample?.id) {
        await postDispatch(user.id, saved.sample.id, current.dispatch);
      }
    } else if (current.dispatch && current.sampleId) {
      await postDispatch(user.id, current.sampleId, current.dispatch);
    }
    await discardProductionBatchSample(productionBatchId);
    return { uploaded: true, failed: false, message: "Synced" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The sample could not be uploaded.";
    if (message.includes("already has a production batch sample") || message.includes("already been sent")) {
      await discardProductionBatchSample(productionBatchId);
      return { uploaded: true, failed: false, message: "Synced" };
    }
    const offline = /Network request failed|No internet connection|still waking up/.test(message);
    await mark(current, offline ? "pending" : "failed", offline ? null : message);
    return {
      uploaded: false,
      failed: !offline,
      message: offline ? "Saved on this phone. It will upload when there is a connection." : message,
    };
  }
}

async function uploadPhotos(
  userId: string,
  current: LocalProductionBatchSample,
): Promise<ProductionBatchSamplePhotoInput[]> {
  const uploadedPhotos = await Promise.all(
    current.photos.map(async (photo) => {
      const path = photo.path ?? `${userId}/${current.id}/${photo.step}.jpg`;
      if (!photo.path) {
        await uploadStorageObject(PRODUCTION_BATCH_SAMPLE_BUCKET, path, photo.uri, "image/jpeg");
      }
      return { next: { ...photo, path }, input: photoInput(photo, path) };
    }),
  );
  const photos = uploadedPhotos.map((photo) => photo.input);
  const nextPhotos = uploadedPhotos.map((photo) => photo.next);
  await writeLocal({ ...current, photos: nextPhotos });
  return photos;
}

async function postDispatch(userId: string, sampleId: string, photo: LocalProductionBatchPhoto): Promise<void> {
  const path = photo.path ?? `${userId}/${sampleId}/dispatch.jpg`;
  if (!photo.path) {
    await uploadStorageObject(PRODUCTION_BATCH_SAMPLE_BUCKET, path, photo.uri, "image/jpeg");
  }
  await backendFetch(`/production-batch-samples/${sampleId}/dispatch`, {
    method: "POST",
    body: JSON.stringify({
      proof: {
        path,
        file_name: "dispatch.jpg",
        content_type: "image/jpeg",
        captured_at: photo.metadata.captured_at,
        latitude: photo.metadata.latitude,
        longitude: photo.metadata.longitude,
      },
    }),
  });
}

function photoInput(photo: LocalProductionBatchPhoto, path: string): ProductionBatchSamplePhotoInput {
  return {
    step: photo.step,
    path,
    file_name: `${photo.step}.jpg`,
    content_type: "image/jpeg",
    captured_at: photo.metadata.captured_at,
    latitude: photo.metadata.latitude,
    longitude: photo.metadata.longitude,
    address: photo.metadata.address ?? null,
  };
}

async function mark(
  record: LocalProductionBatchSample,
  syncStatus: "pending" | "failed",
  syncError: string | null,
): Promise<void> {
  await writeLocal({ ...record, syncStatus, syncError });
}

async function writeLocal(record: LocalProductionBatchSample): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  await db.runAsync("DELETE FROM production_batch_samples WHERE production_batch_id = ?", [record.productionBatchId]);
  await db.runAsync(
    `INSERT INTO production_batch_samples
      (id, production_batch_id, payload_json, sync_status, sync_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [record.id, record.productionBatchId, JSON.stringify(record), record.syncStatus, record.syncError, now, now],
  );
}

async function readLocal(productionBatchId: string): Promise<LocalProductionBatchSample | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ payload_json: string; sync_status: string; sync_error: string | null }>(
    "SELECT payload_json, sync_status, sync_error FROM production_batch_samples WHERE production_batch_id = ?",
    [productionBatchId],
  );
  if (!row) return null;
  const parsed = parseLocal(row.payload_json);
  if (!parsed) return null;
  return { ...parsed, syncStatus: row.sync_status === "failed" ? "failed" : "pending", syncError: row.sync_error };
}

function parseLocal(payload: string): LocalProductionBatchSample | null {
  try {
    const value = JSON.parse(payload) as LocalProductionBatchSample;
    if (!value?.productionBatchId) return null;
    return { ...value, siteQrCodes: Array.isArray(value.siteQrCodes) ? value.siteQrCodes : [] };
  } catch {
    return null;
  }
}

async function persistPhoto(localUri: string, productionBatchId: string, step: string): Promise<string> {
  const normalized = normalizeImageUri(localUri);
  if (!normalized) throw new Error("Invalid photo path.");
  const directory = `${PHOTO_DIR}${productionBatchId}/`;
  if (normalized.startsWith(directory)) return normalized;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const destination = `${directory}${step}.jpg`;
  await FileSystem.deleteAsync(destination, { idempotent: true });
  await FileSystem.copyAsync({ from: normalized, to: destination });
  return destination;
}
