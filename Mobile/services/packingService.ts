import {
  isPackedBagComplete,
  normalizeBagQrCode,
  toPostgresJson,
  type CreatePackedBagPayload,
  type FieldPhotoMetadata,
  type PackedBagRecord,
} from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { buildInsert, buildUpdate, generateId } from "../database/sqlHelpers";
import {
  rowToPackedBiocharBag,
  syncQueueItemToRow,
  type PackedBiocharBag,
} from "../database/types";
import { backendFetch } from "./backendApi";
import { getCurrentIST } from "./trustedtime";
import { uploadPackedBagPhotos } from "../utils/packingPhotoUpload";

export type PackableRun = {
  localId: string;
  serverId: string | null;
  protocol: "csi" | "rainbow";
  kontikkiCode: string;
  batchNumber: string | null;
  label: string;
};

export type PackedBagUpdate = Partial<{
  qrCode: string | null;
  weightKg: number | null;
  productionBatchLabel: string | null;
  pyrolysisBatchLocalId: string | null;
  pyrolysisBatchServerId: string | null;
  protocol: string | null;
  kontikkiCode: string | null;
  batchNumber: string | null;
  qrPhotoLocalUri: string | null;
  qrPhotoUrl: string | null;
  qrPhotoMetadata: FieldPhotoMetadata | null;
  packPhotoLocalUri: string | null;
  packPhotoUrl: string | null;
  packPhotoMetadata: FieldPhotoMetadata | null;
  weighPhotoLocalUri: string | null;
  weighPhotoUrl: string | null;
  weighPhotoMetadata: FieldPhotoMetadata | null;
}>;

function metaJson(value: FieldPhotoMetadata | null | undefined): string | null {
  return value ? JSON.stringify(value) : null;
}

export function parseBagMetadata(json: string | null): FieldPhotoMetadata | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as FieldPhotoMetadata;
  } catch {
    return null;
  }
}

export async function listPackableRuns(): Promise<PackableRun[]> {
  const db = await getDb();
  const csi = await db.getAllAsync<any>(
    `SELECT id, server_id, kontikki_code, batch_number, generated_batch_code
     FROM pyrolysis_batches WHERE pyrolysis_completed = 1`,
  );
  const rainbow = await db.getAllAsync<any>(
    `SELECT id, server_id, kontikki_code, batch_number, generated_batch_code
     FROM rainbow_pyrolysis_batches WHERE submission_status = 'submitted'`,
  );
  const runs: PackableRun[] = [
    ...csi.map((row) => toRun(row, "csi")),
    ...rainbow.map((row) => toRun(row, "rainbow")),
  ];
  return runs.sort((a, b) => a.label.localeCompare(b.label));
}

function toRun(row: Record<string, any>, protocol: "csi" | "rainbow"): PackableRun {
  const batchNumber = row.batch_number || row.generated_batch_code || null;
  const label = [row.kontikki_code, batchNumber].filter(Boolean).join(" · ");
  return {
    localId: row.id,
    serverId: row.server_id ?? null,
    protocol,
    kontikkiCode: row.kontikki_code,
    batchNumber,
    label: label || row.kontikki_code,
  };
}

export async function listPackedBags(operatorId: string): Promise<PackedBiocharBag[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM packed_biochar_bags WHERE operator_id = ? ORDER BY created_at DESC",
    [operatorId],
  );
  return rows.map(rowToPackedBiocharBag);
}

export async function getPackedBag(id: string): Promise<PackedBiocharBag | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<any>("SELECT * FROM packed_biochar_bags WHERE id = ?", [id]);
  return row ? rowToPackedBiocharBag(row) : null;
}

export async function findPackedBagByQr(code: string): Promise<PackedBiocharBag | null> {
  const normalized = normalizeBagQrCode(code);
  if (!normalized) return null;
  const db = await getDb();
  const rows = await db.getAllAsync<any>("SELECT * FROM packed_biochar_bags WHERE qr_code IS NOT NULL");
  const match = rows
    .map(rowToPackedBiocharBag)
    .find((bag) => normalizeBagQrCode(bag.qrCode) === normalized);
  return match ?? null;
}

export async function createPackedBagLocal(operatorId: string): Promise<string> {
  const db = await getDb();
  const id = generateId();
  const now = Date.now();
  const { sql, args } = buildInsert("packed_biochar_bags", {
    id,
    server_id: null,
    operator_id: operatorId,
    qr_code: null,
    weight_kg: null,
    production_batch_label: null,
    pyrolysis_batch_local_id: null,
    pyrolysis_batch_server_id: null,
    protocol: null,
    kontikki_code: null,
    batch_number: null,
    qr_photo_local_uri: null,
    qr_photo_url: null,
    qr_photo_metadata_json: null,
    pack_photo_local_uri: null,
    pack_photo_url: null,
    pack_photo_metadata_json: null,
    weigh_photo_local_uri: null,
    weigh_photo_url: null,
    weigh_photo_metadata_json: null,
    status: "draft",
    sync_status: "local",
    sync_error: null,
    packed_at: getCurrentIST(),
    created_at: now,
    updated_at: now,
  });
  await db.runAsync(sql, args);
  return id;
}

export async function updatePackedBagLocal(id: string, patch: PackedBagUpdate) {
  const columns: Record<string, unknown> = { updated_at: Date.now() };
  if (patch.qrCode !== undefined) columns.qr_code = patch.qrCode;
  if (patch.weightKg !== undefined) columns.weight_kg = patch.weightKg;
  if (patch.productionBatchLabel !== undefined) columns.production_batch_label = patch.productionBatchLabel;
  if (patch.pyrolysisBatchLocalId !== undefined) columns.pyrolysis_batch_local_id = patch.pyrolysisBatchLocalId;
  if (patch.pyrolysisBatchServerId !== undefined) {
    columns.pyrolysis_batch_server_id = patch.pyrolysisBatchServerId;
  }
  if (patch.protocol !== undefined) columns.protocol = patch.protocol;
  if (patch.kontikkiCode !== undefined) columns.kontikki_code = patch.kontikkiCode;
  if (patch.batchNumber !== undefined) columns.batch_number = patch.batchNumber;
  if (patch.qrPhotoLocalUri !== undefined) columns.qr_photo_local_uri = patch.qrPhotoLocalUri;
  if (patch.qrPhotoUrl !== undefined) columns.qr_photo_url = patch.qrPhotoUrl;
  if (patch.qrPhotoMetadata !== undefined) columns.qr_photo_metadata_json = metaJson(patch.qrPhotoMetadata);
  if (patch.packPhotoLocalUri !== undefined) columns.pack_photo_local_uri = patch.packPhotoLocalUri;
  if (patch.packPhotoUrl !== undefined) columns.pack_photo_url = patch.packPhotoUrl;
  if (patch.packPhotoMetadata !== undefined) {
    columns.pack_photo_metadata_json = metaJson(patch.packPhotoMetadata);
  }
  if (patch.weighPhotoLocalUri !== undefined) columns.weigh_photo_local_uri = patch.weighPhotoLocalUri;
  if (patch.weighPhotoUrl !== undefined) columns.weigh_photo_url = patch.weighPhotoUrl;
  if (patch.weighPhotoMetadata !== undefined) {
    columns.weigh_photo_metadata_json = metaJson(patch.weighPhotoMetadata);
  }
  const db = await getDb();
  const { sql, args } = buildUpdate("packed_biochar_bags", columns, "id = ?", [id]);
  await db.runAsync(sql, args);
}

/** True once the operator has entered something. Opening the form alone does not count. */
export function packedBagHasContent(bag: PackedBiocharBag): boolean {
  return Boolean(
    bag.qrCode?.trim() ||
      bag.weightKg != null ||
      bag.productionBatchLabel?.trim() ||
      bag.pyrolysisBatchLocalId ||
      bag.pyrolysisBatchServerId ||
      bag.kontikkiCode?.trim() ||
      bag.batchNumber?.trim() ||
      bag.qrPhotoLocalUri ||
      bag.qrPhotoUrl ||
      bag.packPhotoLocalUri ||
      bag.packPhotoUrl ||
      bag.weighPhotoLocalUri ||
      bag.weighPhotoUrl,
  );
}

export function packedBagReady(bag: PackedBiocharBag): boolean {
  return isPackedBagComplete({
    qr_code: bag.qrCode,
    weight_kg: bag.weightKg,
    production_batch_label: bag.productionBatchLabel,
    qr_photo_local_uri: bag.qrPhotoLocalUri,
    qr_photo_url: bag.qrPhotoUrl,
    pack_photo_local_uri: bag.packPhotoLocalUri,
    pack_photo_url: bag.packPhotoUrl,
    weigh_photo_local_uri: bag.weighPhotoLocalUri,
    weigh_photo_url: bag.weighPhotoUrl,
  });
}

export async function submitPackedBag(id: string) {
  const bag = await getPackedBag(id);
  if (!bag) throw new Error("This bag is not on the phone.");
  if (!packedBagReady(bag)) {
    throw new Error("Scan the QR, take both photos, choose the kiln run, and enter the weight.");
  }
  const duplicate = await findPackedBagByQr(bag.qrCode ?? "");
  if (duplicate && duplicate.id !== bag.id) {
    throw new Error("This bag QR is already packed.");
  }
  const db = await getDb();
  await db.runAsync(
    "UPDATE packed_biochar_bags SET status = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    ["submitted", "pending", Date.now(), id],
  );
  const existing = await db.getAllAsync<any>(
    "SELECT * FROM sync_queue WHERE entity_type = ? AND entity_local_id = ?",
    ["packed_bag", id],
  );
  if (existing.length === 0) {
    const row = syncQueueItemToRow({
      entityType: "packed_bag",
      entityLocalId: id,
      operation: "create",
      status: "pending",
      retries: 0,
      errorMessage: null,
      createdAt: Date.now(),
    });
    const { sql, args } = buildInsert("sync_queue", { id: generateId(), ...row });
    await db.runAsync(sql, args);
  }
  const { processSyncQueue } = await import("./syncService");
  void processSyncQueue();
}

export async function deletePackedDraft(id: string) {
  const db = await getDb();
  await db.runAsync(
    "DELETE FROM packed_biochar_bags WHERE id = ? AND status = 'draft'",
    [id],
  );
}

export async function syncPackedBag(bag: PackedBiocharBag) {
  if (bag.serverId) return;
  const photos = await uploadPackedBagPhotos(bag);
  const metadata = (json: string | null) => parseBagMetadata(json);
  const payload: CreatePackedBagPayload = {
    qr_code: bag.qrCode ?? "",
    weight_kg: bag.weightKg ?? 0,
    production_batch_label: bag.productionBatchLabel,
    pyrolysis_batch_id: bag.pyrolysisBatchServerId,
    protocol: bag.protocol,
    kontikki_code: bag.kontikkiCode,
    batch_number: bag.batchNumber,
    qr_photo_url: photos.qrPhotoUrl,
    qr_photo_metadata: metadata(bag.qrPhotoMetadataJson),
    pack_photo_url: photos.packPhotoUrl,
    pack_photo_metadata: metadata(bag.packPhotoMetadataJson),
    weigh_photo_url: photos.weighPhotoUrl,
    weigh_photo_metadata: metadata(bag.weighPhotoMetadataJson),
    packed_at: bag.packedAt ?? getCurrentIST(),
  };
  const created = await backendFetch<PackedBagRecord>("/packed-bags", {
    method: "POST",
    body: JSON.stringify(toPostgresJson(payload)),
  });
  const db = await getDb();
  await db.runAsync(
    `UPDATE packed_biochar_bags SET
      server_id = ?, sync_status = ?, sync_error = NULL,
      qr_photo_url = ?, pack_photo_url = ?, weigh_photo_url = ?,
      production_batch_label = ?, updated_at = ?
     WHERE id = ?`,
    [
      created.id,
      "synced",
      photos.qrPhotoUrl,
      photos.packPhotoUrl,
      photos.weighPhotoUrl,
      created.production_batch_label ?? bag.productionBatchLabel,
      Date.now(),
      bag.id,
    ],
  );
}
