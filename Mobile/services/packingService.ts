import {
  isPackedBagComplete,
  normalizeBagQrCode,
  packableKilnRunId,
  packedBagExtraQrCodes,
  sampleQrCodesMatch,
  toPostgresJson,
  type CreatePackedBagPayload,
  type FieldPhotoMetadata,
  type PackableKilnRun,
  type PackedBagRecord,
} from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { buildInsert, buildUpdate, generateId } from "../database/sqlHelpers";
import {
  rowToPackedBiocharBag,
  type PackedBiocharBag,
} from "../database/types";
import { backendFetch } from "./backendApi";
import { getCurrentIST } from "./trustedtime";
import { uploadPackedBagPhotos } from "../utils/packingPhotoUpload";
import { assertDraftEditable, enqueueSyncItem } from "./syncQueueEnqueue";
import { directoryKilnUses } from "./phoneDirectory";

export type PackableRun = {
  localId: string | null;
  serverId: string | null;
  pickerValue: string;
  protocol: "csi" | "rainbow";
  kontikkiId: string;
  kontikkiCode: string;
  kilnRunId: string;
  batchNumber: string | null;
  productionBatchLabel: string | null;
  label: string;
};

export type PackableRunList = {
  runs: PackableRun[];
  unsyncedCount: number;
};

export type PackedBagUpdate = Partial<{
  qrCode: string | null;
  extraQrCodes: string[];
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

export async function listPackableRuns(): Promise<PackableRunList> {
  const db = await getDb();
  const uses = await directoryKilnUses().catch(() => null);
  const csi = await db.getAllAsync<any>(
    `SELECT id, server_id, kontikki_id, kontikki_code, batch_number, generated_batch_code, submission_status
     FROM pyrolysis_batches
     WHERE pyrolysis_completed = 1 AND submission_status = 'submitted'`,
  );
  const rainbow = await db.getAllAsync<any>(
    `SELECT id, server_id, kontikki_id, kontikki_code, batch_number, generated_batch_code, kiln_run_code
     FROM rainbow_pyrolysis_batches WHERE submission_status = 'submitted'`,
  );

  const localRows = [
    ...csi.map((row) => ({ row, protocol: "csi" as const })),
    ...rainbow.map((row) => ({ row, protocol: "rainbow" as const })),
  ].filter(({ row }) => isHubKontikki(row.kontikki_id, uses));

  const unsyncedCount = localRows.filter(({ row }) => !row.server_id).length;
  const byKey = new Map<string, PackableRun>();
  for (const { row, protocol } of localRows) {
    rememberRun(byKey, toRun(row, protocol));
  }

  try {
    const remote = await backendFetch<PackableKilnRun[]>("/packed-bags/kiln-runs");
    for (const row of remote) {
      rememberRun(byKey, fromServerRun(row));
    }
  } catch {
    // Stay with the submitted kiln runs already on this phone when the list cannot be loaded.
  }

  const unique = new Map<string, PackableRun>();
  for (const run of byKey.values()) {
    unique.set(run.pickerValue, run);
  }

  return {
    runs: [...unique.values()].sort((a, b) => a.label.localeCompare(b.label)),
    unsyncedCount,
  };
}

function isHubKontikki(
  kontikkiId: string | null | undefined,
  uses: { useByKontikki: Map<string, "hub" | "mobile"> } | null,
): boolean {
  if (!kontikkiId || !uses || uses.useByKontikki.size === 0) return true;
  return uses.useByKontikki.get(kontikkiId) !== "mobile";
}

function rememberRun(byKey: Map<string, PackableRun>, run: PackableRun) {
  const keys = [run.serverId, run.localId, run.pickerValue].filter(
    (value): value is string => Boolean(value),
  );
  let existing: PackableRun | undefined;
  for (const key of keys) {
    existing = byKey.get(key);
    if (existing) break;
  }
  const merged: PackableRun = existing
    ? {
        ...existing,
        localId: existing.localId || run.localId,
        serverId: existing.serverId || run.serverId,
        kilnRunId: existing.kilnRunId !== "Kiln run" ? existing.kilnRunId : run.kilnRunId,
        batchNumber: existing.batchNumber || run.batchNumber,
        productionBatchLabel: existing.productionBatchLabel || run.productionBatchLabel,
        kontikkiCode: existing.kontikkiCode || run.kontikkiCode,
        label: existing.kilnRunId !== "Kiln run" ? existing.label : run.label,
        pickerValue: existing.serverId || run.serverId || existing.localId || run.localId || run.pickerValue,
      }
    : run;
  for (const key of [merged.serverId, merged.localId, merged.pickerValue]) {
    if (key) byKey.set(key, merged);
  }
}

function toRun(row: Record<string, any>, protocol: "csi" | "rainbow"): PackableRun {
  const kilnRunId = packableKilnRunId({
    kiln_run_code: row.kiln_run_code,
    generated_batch_code: row.generated_batch_code,
    batch_number: row.batch_number,
    kontikki_code: row.kontikki_code,
  });
  const localId = row.id ?? null;
  const serverId = row.server_id ? String(row.server_id) : null;
  return {
    localId,
    serverId,
    pickerValue: serverId || localId || kilnRunId,
    protocol,
    kontikkiId: row.kontikki_id,
    kontikkiCode: row.kontikki_code,
    kilnRunId,
    batchNumber: row.batch_number || row.generated_batch_code || kilnRunId,
    productionBatchLabel: row.generated_batch_code || kilnRunId,
    label: kilnRunId,
  };
}

function fromServerRun(row: PackableKilnRun): PackableRun {
  const kilnRunId = packableKilnRunId(row);
  return {
    localId: null,
    serverId: row.id,
    pickerValue: row.id,
    protocol: row.protocol,
    kontikkiId: row.kontikki_id,
    kontikkiCode: row.kontikki_code,
    kilnRunId,
    batchNumber: row.batch_number || row.generated_batch_code || kilnRunId,
    productionBatchLabel: row.production_batch_code || row.generated_batch_code || kilnRunId,
    label: kilnRunId,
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
    .find(
      (bag) =>
        sampleQrCodesMatch(bag.qrCode, normalized) ||
        bag.extraQrCodes.some((code) => sampleQrCodesMatch(code, normalized)),
    );
  return match ?? null;
}

function packedBagFromServer(row: PackedBagRecord): PackedBiocharBag {
  return {
    id: row.id,
    serverId: row.id,
    operatorId: row.operator_id,
    qrCode: row.qr_code,
    extraQrCodes: packedBagExtraQrCodes(row.extra_qr_codes),
    weightKg: row.weight_kg,
    productionBatchLabel: row.production_batch_label ?? null,
    pyrolysisBatchLocalId: null,
    pyrolysisBatchServerId: row.pyrolysis_batch_id ?? null,
    protocol: row.protocol ?? null,
    kontikkiCode: row.kontikki_code ?? null,
    batchNumber: row.batch_number ?? null,
    qrPhotoLocalUri: null,
    qrPhotoUrl: row.qr_photo_url ?? null,
    qrPhotoMetadataJson: row.qr_photo_metadata ? JSON.stringify(row.qr_photo_metadata) : null,
    packPhotoLocalUri: null,
    packPhotoUrl: row.pack_photo_url ?? null,
    packPhotoMetadataJson: row.pack_photo_metadata ? JSON.stringify(row.pack_photo_metadata) : null,
    weighPhotoLocalUri: null,
    weighPhotoUrl: row.weigh_photo_url ?? null,
    weighPhotoMetadataJson: row.weigh_photo_metadata ? JSON.stringify(row.weigh_photo_metadata) : null,
    status: "submitted",
    uploadStatus: "synced",
    syncError: null,
    packedAt: row.packed_at,
    createdAt: 0,
    updatedAt: 0,
  };
}

/** A delivery scan is valid only when this QR already belongs to a packed bag. */
export async function lookupPackedBagForDelivery(code: string): Promise<PackedBiocharBag> {
  const local = await findPackedBagByQr(code);
  if (local) {
    if (local.status !== "submitted") {
      throw new Error("This bag is not packed yet. Pack it, weigh it, and save it first.");
    }
    if (!local.qrCode) {
      throw new Error("This packed bag has no packed-bag QR yet.");
    }
    return local;
  }

  try {
    const remote = await backendFetch<PackedBagRecord | null>(
      `/packed-bags?qr=${encodeURIComponent(code)}`,
    );
    if (remote?.qr_code) return packedBagFromServer(remote);
  } catch {
    // Stay with the local miss when the phone is offline.
  }

  throw new Error("This QR is not on a packed bag. Pack the bag first, then scan it for delivery.");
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
    extra_qr_codes_json: "[]",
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
  const bag = await getPackedBag(id);
  if (!bag) throw new Error("This bag is not on the phone.");
  assertDraftEditable(bag.status, bag.uploadStatus);
  const columns: Record<string, unknown> = { updated_at: Date.now() };
  if (patch.qrCode !== undefined) columns.qr_code = patch.qrCode;
  if (patch.extraQrCodes !== undefined) {
    columns.extra_qr_codes_json = JSON.stringify(packedBagExtraQrCodes(patch.extraQrCodes));
  }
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
      bag.extraQrCodes.length > 0 ||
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
    pyrolysis_batch_id: bag.pyrolysisBatchServerId || bag.pyrolysisBatchLocalId,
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
    throw new Error(
      "Select the kiln run, scan the QR, photograph the bag with the QR, photograph the weighing, and enter the weight.",
    );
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
  await enqueueSyncItem("packed_bag", id, "create");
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

const packedBagSyncs = new Map<string, Promise<void>>();

export async function syncPackedBag(bag: PackedBiocharBag) {
  const inflight = packedBagSyncs.get(bag.id);
  if (inflight) return inflight;
  const task = syncPackedBagNow(bag).finally(() => {
    packedBagSyncs.delete(bag.id);
  });
  packedBagSyncs.set(bag.id, task);
  return task;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function kilnRunServerIdForBag(bag: PackedBiocharBag): Promise<string> {
  if (bag.pyrolysisBatchServerId) return bag.pyrolysisBatchServerId;
  if (!bag.pyrolysisBatchLocalId) {
    throw new Error("Select the kiln run this bag comes from.");
  }

  const deadline = Date.now() + 90_000;
  while (true) {
    const db = await getDb();
    const rainbow = await db.getFirstAsync<{ server_id: string | null; sync_status: string | null }>(
      "SELECT server_id, sync_status FROM rainbow_pyrolysis_batches WHERE id = ?",
      [bag.pyrolysisBatchLocalId],
    );
    const csi = rainbow
      ? null
      : await db.getFirstAsync<{ server_id: string | null; sync_status: string | null }>(
          "SELECT server_id, sync_status FROM pyrolysis_batches WHERE id = ?",
          [bag.pyrolysisBatchLocalId],
        );
    const row = rainbow ?? csi;
    if (row?.server_id) {
      await db.runAsync(
        "UPDATE packed_biochar_bags SET pyrolysis_batch_server_id = ?, updated_at = ? WHERE id = ?",
        [row.server_id, Date.now(), bag.id],
      );
      return row.server_id;
    }
    if (row?.sync_status === "error") {
      throw new Error("This kiln run could not sync. Retry the kiln run, then this bag.");
    }
    if (Date.now() >= deadline) {
      throw new Error("Sync the kiln run first, then this bag will upload.");
    }
    await sleep(400);
  }
}

async function syncPackedBagNow(bag: PackedBiocharBag) {
  const latest = (await getPackedBag(bag.id)) ?? bag;
  if (latest.serverId) return;
  const kilnRunServerId = await kilnRunServerIdForBag(latest);
  const photos = await uploadPackedBagPhotos(latest);
  const dbAfterPhotos = await getDb();
  await dbAfterPhotos.runAsync(
    `UPDATE packed_biochar_bags
     SET qr_photo_url = ?, pack_photo_url = ?, weigh_photo_url = ?, updated_at = ?
     WHERE id = ?`,
    [photos.qrPhotoUrl, photos.packPhotoUrl, photos.weighPhotoUrl, Date.now(), latest.id],
  );
  const metadata = (json: string | null) => parseBagMetadata(json);
  const payload: CreatePackedBagPayload = {
    qr_code: latest.qrCode ?? "",
    extra_qr_codes: latest.extraQrCodes,
    weight_kg: latest.weightKg ?? 0,
    production_batch_label: latest.productionBatchLabel,
    pyrolysis_batch_id: kilnRunServerId,
    protocol: latest.protocol,
    kontikki_code: latest.kontikkiCode,
    batch_number: latest.batchNumber,
    qr_photo_url: photos.qrPhotoUrl,
    qr_photo_metadata: metadata(latest.qrPhotoMetadataJson),
    pack_photo_url: photos.packPhotoUrl,
    pack_photo_metadata: metadata(latest.packPhotoMetadataJson),
    weigh_photo_url: photos.weighPhotoUrl,
    weigh_photo_metadata: metadata(latest.weighPhotoMetadataJson),
    packed_at: latest.packedAt ?? getCurrentIST(),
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
      created.production_batch_label ?? latest.productionBatchLabel,
      Date.now(),
      latest.id,
    ],
  );
}
