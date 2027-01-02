import * as FileSystem from "expo-file-system/legacy";
import NetInfo from "@react-native-community/netinfo";
import {
  PRODUCTION_BATCH_SAMPLE_BUCKET,
  type FieldPhotoMetadata,
  type SampleRemainderStock,
} from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { generateId } from "../database/sqlHelpers";
import { backendFetch } from "./backendApi";
import { getStoredAuthUser } from "./auth";
import { uploadStorageObject } from "./objectStorage";
import { normalizeImageUri } from "../utils/pyrolysisLocalPhotos";

const PHOTO_DIR = `${FileSystem.documentDirectory}sample-remainders/`;

export interface LocalRemainderAction {
  id: string;
  stockKey: string;
  kind: "weigh" | "apply";
  source: "site_pile" | "retention";
  stockId: string;
  weightKg: number;
  farmId: string | null;
  appliedOn: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
  photoUri: string | null;
  photoMetadata: FieldPhotoMetadata | null;
  photoPath?: string;
  syncStatus: "pending" | "failed";
  syncError: string | null;
}

export async function listSampleRemainders(): Promise<SampleRemainderStock[]> {
  return backendFetch<SampleRemainderStock[]>("/sample-remainders");
}

export async function listLocalRemainderActions(): Promise<LocalRemainderAction[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ payload_json: string; sync_status: string; sync_error: string | null }>(
    "SELECT payload_json, sync_status, sync_error FROM sample_remainder_actions ORDER BY created_at DESC",
  );
  return rows.flatMap((row) => {
    const parsed = parseLocal(row.payload_json);
    if (!parsed) return [];
    return [{ ...parsed, syncStatus: row.sync_status === "failed" ? "failed" : "pending", syncError: row.sync_error }];
  });
}

export async function saveRemainderWeight(input: {
  source: "site_pile" | "retention";
  stockId: string;
  weightKg: number;
}): Promise<string> {
  const record = blank(input.source, input.stockId, "weigh");
  record.weightKg = input.weightKg;
  await writeLocal(record);
  return (await syncRemainderAction(record.id)).message;
}

export async function saveRemainderApplication(input: {
  source: "site_pile" | "retention";
  stockId: string;
  weightKg: number;
  farmId: string;
  appliedOn: string;
  latitude: number;
  longitude: number;
  notes: string;
  photo: { uri: string; metadata: FieldPhotoMetadata };
}): Promise<string> {
  const record = blank(input.source, input.stockId, "apply");
  record.weightKg = input.weightKg;
  record.farmId = input.farmId;
  record.appliedOn = input.appliedOn;
  record.latitude = input.latitude;
  record.longitude = input.longitude;
  record.notes = input.notes.trim() || null;
  record.photoUri = await persistPhoto(input.photo.uri, record.id);
  record.photoMetadata = input.photo.metadata;
  await writeLocal(record);
  return (await syncRemainderAction(record.id)).message;
}

export async function retryRemainderAction(id: string): Promise<string> {
  return (await syncRemainderAction(id)).message;
}

export async function syncPendingRemainderActions(): Promise<{ synced: number; failed: number }> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string }>(
    "SELECT id FROM sample_remainder_actions WHERE sync_status IN ('pending', 'failed') ORDER BY created_at ASC",
  );
  const results = await Promise.all(
    rows.map((row) => syncRemainderAction(row.id).catch(() => null)),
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

async function syncRemainderAction(id: string): Promise<{ uploaded: boolean; failed: boolean; message: string }> {
  const current = await readLocal(id);
  if (!current) throw new Error("That record is not on this phone.");
  const net = await NetInfo.fetch();
  if (net.isConnected === false) {
    await mark(current, "pending", null);
    return { uploaded: false, failed: false, message: "Saved on this phone. It will upload when there is a connection." };
  }
  try {
    const user = await getStoredAuthUser();
    if (!user) throw new Error("You must be signed in.");
    if (current.kind === "weigh") {
      await backendFetch("/sample-remainders/weigh", {
        method: "POST",
        body: JSON.stringify({
          source: current.source,
          stock_id: current.stockId,
          weight_kg: current.weightKg,
        }),
      });
    } else {
      if (!current.photoUri || !current.photoMetadata || !current.farmId || !current.appliedOn) {
        throw new Error("The application is incomplete.");
      }
      const path = current.photoPath ?? `${user.id}/${current.id}/application.jpg`;
      if (!current.photoPath) {
        await uploadStorageObject(PRODUCTION_BATCH_SAMPLE_BUCKET, path, current.photoUri, "image/jpeg");
        await writeLocal({ ...current, photoPath: path });
      }
      await backendFetch("/sample-remainders/apply", {
        method: "POST",
        body: JSON.stringify({
          source: current.source,
          stock_id: current.stockId,
          weight_kg: current.weightKg,
          farm_id: current.farmId,
          applied_on: current.appliedOn,
          latitude: current.latitude,
          longitude: current.longitude,
          notes: current.notes,
          proof: {
            path,
            file_name: "application.jpg",
            content_type: "image/jpeg",
            captured_at: current.photoMetadata.captured_at,
            latitude: current.photoMetadata.latitude,
            longitude: current.photoMetadata.longitude,
          },
        }),
      });
    }
    const db = await getDb();
    await db.runAsync("DELETE FROM sample_remainder_actions WHERE id = ?", [id]);
    if (current.photoUri) await FileSystem.deleteAsync(current.photoUri, { idempotent: true });
    return { uploaded: true, failed: false, message: "Synced" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The record could not be uploaded.";
    const offline = /Network request failed|No internet connection|still waking up/.test(message);
    await mark(current, offline ? "pending" : "failed", offline ? null : message);
    return {
      uploaded: false,
      failed: !offline,
      message: offline ? "Saved on this phone. It will upload when there is a connection." : message,
    };
  }
}

function blank(
  source: "site_pile" | "retention",
  stockId: string,
  kind: "weigh" | "apply",
): LocalRemainderAction {
  return {
    id: generateId(),
    stockKey: `${source}:${stockId}`,
    kind,
    source,
    stockId,
    weightKg: 0,
    farmId: null,
    appliedOn: null,
    latitude: null,
    longitude: null,
    notes: null,
    photoUri: null,
    photoMetadata: null,
    syncStatus: "pending",
    syncError: null,
  };
}

async function mark(record: LocalRemainderAction, syncStatus: "pending" | "failed", syncError: string | null) {
  await writeLocal({ ...record, syncStatus, syncError });
}

async function writeLocal(record: LocalRemainderAction): Promise<void> {
  const db = await getDb();
  const now = Date.now();
  await db.runAsync("DELETE FROM sample_remainder_actions WHERE id = ?", [record.id]);
  await db.runAsync(
    `INSERT INTO sample_remainder_actions
      (id, stock_key, payload_json, sync_status, sync_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [record.id, record.stockKey, JSON.stringify(record), record.syncStatus, record.syncError, now, now],
  );
}

async function readLocal(id: string): Promise<LocalRemainderAction | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ payload_json: string; sync_status: string; sync_error: string | null }>(
    "SELECT payload_json, sync_status, sync_error FROM sample_remainder_actions WHERE id = ?",
    [id],
  );
  if (!row) return null;
  const parsed = parseLocal(row.payload_json);
  if (!parsed) return null;
  return { ...parsed, syncStatus: row.sync_status === "failed" ? "failed" : "pending", syncError: row.sync_error };
}

function parseLocal(payload: string): LocalRemainderAction | null {
  try {
    const value = JSON.parse(payload) as LocalRemainderAction;
    if (!value?.id || !value.stockId) return null;
    return value;
  } catch {
    return null;
  }
}

async function persistPhoto(localUri: string, id: string): Promise<string> {
  const normalized = normalizeImageUri(localUri);
  if (!normalized) throw new Error("Invalid photo path.");
  const directory = `${PHOTO_DIR}${id}/`;
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  const destination = `${directory}application.jpg`;
  await FileSystem.copyAsync({ from: normalized, to: destination });
  return destination;
}

export async function searchLocalFarms(query: string): Promise<Array<{ id: string; farmer_name: string; village: string | null }>> {
  const text = query.trim().toLowerCase();
  if (text.length < 2) return [];
  const db = await getDb();
  return db.getAllAsync<{ id: string; farmer_name: string; village: string | null }>(
    `SELECT server_id AS id, farmer_name, village FROM farmers
     WHERE server_id IS NOT NULL
       AND trim(server_id) <> ''
       AND lower(farmer_name) LIKE ?
     ORDER BY farmer_name
     LIMIT 20`,
    [`%${text.replace(/[%_]/g, "")}%`],
  );
}
