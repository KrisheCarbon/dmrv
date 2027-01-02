import * as FileSystem from "expo-file-system/legacy";
import NetInfo from "@react-native-community/netinfo";
import {
  SITE_COMPOSITE_SAMPLE_BUCKET,
  SITE_COMPOSITE_SAMPLE_STEPS,
  type FieldPhotoMetadata,
  type SiteCompositeBatchCard,
  type SiteCompositeSamplePhotoInput,
  type SiteCompositeSampleStep,
} from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { generateId } from "../database/sqlHelpers";
import { backendFetch } from "./backendApi";
import { getStoredAuthUser } from "./auth";
import { uploadStorageObject } from "./objectStorage";
import { normalizeImageUri } from "../utils/pyrolysisLocalPhotos";

const PHOTO_DIR = `${FileSystem.documentDirectory}site-composite-samples/`;

export interface LocalSiteCompositePhoto {
  step: SiteCompositeSampleStep;
  uri: string;
  metadata: FieldPhotoMetadata;
  path?: string;
}

export interface LocalSiteCompositeSample {
  id: string;
  productionBatchId: string;
  clusterSiteId: string | null;
  siteKey: string;
  batchCode: string;
  siteName: string;
  feedstockName: string;
  clusterName: string;
  startedOn: string;
  endedOn: string;
  dryBiocharTonnes: number;
  runCount: number;
  closeReason: SiteCompositeBatchCard["close_reason"];
  collectedAt: string;
  latitude: number;
  longitude: number;
  sampleQrCode: string;
  photos: LocalSiteCompositePhoto[];
  syncStatus: "pending" | "failed";
  syncError: string | null;
}

export async function listSiteCompositeBatches(): Promise<SiteCompositeBatchCard[]> {
  const rows = await backendFetch<SiteCompositeBatchCard[]>("/site-composite-samples");
  const db = await getDb();
  for (const row of rows) {
    if (!row.sample) continue;
    await db.runAsync(
      "DELETE FROM site_composite_samples WHERE production_batch_id = ? AND site_key = ?",
      [row.production_batch_id, row.site_key],
    );
  }
  return rows;
}

export async function listLocalSiteCompositeSamples(): Promise<LocalSiteCompositeSample[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ payload_json: string; sync_status: string; sync_error: string | null }>(
    "SELECT payload_json, sync_status, sync_error FROM site_composite_samples ORDER BY created_at DESC",
  );
  return rows.flatMap((row) => {
    const parsed = parseLocal(row.payload_json);
    if (!parsed) return [];
    return [{ ...parsed, syncStatus: row.sync_status === "failed" ? "failed" : "pending", syncError: row.sync_error }];
  });
}

export interface SiteCompositeSyncResult {
  uploaded: boolean;
  record: LocalSiteCompositeSample | null;
  message: string;
}

export async function saveSiteCompositeSample(input: {
  card: SiteCompositeBatchCard;
  sampleQrCode: string;
  photos: Partial<Record<SiteCompositeSampleStep, { uri: string; metadata: FieldPhotoMetadata }>>;
}): Promise<SiteCompositeSyncResult> {
  const packet = input.photos.packet;
  if (!packet || !input.photos.pile) throw new Error("Add the mixed pile photo and the packet photo.");
  if (input.sampleQrCode.trim().length < 3) throw new Error("Scan the QR on the site sample packet.");
  const stored: LocalSiteCompositePhoto[] = [];
  for (const step of SITE_COMPOSITE_SAMPLE_STEPS) {
    const photo = input.photos[step.key];
    if (!photo) throw new Error(`Add the photo for ${step.label}.`);
    stored.push({
      step: step.key,
      uri: await persistPhoto(photo.uri, input.card.production_batch_id, input.card.site_key, step.key),
      metadata: photo.metadata,
    });
  }

  const record: LocalSiteCompositeSample = {
    id: generateId(),
    productionBatchId: input.card.production_batch_id,
    clusterSiteId: input.card.cluster_site_id,
    siteKey: input.card.site_key,
    batchCode: input.card.batch_code,
    siteName: input.card.site_name,
    feedstockName: input.card.feedstock_name,
    clusterName: input.card.cluster_name,
    startedOn: input.card.started_on,
    endedOn: input.card.ended_on,
    dryBiocharTonnes: input.card.dry_biochar_tonnes,
    runCount: input.card.run_count,
    closeReason: input.card.close_reason,
    collectedAt: packet.metadata.captured_at,
    latitude: packet.metadata.latitude,
    longitude: packet.metadata.longitude,
    sampleQrCode: input.sampleQrCode.trim(),
    photos: stored,
    syncStatus: "pending",
    syncError: null,
  };

  await writeLocal(record);
  return syncSiteCompositeSample(record.productionBatchId, record.siteKey);
}

export async function retrySiteCompositeSample(
  productionBatchId: string,
  siteKey: string,
): Promise<SiteCompositeSyncResult> {
  return syncSiteCompositeSample(productionBatchId, siteKey);
}

export async function discardSiteCompositeSample(
  productionBatchId: string,
  siteKey: string,
): Promise<void> {
  const current = await readLocal(productionBatchId, siteKey);
  const db = await getDb();
  await db.runAsync(
    "DELETE FROM site_composite_samples WHERE production_batch_id = ? AND site_key = ?",
    [productionBatchId, siteKey],
  );
  if (!current) return;
  await Promise.all(current.photos.map((photo) => FileSystem.deleteAsync(photo.uri, { idempotent: true })));
}

export async function syncPendingSiteCompositeSamples(): Promise<{ synced: number; failed: number }> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ production_batch_id: string; site_key: string }>(
    "SELECT production_batch_id, site_key FROM site_composite_samples WHERE sync_status IN ('pending', 'failed')",
  );
  const results = await Promise.all(
    rows.map((row) =>
      syncSiteCompositeSample(row.production_batch_id, row.site_key).catch(() => null),
    ),
  );
  let synced = 0;
  let failed = 0;
  for (const result of results) {
    if (!result) {
      failed += 1;
      continue;
    }
    if (result.uploaded) synced += 1;
    else if (result.record?.syncStatus === "failed") failed += 1;
  }
  return { synced, failed };
}

async function syncSiteCompositeSample(
  productionBatchId: string,
  siteKey: string,
): Promise<SiteCompositeSyncResult> {
  const current = await readLocal(productionBatchId, siteKey);
  if (!current) throw new Error("That sample is not on this phone.");

  const net = await NetInfo.fetch();
  if (net.isConnected === false) {
    const record = await mark(current, "pending", null);
    return {
      uploaded: false,
      record,
      message: "Saved on this phone. It will upload when there is a connection.",
    };
  }

  try {
    const user = await getStoredAuthUser();
    if (!user) throw new Error("You must be signed in.");
    const uploadedPhotos = await Promise.all(
      current.photos.map(async (photo) => {
        const path = photo.path ?? `${user.id}/${current.id}/${photo.step}.jpg`;
        if (!photo.path) {
          await uploadStorageObject(SITE_COMPOSITE_SAMPLE_BUCKET, path, photo.uri, "image/jpeg");
        }
        return {
          next: { ...photo, path },
          input: {
            step: photo.step,
            path,
            file_name: `${photo.step}.jpg`,
            content_type: "image/jpeg",
            captured_at: photo.metadata.captured_at,
            latitude: photo.metadata.latitude,
            longitude: photo.metadata.longitude,
            address: photo.metadata.address ?? null,
          } satisfies SiteCompositeSamplePhotoInput,
        };
      }),
    );
    const photos = uploadedPhotos.map((photo) => photo.input);
    const nextPhotos = uploadedPhotos.map((photo) => photo.next);
    await writeLocal({ ...current, photos: nextPhotos, syncStatus: "pending", syncError: null });
    await backendFetch("/site-composite-samples", {
      method: "POST",
      body: JSON.stringify({
        production_batch_id: current.productionBatchId,
        cluster_site_id: current.clusterSiteId,
        collected_at: current.collectedAt,
        latitude: current.latitude,
        longitude: current.longitude,
        sample_qr_code: current.sampleQrCode,
        photos,
      }),
    });
    const db = await getDb();
    await db.runAsync(
      "DELETE FROM site_composite_samples WHERE production_batch_id = ? AND site_key = ?",
      [productionBatchId, siteKey],
    );
    await Promise.all(nextPhotos.map((photo) => FileSystem.deleteAsync(photo.uri, { idempotent: true })));
    return { uploaded: true, record: null, message: "Synced" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The sample could not be uploaded.";
    if (message.includes("already has a Site Composite Sample")) {
      const db = await getDb();
      await db.runAsync(
        "DELETE FROM site_composite_samples WHERE production_batch_id = ? AND site_key = ?",
        [productionBatchId, siteKey],
      );
      await Promise.all(current.photos.map((photo) => FileSystem.deleteAsync(photo.uri, { idempotent: true })));
      return { uploaded: true, record: null, message: "Synced" };
    }
    const offline = message.includes("Network request failed");
    const record = await mark(current, offline ? "pending" : "failed", offline ? null : message);
    return {
      uploaded: false,
      record,
      message: offline ? "Saved on this phone. It will upload when there is a connection." : message,
    };
  }
}

async function mark(
  record: LocalSiteCompositeSample,
  syncStatus: "pending" | "failed",
  syncError: string | null,
): Promise<LocalSiteCompositeSample> {
  const next = { ...record, syncStatus, syncError };
  await writeLocal(next);
  return next;
}

async function writeLocal(record: LocalSiteCompositeSample): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  const siteKey = record.siteKey || "unassigned";
  await db.runAsync(
    "DELETE FROM site_composite_samples WHERE production_batch_id = ? AND site_key = ?",
    [record.productionBatchId, siteKey],
  );
  await db.runAsync(
    `INSERT INTO site_composite_samples
      (id, production_batch_id, site_key, payload_json, sync_status, sync_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      record.id,
      record.productionBatchId,
      siteKey,
      JSON.stringify({ ...record, siteKey }),
      record.syncStatus,
      record.syncError,
      now,
      now,
    ],
  );
}

async function readLocal(
  productionBatchId: string,
  siteKey: string,
): Promise<LocalSiteCompositeSample | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ payload_json: string; sync_status: string; sync_error: string | null }>(
    "SELECT payload_json, sync_status, sync_error FROM site_composite_samples WHERE production_batch_id = ? AND site_key = ?",
    [productionBatchId, siteKey],
  );
  if (!row) return null;
  const parsed = parseLocal(row.payload_json);
  if (!parsed) return null;
  return {
    ...parsed,
    syncStatus: row.sync_status === "failed" ? "failed" : "pending",
    syncError: row.sync_error,
  };
}

function parseLocal(payload: string): LocalSiteCompositeSample | null {
  try {
    const value = JSON.parse(payload) as LocalSiteCompositeSample;
    if (!value?.productionBatchId || !Array.isArray(value.photos)) return null;
    return {
      ...value,
      clusterSiteId: value.clusterSiteId ?? null,
      siteKey: value.siteKey || "unassigned",
      sampleQrCode: typeof value.sampleQrCode === "string" ? value.sampleQrCode : "",
    };
  } catch {
    return null;
  }
}

async function persistPhoto(
  localUri: string,
  productionBatchId: string,
  siteKey: string,
  step: SiteCompositeSampleStep,
): Promise<string> {
  const normalized = normalizeImageUri(localUri);
  if (!normalized) throw new Error("Invalid photo path.");
  const directory = `${PHOTO_DIR}${productionBatchId}/${siteKey}/`;
  if (normalized.startsWith(directory)) return normalized;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const destination = `${directory}${step}.jpg`;
  await FileSystem.deleteAsync(destination, { idempotent: true });
  await FileSystem.copyAsync({ from: normalized, to: destination });
  return destination;
}
