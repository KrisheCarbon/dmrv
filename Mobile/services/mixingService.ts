import {
  mixingMaterialLabel,
  rainbowDeliveryProblems,
  toPostgresJson,
  type AvailableMixingPyrolysisBatch,
  type FieldPhotoMetadata,
  type MixingEntryRecord,
  type MixingMaterialType,
} from "@krishecarbon/shared";
import type { CreateMixingEntryPayload } from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { serverUploadedAt, stampUploadedAt } from "../database/uploadStamp";
import { buildInsert, buildUpdate, generateId } from "../database/sqlHelpers";
import {
  mixingEntryToRow,
  mixingPyrolysisLinkToRow,
  rowToMixingEntry,
  rowToMixingPyrolysisLink,
  rowToPyrolysisBatch,
  syncQueueItemToRow,
  type MixingEntry,
} from "../database/types";
import { backendFetch, fetchMobileNetworkOverview } from "./backendApi";
import { directoryKilnUses, directoryKontikkiIds } from "./phoneDirectory";
import { uploadMixingEntryPhotos } from "../utils/mixingPhotoUpload";
import { getCurrentIST } from "./trustedtime";

const LOCAL_SYNC_STATUS = "local";

export type MixingPyrolysisLinkView = {
  id: string;
  pyrolysisBatchServerId: string;
  pyrolysisBatchLocalId: string | null;
  kontikkiCode: string | null;
  batchNumber: string | null;
  zoneName: string | null;
  protocol: string | null;
  productionBatchId: string | null;
};

export type MixingBagScan = {
  qrCode: string;
  weightKg: number;
  productionBatchLabel: string | null;
  productionBatchId: string | null;
  pyrolysisBatchServerId: string | null;
};

export type MixingEntryView = {
  id: string;
  serverId: string | null;
  operatorId: string;
  startedAt: string;
  status: string;
  farmId: string | null;
  farmName: string | null;
  locationLat: number | null;
  locationLng: number | null;
  locationAddress: string | null;
  materialType: MixingMaterialType | null;
  materialToBiocharRatio: number | null;
  comment: string | null;
  biocharPhotoLocalUri: string | null;
  biocharPhotoUrl: string | null;
  biocharPhotoMetadata: FieldPhotoMetadata | null;
  substratePhotoLocalUri: string | null;
  substratePhotoUrl: string | null;
  substratePhotoMetadata: FieldPhotoMetadata | null;
  mixingPhotoLocalUri: string | null;
  mixingPhotoUrl: string | null;
  mixingPhotoMetadata: FieldPhotoMetadata | null;
  bagCode: string | null;
  biocharKg: number | null;
  buyerName: string | null;
  buyerContact: string | null;
  bagScans: MixingBagScan[];
  kilnUse: "hub" | "mobile" | null;
  uploadStatus: string;
  syncError: string | null;
  reviewStatus: string | null;
  reviewerNotes: string | null;
  pyrolysisLinks: MixingPyrolysisLinkView[];
  createdAt: number;
  updatedAt: number;
};

export type SelectablePyrolysisBatch = AvailableMixingPyrolysisBatch & {
  source: "server" | "local";
  localBatchId?: string | null;
};

function parseMetadata(json: string | null | undefined): FieldPhotoMetadata | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as FieldPhotoMetadata;
  } catch {
    return null;
  }
}

function parseBagScans(json: string | null | undefined): MixingBagScan[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as MixingBagScan[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function triggerBackgroundSync() {
  const { processSyncQueue } = await import("./syncService");
  void processSyncQueue();
}

async function findEntryOrThrow(entryId: string): Promise<MixingEntry> {
  const db = await getDb();
  const row = await db.getFirstAsync<any>("SELECT * FROM mixing_entries WHERE id = ?", [entryId]);
  if (!row) {
    throw new Error(`Mixing entry with id ${entryId} not found`);
  }
  return rowToMixingEntry(row);
}

export async function listMixingEntries(operatorId: string): Promise<MixingEntry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM mixing_entries WHERE operator_id = ? ORDER BY created_at DESC",
    [operatorId],
  );
  return rows.map(rowToMixingEntry);
}

export async function getMixingEntry(entryId: string): Promise<MixingEntry> {
  return findEntryOrThrow(entryId);
}

export async function getMixingEntryLinks(entryId: string) {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM mixing_pyrolysis_links WHERE mixing_entry_id = ?",
    [entryId],
  );
  return rows.map(rowToMixingPyrolysisLink);
}

export async function toMixingEntryView(entry: MixingEntry): Promise<MixingEntryView> {
  const links = await getMixingEntryLinks(entry.id);

  return {
    id: entry.id,
    serverId: entry.serverId,
    operatorId: entry.operatorId,
    startedAt: entry.startedAt,
    status: entry.status,
    farmId: entry.farmId,
    farmName: entry.farmName,
    locationLat: entry.locationLat,
    locationLng: entry.locationLng,
    locationAddress: entry.locationAddress,
    materialType: entry.materialType as MixingMaterialType | null,
    materialToBiocharRatio: entry.materialToBiocharRatio,
    comment: entry.comment,
    biocharPhotoLocalUri: entry.biocharPhotoLocalUri,
    biocharPhotoUrl: entry.biocharPhotoUrl,
    biocharPhotoMetadata: parseMetadata(entry.biocharPhotoMetadataJson),
    substratePhotoLocalUri: entry.substratePhotoLocalUri,
    substratePhotoUrl: entry.substratePhotoUrl,
    substratePhotoMetadata: parseMetadata(entry.substratePhotoMetadataJson),
    mixingPhotoLocalUri: entry.mixingPhotoLocalUri,
    mixingPhotoUrl: entry.mixingPhotoUrl,
    mixingPhotoMetadata: parseMetadata(entry.mixingPhotoMetadataJson),
    bagCode: entry.bagCode,
    biocharKg: entry.biocharKg,
    buyerName: entry.buyerName,
    buyerContact: entry.buyerContact,
    bagScans: parseBagScans(entry.bagScansJson),
    kilnUse: entry.kilnUse,
    uploadStatus: entry.uploadStatus,
    syncError: entry.syncError,
    reviewStatus: entry.reviewStatus,
    reviewerNotes: entry.reviewerNotes,
    pyrolysisLinks: links.map((link) => ({
      id: link.id,
      pyrolysisBatchServerId: link.pyrolysisBatchServerId,
      pyrolysisBatchLocalId: link.pyrolysisBatchLocalId,
      kontikkiCode: link.kontikkiCode,
      batchNumber: link.batchNumber,
      zoneName: link.zoneName,
      protocol: link.protocol,
      productionBatchId: link.productionBatchId,
    })),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

/** True once the operator has entered something, ignoring the automatic GPS fix. */
export function mixingDraftHasContent(entry: MixingEntryView): boolean {
  return Boolean(
    entry.farmId ||
      entry.farmName?.trim() ||
      entry.materialType ||
      (entry.materialToBiocharRatio != null && !Number.isNaN(entry.materialToBiocharRatio)) ||
      entry.comment?.trim() ||
      entry.biocharPhotoLocalUri ||
      entry.biocharPhotoUrl ||
      entry.substratePhotoLocalUri ||
      entry.substratePhotoUrl ||
      entry.mixingPhotoLocalUri ||
      entry.mixingPhotoUrl ||
      entry.bagCode?.trim() ||
      entry.buyerName?.trim() ||
      entry.pyrolysisLinks.length > 0,
  );
}

export function mixingDraftSubtitle(entry: MixingEntryView): string {
  return [
    entry.farmName?.trim() || "Farm not chosen",
    entry.materialType ? mixingMaterialLabel(entry.materialType) : null,
    entry.pyrolysisLinks.length > 0
      ? `${entry.pyrolysisLinks.length} pyrolysis batch${entry.pyrolysisLinks.length === 1 ? "" : "es"}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export async function refreshMixingReviewStatuses() {
  const remote = await backendFetch<MixingEntryRecord[]>("/mixing-entries");
  const byServerId = new Map(remote.map((row) => [row.id, row] as const));
  if (byServerId.size === 0) return;

  const db = await getDb();
  const rows = await db.getAllAsync<any>("SELECT * FROM mixing_entries");

  for (const row of rows) {
    const entry = rowToMixingEntry(row);
    if (!entry.serverId) continue;
    const next = byServerId.get(entry.serverId);
    if (!next) continue;
    const reviewStatus = next.entry_status?.status ?? "pending_review";
    const reviewerNotes = next.entry_status?.reviewer_notes ?? null;
    if (entry.reviewStatus === reviewStatus && entry.reviewerNotes === reviewerNotes) {
      continue;
    }

    await db.runAsync(
      "UPDATE mixing_entries SET review_status = ?, reviewer_notes = ? WHERE id = ?",
      [reviewStatus, reviewerNotes, entry.id],
    );
  }
}

export async function createMixingEntryLocal(operatorId: string): Promise<string> {
  const db = await getDb();
  const now = Date.now();
  const startedAt = getCurrentIST();
  const entryId = generateId();

  const row = mixingEntryToRow({
    serverId: null,
    operatorId,
    startedAt,
    status: "draft",
    farmId: null,
    farmName: null,
    locationLat: null,
    locationLng: null,
    locationAddress: null,
    materialType: null,
    materialToBiocharRatio: null,
    comment: null,
    biocharPhotoLocalUri: null,
    biocharPhotoUrl: null,
    biocharPhotoMetadataJson: null,
    substratePhotoLocalUri: null,
    substratePhotoUrl: null,
    substratePhotoMetadataJson: null,
    mixingPhotoLocalUri: null,
    mixingPhotoUrl: null,
    mixingPhotoMetadataJson: null,
    bagCode: null,
    biocharKg: null,
    buyerName: null,
    buyerContact: null,
    bagScansJson: null,
    kilnUse: null,
    reviewStatus: null,
    reviewerNotes: null,
    uploadStatus: LOCAL_SYNC_STATUS,
    syncError: null,
    createdAt: now,
    updatedAt: now,
  });

  const { sql, args } = buildInsert("mixing_entries", { id: entryId, ...row });
  await db.runAsync(sql, args);

  return entryId;
}

/** Removes a mixing entry that was never submitted. */
export async function deleteMixingDraft(entryId: string) {
  const entry = await findEntryOrThrow(entryId);
  if (entry.status !== "draft" || entry.serverId) {
    throw new Error("This entry has already been submitted.");
  }
  if (entry.uploadStatus === "pending" || entry.uploadStatus === "syncing" || entry.uploadStatus === "synced") {
    throw new Error("This entry has already been submitted.");
  }
  const db = await getDb();
  await db.runAsync("DELETE FROM mixing_pyrolysis_links WHERE mixing_entry_id = ?", [entryId]);
  await db.runAsync(
    "DELETE FROM sync_queue WHERE entity_type = ? AND entity_local_id = ?",
    ["mixing_entry", entryId],
  );
  await db.runAsync("DELETE FROM mixing_entries WHERE id = ?", [entryId]);
}

export type MixingEntryUpdate = {
  farmId?: string | null;
  farmName?: string | null;
  locationLat?: number | null;
  locationLng?: number | null;
  locationAddress?: string | null;
  materialType?: MixingMaterialType | null;
  materialToBiocharRatio?: number | null;
  comment?: string | null;
  biocharPhotoLocalUri?: string | null;
  biocharPhotoUrl?: string | null;
  biocharPhotoMetadata?: FieldPhotoMetadata | null;
  substratePhotoLocalUri?: string | null;
  substratePhotoUrl?: string | null;
  substratePhotoMetadata?: FieldPhotoMetadata | null;
  mixingPhotoLocalUri?: string | null;
  mixingPhotoUrl?: string | null;
  mixingPhotoMetadata?: FieldPhotoMetadata | null;
  bagCode?: string | null;
  biocharKg?: number | null;
  buyerName?: string | null;
  buyerContact?: string | null;
  bagScans?: MixingBagScan[] | null;
  kilnUse?: "hub" | "mobile" | null;
};

export async function updateMixingEntryLocal(entryId: string, patch: MixingEntryUpdate) {
  const db = await getDb();
  const columns: Record<string, unknown> = {};

  if (patch.farmId !== undefined) columns.farm_id = patch.farmId;
  if (patch.farmName !== undefined) columns.farm_name = patch.farmName;
  if (patch.locationLat !== undefined) columns.location_lat = patch.locationLat;
  if (patch.locationLng !== undefined) columns.location_lng = patch.locationLng;
  if (patch.locationAddress !== undefined) columns.location_address = patch.locationAddress;
  if (patch.materialType !== undefined) columns.material_type = patch.materialType;
  if (patch.materialToBiocharRatio !== undefined) {
    columns.material_to_biochar_ratio = patch.materialToBiocharRatio;
  }
  if (patch.comment !== undefined) columns.comment = patch.comment;
  if (patch.biocharPhotoLocalUri !== undefined) {
    columns.biochar_photo_local_uri = patch.biocharPhotoLocalUri;
  }
  if (patch.biocharPhotoUrl !== undefined) {
    columns.biochar_photo_url = patch.biocharPhotoUrl;
  }
  if (patch.biocharPhotoMetadata !== undefined) {
    columns.biochar_photo_metadata_json = patch.biocharPhotoMetadata
      ? JSON.stringify(patch.biocharPhotoMetadata)
      : null;
  }
  if (patch.substratePhotoLocalUri !== undefined) {
    columns.substrate_photo_local_uri = patch.substratePhotoLocalUri;
  }
  if (patch.substratePhotoUrl !== undefined) {
    columns.substrate_photo_url = patch.substratePhotoUrl;
  }
  if (patch.substratePhotoMetadata !== undefined) {
    columns.substrate_photo_metadata_json = patch.substratePhotoMetadata
      ? JSON.stringify(patch.substratePhotoMetadata)
      : null;
  }
  if (patch.mixingPhotoLocalUri !== undefined) {
    columns.mixing_photo_local_uri = patch.mixingPhotoLocalUri;
  }
  if (patch.mixingPhotoUrl !== undefined) {
    columns.mixing_photo_url = patch.mixingPhotoUrl;
  }
  if (patch.mixingPhotoMetadata !== undefined) {
    columns.mixing_photo_metadata_json = patch.mixingPhotoMetadata
      ? JSON.stringify(patch.mixingPhotoMetadata)
      : null;
  }
  if (patch.bagCode !== undefined) columns.bag_code = patch.bagCode;
  if (patch.biocharKg !== undefined) columns.biochar_kg = patch.biocharKg;
  if (patch.buyerName !== undefined) columns.buyer_name = patch.buyerName;
  if (patch.buyerContact !== undefined) columns.buyer_contact = patch.buyerContact;
  if (patch.bagScans !== undefined) {
    columns.bag_scans_json = patch.bagScans?.length ? JSON.stringify(patch.bagScans) : null;
  }
  if (patch.kilnUse !== undefined) columns.kiln_use = patch.kilnUse;
  columns.updated_at = Date.now();

  const { sql, args } = buildUpdate("mixing_entries", columns, "id = ?", [entryId]);
  await db.runAsync(sql, args);
}

export async function setMixingPyrolysisLinks(
  entryId: string,
  selected: SelectablePyrolysisBatch[],
) {
  const db = await getDb();

  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM mixing_pyrolysis_links WHERE mixing_entry_id = ?", [entryId]);

    for (const batch of selected) {
      const row = mixingPyrolysisLinkToRow({
        mixingEntryId: entryId,
        pyrolysisBatchServerId: batch.id,
        pyrolysisBatchLocalId: batch.localBatchId ?? null,
        kontikkiCode: batch.kontikki_code ?? null,
        batchNumber: batch.batch_number ?? null,
        zoneName: batch.zone_name ?? null,
        protocol: batch.protocol ?? null,
        productionBatchId: batch.production_batch_id ?? null,
      });
      const { sql, args } = buildInsert("mixing_pyrolysis_links", { id: generateId(), ...row });
      await db.runAsync(sql, args);
    }

    await db.runAsync("UPDATE mixing_entries SET updated_at = ? WHERE id = ?", [
      Date.now(),
      entryId,
    ]);
  });
}

export type MobileRunsForFarmer = {
  runs: SelectablePyrolysisBatch[];
  unsyncedCount: number;
  mixedRegistries: boolean;
  /** False when the phone could not ask the server which runs are already mixed. */
  serverChecked: boolean;
};

/** Kiln runs already stored on a mixing entry other than this one. */
async function serverClaimedRunIds(exceptServerEntryId: string | null): Promise<{
  ids: Set<string>;
  checked: boolean;
}> {
  try {
    const remote = await backendFetch<MixingEntryRecord[]>("/mixing-entries");
    const ids = new Set<string>();
    for (const row of remote) {
      if (exceptServerEntryId && row.id === exceptServerEntryId) continue;
      for (const link of row.pyrolysis_links ?? []) {
        if (link.pyrolysis_batch_id) ids.add(link.pyrolysis_batch_id);
      }
    }
    return { ids, checked: true };
  } catch {
    return { ids: new Set(), checked: false };
  }
}

/** Finished mobile kiln runs for this farmer that are not already on another mix. */
export async function listUnmixedMobileRunsForFarmer(
  farmId: string,
  currentEntryId: string,
): Promise<MobileRunsForFarmer> {
  const db = await getDb();
  const uses = await directoryKilnUses();
  const current = await db.getFirstAsync<{ server_id: string | null }>(
    "SELECT server_id FROM mixing_entries WHERE id = ?",
    [currentEntryId],
  );
  const serverClaimed = await serverClaimedRunIds(current?.server_id ?? null);
  const claimed = await db.getAllAsync<{ pyrolysis_batch_server_id: string }>(
    `SELECT pyrolysis_batch_server_id FROM mixing_pyrolysis_links WHERE mixing_entry_id != ?`,
    [currentEntryId],
  );
  const claimedIds = new Set([
    ...claimed.map((row) => row.pyrolysis_batch_server_id),
    ...serverClaimed.ids,
  ]);
  const rows = await db.getAllAsync<{
    server_id: string | null;
    id: string;
    kontikki_id: string;
    kontikki_code: string;
    batch_number: string | null;
    zone_name: string | null;
    protocol: "csi" | "rainbow";
  }>(
    `SELECT server_id, id, kontikki_id, kontikki_code, batch_number, zone_name, 'csi' AS protocol
     FROM pyrolysis_batches
     WHERE submission_status = 'submitted' AND source_farm_id = ?
     UNION ALL
     SELECT server_id, id, kontikki_id, kontikki_code, batch_number, zone_name, 'rainbow' AS protocol
     FROM rainbow_pyrolysis_batches
     WHERE submission_status = 'submitted' AND source_farm_id = ?`,
    [farmId, farmId],
  );
  const mobileRows = rows.filter((row) => uses.useByKontikki.get(row.kontikki_id) === "mobile");
  const unsyncedCount = mobileRows.filter((row) => !row.server_id).length;
  const runs = mobileRows.flatMap((row) => {
    if (!row.server_id || claimedIds.has(row.server_id)) return [];
    const batch: SelectablePyrolysisBatch = {
      id: row.server_id,
      batch_number: row.batch_number,
      kontikki_id: row.kontikki_id,
      kontikki_code: row.kontikki_code,
      zone_name: row.zone_name,
      protocol: row.protocol,
      source: "local",
      localBatchId: row.id,
    };
    return [batch];
  });
  const protocols = new Set(runs.map((run) => run.protocol));
  return {
    runs,
    unsyncedCount,
    mixedRegistries: protocols.size > 1,
    serverChecked: serverClaimed.checked,
  };
}

export async function listMobileKilnRunFarmers(): Promise<
  Array<{ id: string; farmer_name: string }>
> {
  const db = await getDb();
  const uses = await directoryKilnUses();
  const rows = await db.getAllAsync<{
    source_farm_id: string;
    source_farm_name: string | null;
    kontikki_id: string;
  }>(
    `SELECT source_farm_id, source_farm_name, kontikki_id
     FROM pyrolysis_batches
     WHERE submission_status = 'submitted' AND source_farm_id IS NOT NULL
     UNION ALL
     SELECT source_farm_id, source_farm_name, kontikki_id
     FROM rainbow_pyrolysis_batches
     WHERE submission_status = 'submitted' AND source_farm_id IS NOT NULL`,
  );
  const byId = new Map<string, { id: string; farmer_name: string }>();
  for (const row of rows) {
    if (uses.useByKontikki.get(row.kontikki_id) !== "mobile") continue;
    if (!row.source_farm_id || byId.has(row.source_farm_id)) continue;
    byId.set(row.source_farm_id, {
      id: row.source_farm_id,
      farmer_name: row.source_farm_name?.trim() || "Farmer",
    });
  }
  return [...byId.values()].sort((a, b) => a.farmer_name.localeCompare(b.farmer_name));
}

export function validateMixingEntry(view: MixingEntryView): string[] {
  const errors: string[] = [];

  if (!view.farmId) {
    errors.push(
      view.kilnUse === "mobile"
        ? "Select a farmer who already finished a kiln run."
        : "Choose the farmer this mix is for.",
    );
  }
  if (view.locationLat == null || view.locationLng == null) {
    errors.push("Capture mixing location (GPS or map).");
  }
  const mobileMix = view.kilnUse === "mobile";
  if (mobileMix && view.pyrolysisLinks.length === 0) {
    errors.push("Select the finished kiln runs in this mix.");
  }
  if (!mobileMix && view.bagScans.length === 0) {
    errors.push("Scan the QR on each packed biochar bag.");
  }
  if (!mobileMix && view.pyrolysisLinks.length === 0) {
    errors.push("The scanned bags are not linked to a kiln run.");
  }
  if (!view.biocharPhotoLocalUri) errors.push("Biochar photo is required.");
  if (!view.materialType) errors.push("Select mixing material.");
  if (view.materialToBiocharRatio == null || Number.isNaN(view.materialToBiocharRatio)) {
    errors.push("Enter material-to-biochar ratio.");
  }
  if (!view.substratePhotoLocalUri) errors.push("Substrate material photo is required.");
  if (!view.mixingPhotoLocalUri) errors.push("Mixing photo is required.");
  if (!mobileMix && view.pyrolysisLinks.some((link) => link.protocol === "rainbow")) {
    errors.push(
      ...rainbowDeliveryProblems({
        bagCode: view.bagCode,
        bagQrCodes: view.bagScans.map((scan) => scan.qrCode),
        biocharKg:
          view.bagScans.length > 0
            ? view.bagScans.reduce((sum, scan) => sum + scan.weightKg, 0)
            : view.biocharKg,
        buyerName: view.buyerName,
        buyerContact: view.buyerContact,
        address: view.locationAddress,
        productionBatchIds:
          view.bagScans.length > 0
            ? view.bagScans.map((scan) => scan.productionBatchId || scan.productionBatchLabel)
            : view.pyrolysisLinks
                .filter((link) => link.protocol === "rainbow")
                .map((link) => link.productionBatchId),
      }),
    );
  }

  return errors;
}

export async function submitMixingEntry(entryId: string) {
  const db = await getDb();
  const entry = await findEntryOrThrow(entryId);
  const view = await toMixingEntryView(entry);
  const errors = validateMixingEntry(view);

  if (errors.length) {
    throw new Error(errors.join("\n"));
  }

  await db.runAsync(
    "UPDATE mixing_entries SET status = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    ["submitted", "pending", Date.now(), entryId],
  );

  const existing = await db.getAllAsync<any>(
    "SELECT * FROM sync_queue WHERE entity_type = ? AND entity_local_id = ?",
    ["mixing_entry", entryId],
  );

  const failed = existing.find((item) => item.status === "failed");

  if (failed) {
    await db.runAsync(
      "UPDATE sync_queue SET status = ?, retries = ?, error_message = NULL WHERE id = ?",
      ["pending", 0, failed.id],
    );
  } else if (existing.length === 0) {
    const row = syncQueueItemToRow({
      entityType: "mixing_entry",
      entityLocalId: entryId,
      operation: "create",
      status: "pending",
      retries: 0,
      errorMessage: null,
      createdAt: Date.now(),
    });
    const { sql, args } = buildInsert("sync_queue", { id: generateId(), ...row });
    await db.runAsync(sql, args);
  }

  void triggerBackgroundSync();
}

export async function fetchAvailablePyrolysisBatches(): Promise<SelectablePyrolysisBatch[]> {
  const cachedIds = await directoryKontikkiIds();
  const allowedKontikkiIds =
    cachedIds ??
    new Set((await fetchMobileNetworkOverview()).kontikkis.map((row) => row.id));

  let serverRows: AvailableMixingPyrolysisBatch[] = [];

  try {
    serverRows = await backendFetch<AvailableMixingPyrolysisBatch[]>(
      "/mixing-entries/available-pyrolysis-batches",
    );
  } catch {
    serverRows = [];
  }

  const db = await getDb();
  const localBatchRows = await db.getAllAsync<any>(
    "SELECT * FROM pyrolysis_batches WHERE pyrolysis_completed = 1",
  );
  const localRows = localBatchRows.map(rowToPyrolysisBatch);

  const byServerId = new Map<string, SelectablePyrolysisBatch>();

  for (const row of serverRows) {
    if (!allowedKontikkiIds.has(row.kontikki_id)) continue;
    byServerId.set(row.id, { ...row, source: "server" });
  }

  for (const row of localRows) {
    if (!row.serverId || !allowedKontikkiIds.has(row.kontikkiId)) continue;
    const existing = byServerId.get(row.serverId);
    if (existing) {
      existing.localBatchId = row.id;
      existing.sample_qr_code = existing.sample_qr_code || row.sampleQrCode || null;
      existing.generated_batch_code = existing.generated_batch_code || row.generatedBatchCode || null;
      existing.production_batch_code =
        existing.production_batch_code || row.generatedBatchCode || null;
      continue;
    }

    byServerId.set(row.serverId, {
      id: row.serverId,
      batch_number: row.batchNumber ?? null,
      kontikki_id: row.kontikkiId,
      kontikki_code: row.kontikkiCode,
      zone_name: row.zoneName ?? null,
      yield_percent: row.yieldPercent ?? null,
      sample_qr_code: row.sampleQrCode ?? null,
      generated_batch_code: row.generatedBatchCode ?? null,
      production_batch_code: row.generatedBatchCode ?? null,
      protocol: "csi",
      source: "local",
      localBatchId: row.id,
    });
  }

  const rainbowRows = await db.getAllAsync<{
    server_id: string;
    id: string;
    kontikki_id: string;
    kontikki_code: string;
    batch_number: string | null;
    generated_batch_code: string | null;
    sample_qr_code: string | null;
    zone_name: string | null;
    yield_percent: number | null;
  }>(
    `SELECT server_id, id, kontikki_id, kontikki_code, batch_number, generated_batch_code,
            sample_qr_code, zone_name, yield_percent
     FROM rainbow_pyrolysis_batches
     WHERE submission_status = 'submitted' AND server_id IS NOT NULL`,
  );
  for (const row of rainbowRows) {
    if (!allowedKontikkiIds.has(row.kontikki_id)) continue;
    const existing = byServerId.get(row.server_id);
    if (existing) {
      existing.localBatchId = existing.localBatchId ?? row.id;
      existing.sample_qr_code = existing.sample_qr_code || row.sample_qr_code;
      existing.generated_batch_code = existing.generated_batch_code || row.generated_batch_code;
      existing.production_batch_code = existing.production_batch_code || row.generated_batch_code;
      existing.protocol = existing.protocol ?? "rainbow";
      continue;
    }
    if (serverRows.length > 0) continue;
    byServerId.set(row.server_id, {
      id: row.server_id,
      batch_number: row.batch_number,
      kontikki_id: row.kontikki_id,
      kontikki_code: row.kontikki_code,
      zone_name: row.zone_name,
      yield_percent: row.yield_percent,
      sample_qr_code: row.sample_qr_code,
      generated_batch_code: row.generated_batch_code,
      production_batch_code: row.generated_batch_code,
      protocol: "rainbow",
      source: "local",
      localBatchId: row.id,
    });
  }

  return Array.from(byServerId.values()).sort((a, b) =>
    (b.batch_number ?? b.kontikki_code).localeCompare(a.batch_number ?? a.kontikki_code),
  );
}

export async function syncMixingEntry(entry: MixingEntry) {
  const db = await getDb();
  const view = await toMixingEntryView(entry);

  if (view.serverId) {
    return;
  }

  if (!view.materialType) {
    throw new Error("Material type is required before sync.");
  }

  const mobileMix = view.kilnUse === "mobile";
  if (mobileMix && view.pyrolysisLinks.length === 0) {
    throw new Error("Select the finished kiln runs in this mix.");
  }
  if (!mobileMix && view.pyrolysisLinks.length === 0) {
    throw new Error("At least one pyrolysis batch must be linked before sync.");
  }

  const uploadedPhotos = await uploadMixingEntryPhotos(entry.id, {
    biochar_photo_local_uri: view.biocharPhotoLocalUri,
    biochar_photo_url: view.biocharPhotoUrl,
    substrate_photo_local_uri: view.substratePhotoLocalUri,
    substrate_photo_url: view.substratePhotoUrl,
    mixing_photo_local_uri: view.mixingPhotoLocalUri,
    mixing_photo_url: view.mixingPhotoUrl,
  });

  const payload: CreateMixingEntryPayload = {
    started_at: view.startedAt,
    farm_id: view.farmId,
    farm_name: view.farmName,
    location_lat: view.locationLat,
    location_lng: view.locationLng,
    location_address: view.locationAddress,
    material_type: view.materialType,
    material_to_biochar_ratio: view.materialToBiocharRatio,
    comment: view.comment,
    biochar_photo_url: uploadedPhotos.biochar_photo_url,
    biochar_photo_metadata: view.biocharPhotoMetadata,
    substrate_photo_url: uploadedPhotos.substrate_photo_url,
    substrate_photo_metadata: view.substratePhotoMetadata,
    mixing_photo_url: uploadedPhotos.mixing_photo_url,
    mixing_photo_metadata: view.mixingPhotoMetadata,
    bag_code: mobileMix ? null : view.bagCode,
    bag_qr_codes: mobileMix ? [] : view.bagScans.map((scan) => scan.qrCode),
    biochar_kg: mobileMix
      ? null
      : view.bagScans.length
        ? view.bagScans.reduce((sum, scan) => sum + scan.weightKg, 0)
        : view.biocharKg,
    buyer_name: mobileMix ? null : view.buyerName,
    buyer_contact: mobileMix ? null : view.buyerContact,
    kiln_use: mobileMix ? "mobile" : null,
    pyrolysis_batch_ids: mobileMix
      ? [...new Set(view.pyrolysisLinks.map((link) => link.pyrolysisBatchServerId))]
      : view.bagScans.some((scan) => scan.pyrolysisBatchServerId)
        ? [
            ...new Set(
              view.bagScans
                .map((scan) => scan.pyrolysisBatchServerId)
                .filter((id): id is string => Boolean(id)),
            ),
          ]
        : view.pyrolysisLinks.map((link) => link.pyrolysisBatchServerId),
  };

  const created = await backendFetch<MixingEntryRecord>("/mixing-entries", {
    method: "POST",
    body: JSON.stringify(toPostgresJson(payload)),
  });

  const fresh = await findEntryOrThrow(entry.id);

  await db.runAsync(
    `UPDATE mixing_entries SET
      server_id = ?, status = ?, sync_status = ?, sync_error = NULL,
      review_status = ?, reviewer_notes = ?,
      biochar_photo_url = ?, substrate_photo_url = ?, mixing_photo_url = ?,
      biochar_kg = ?,
      updated_at = ?
     WHERE id = ?`,
    [
      created.id,
      "synced",
      "synced",
      created.entry_status?.status ?? "pending_review",
      created.entry_status?.reviewer_notes ?? null,
      uploadedPhotos.biochar_photo_url ?? fresh.biocharPhotoUrl,
      uploadedPhotos.substrate_photo_url ?? fresh.substratePhotoUrl,
      uploadedPhotos.mixing_photo_url ?? fresh.mixingPhotoUrl,
      created.biochar_kg ?? fresh.biocharKg,
      Date.now(),
      entry.id,
    ],
  );
  await stampUploadedAt(db, "mixing_entries", entry.id, serverUploadedAt(created));
}
