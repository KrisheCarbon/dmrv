import {
  toPostgresJson,
  type ApplicationEntryRecord,
  type ApplicationFarmerOption,
  type ApplicationMediaType,
  type AvailableApplicationPyrolysisBatch,
  type CreateApplicationEntryPayload,
  type FieldPhotoMetadata,
  type GeoPoint,
  normalizeBagQrCode,
} from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { serverUploadedAt, stampUploadedAt } from "../database/uploadStamp";
import { buildInsert, buildUpdate, generateId } from "../database/sqlHelpers";
import {
  applicationEntryToRow,
  applicationPyrolysisLinkToRow,
  rowToApplicationBagLink,
  rowToApplicationEntry,
  rowToApplicationPyrolysisLink,
  rowToPyrolysisBatch,
  syncQueueItemToRow,
  type ApplicationEntry,
} from "../database/types";
import { backendFetch, fetchMobileNetworkOverview } from "./backendApi";
import { directoryKontikkiIds } from "./phoneDirectory";
import { uploadApplicationEntryMedia } from "../utils/applicationMediaUpload";
import { getPackedBag, syncPackedBag } from "./packingService";
import { getCurrentIST } from "./trustedtime";
import type { PackedBiocharBag } from "../database/types";
import AsyncStorage from "@react-native-async-storage/async-storage";

const LOCAL_SYNC_STATUS = "local";
const FARMERS_CACHE_KEY = "dmrv_application_farmers";

export type ApplicationPyrolysisLinkView = {
  id: string;
  pyrolysisBatchServerId: string;
  pyrolysisBatchLocalId: string | null;
  kontikkiCode: string | null;
  batchNumber: string | null;
  zoneName: string | null;
};

export type ApplicationEntryView = {
  id: string;
  serverId: string | null;
  operatorId: string;
  appliedAt: string;
  status: string;
  kilnUse: "hub" | "mobile" | null;
  farmId: string | null;
  farmName: string | null;
  farmFieldId: string | null;
  fieldCode: string | null;
  applicationBoundary: GeoPoint[];
  locationLat: number | null;
  locationLng: number | null;
  locationAddress: string | null;
  comment: string | null;
  buyerName: string | null;
  buyerContact: string | null;
  mixingEntryId: string | null;
  mediaType: ApplicationMediaType | null;
  mediaLocalUri: string | null;
  mediaUrl: string | null;
  mediaMetadata: FieldPhotoMetadata | null;
  uploadStatus: string;
  syncError: string | null;
  reviewStatus: string | null;
  reviewerNotes: string | null;
  pyrolysisLinks: ApplicationPyrolysisLinkView[];
  bagLinks: ApplicationBagLinkView[];
  createdAt: number;
  updatedAt: number;
};

export type ApplicationBagLinkView = {
  id: string;
  packedBagLocalId: string | null;
  qrCode: string;
  weightKg: number | null;
  productionBatchLabel: string | null;
  pyrolysisBatchServerId: string | null;
  kontikkiCode: string | null;
  batchNumber: string | null;
};

export type SelectablePyrolysisBatch = AvailableApplicationPyrolysisBatch & {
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

function parseBoundary(json: string | null | undefined): GeoPoint[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as GeoPoint[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function triggerBackgroundSync() {
  const { processSyncQueue } = await import("./syncService");
  void processSyncQueue();
}

async function findEntryOrThrow(entryId: string): Promise<ApplicationEntry> {
  const db = await getDb();
  const row = await db.getFirstAsync<any>(
    "SELECT * FROM application_entries WHERE id = ?",
    [entryId],
  );
  if (!row) {
    throw new Error(`Application entry with id ${entryId} not found`);
  }
  return rowToApplicationEntry(row);
}

export async function listApplicationEntries(operatorId: string): Promise<ApplicationEntry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM application_entries WHERE operator_id = ? ORDER BY created_at DESC",
    [operatorId],
  );
  return rows.map(rowToApplicationEntry);
}

export async function getApplicationEntry(entryId: string): Promise<ApplicationEntry> {
  return findEntryOrThrow(entryId);
}

export async function getApplicationEntryLinks(entryId: string) {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM application_pyrolysis_links WHERE application_entry_id = ?",
    [entryId],
  );
  return rows.map(rowToApplicationPyrolysisLink);
}

export async function getApplicationBagLinks(entryId: string) {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM application_bag_links WHERE application_entry_id = ?",
    [entryId],
  );
  return rows.map(rowToApplicationBagLink);
}

export async function toApplicationEntryView(
  entry: ApplicationEntry,
): Promise<ApplicationEntryView> {
  const links = await getApplicationEntryLinks(entry.id);
  const bags = await getApplicationBagLinks(entry.id);

  return {
    id: entry.id,
    serverId: entry.serverId,
    operatorId: entry.operatorId,
    appliedAt: entry.appliedAt,
    status: entry.status,
    kilnUse: entry.kilnUse ?? null,
    farmId: entry.farmId,
    farmName: entry.farmName,
    farmFieldId: entry.farmFieldId,
    fieldCode: entry.fieldCode,
    applicationBoundary: parseBoundary(entry.applicationBoundaryJson),
    locationLat: entry.locationLat,
    locationLng: entry.locationLng,
    locationAddress: entry.locationAddress,
    comment: entry.comment,
    buyerName: entry.buyerName,
    buyerContact: entry.buyerContact,
    mixingEntryId: entry.mixingEntryId ?? null,
    mediaType: entry.mediaType as ApplicationMediaType | null,
    mediaLocalUri: entry.mediaLocalUri,
    mediaUrl: entry.mediaUrl,
    mediaMetadata: parseMetadata(entry.mediaMetadataJson),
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
    })),
    bagLinks: bags.map((link) => ({
      id: link.id,
      packedBagLocalId: link.packedBagLocalId,
      qrCode: link.qrCode,
      weightKg: link.weightKg,
      productionBatchLabel: link.productionBatchLabel,
      pyrolysisBatchServerId: link.pyrolysisBatchServerId,
      kontikkiCode: link.kontikkiCode,
      batchNumber: link.batchNumber,
    })),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

/** True once the operator has entered something, ignoring the automatic GPS fix. */
export function applicationDraftHasContent(entry: ApplicationEntryView): boolean {
  return Boolean(
    entry.farmId ||
      entry.farmName?.trim() ||
      entry.farmFieldId ||
      entry.applicationBoundary.length > 0 ||
      entry.comment?.trim() ||
      entry.mediaLocalUri ||
      entry.mediaUrl ||
      entry.pyrolysisLinks.length > 0 ||
      entry.bagLinks.length > 0 ||
      entry.buyerName?.trim() ||
      entry.buyerContact?.trim() ||
      entry.mixingEntryId,
  );
}

export function applicationDraftSubtitle(entry: ApplicationEntryView): string {
  return [
    entry.farmName?.trim() || "Farmer not chosen",
    entry.fieldCode,
    entry.applicationBoundary.length >= 3 ? "Area drawn" : null,
    entry.bagLinks.length > 0
      ? `${entry.bagLinks.length} bag${entry.bagLinks.length === 1 ? "" : "s"}`
      : entry.pyrolysisLinks.length > 0
        ? `${entry.pyrolysisLinks.length} batch ID${entry.pyrolysisLinks.length === 1 ? "" : "s"}`
        : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export async function refreshApplicationReviewStatuses() {
  const remote = await backendFetch<ApplicationEntryRecord[]>("/application-entries");
  const byServerId = new Map(remote.map((row) => [row.id, row] as const));
  if (byServerId.size === 0) return;

  const db = await getDb();
  const rows = await db.getAllAsync<any>("SELECT * FROM application_entries");

  for (const row of rows) {
    const entry = rowToApplicationEntry(row);
    if (!entry.serverId) continue;
    const next = byServerId.get(entry.serverId);
    if (!next) continue;
    const reviewStatus = next.entry_status?.status ?? "pending_review";
    const reviewerNotes = next.entry_status?.reviewer_notes ?? null;
    if (entry.reviewStatus === reviewStatus && entry.reviewerNotes === reviewerNotes) {
      continue;
    }

    await db.runAsync(
      "UPDATE application_entries SET review_status = ?, reviewer_notes = ? WHERE id = ?",
      [reviewStatus, reviewerNotes, entry.id],
    );
  }
}

export async function loadApplicationFarmers(): Promise<ApplicationFarmerOption[]> {
  try {
    const farmers = await backendFetch<ApplicationFarmerOption[]>("/application-entries/farms");
    const options = (farmers ?? []).filter((farmer) => farmer.fields?.length);
    await AsyncStorage.setItem(FARMERS_CACHE_KEY, JSON.stringify(options));
    return options;
  } catch (err) {
    const cached = await AsyncStorage.getItem(FARMERS_CACHE_KEY);
    if (!cached) throw err;
    const parsed = JSON.parse(cached) as ApplicationFarmerOption[];
    return parsed.filter((farmer) => Array.isArray(farmer.fields) && farmer.fields.length > 0);
  }
}

export async function createApplicationEntryLocal(operatorId: string): Promise<string> {
  const db = await getDb();
  const now = Date.now();
  const appliedAt = getCurrentIST();
  const entryId = generateId();

  const row = applicationEntryToRow({
    serverId: null,
    operatorId,
    appliedAt,
    status: "draft",
    farmId: null,
    farmName: null,
    farmFieldId: null,
    fieldCode: null,
    applicationBoundaryJson: null,
    locationLat: null,
    locationLng: null,
    locationAddress: null,
    comment: null,
    buyerName: null,
    buyerContact: null,
    mediaType: null,
    mediaLocalUri: null,
    mediaUrl: null,
    mediaMetadataJson: null,
    reviewStatus: null,
    reviewerNotes: null,
    uploadStatus: LOCAL_SYNC_STATUS,
    syncError: null,
    createdAt: now,
    updatedAt: now,
  });

  const { sql, args } = buildInsert("application_entries", { id: entryId, ...row });
  await db.runAsync(sql, args);

  return entryId;
}

/** Removes an application entry that was never submitted. */
export async function deleteApplicationDraft(entryId: string) {
  const entry = await findEntryOrThrow(entryId);
  if (entry.status !== "draft" || entry.serverId) {
    throw new Error("This entry has already been submitted.");
  }
  if (entry.uploadStatus === "pending" || entry.uploadStatus === "syncing" || entry.uploadStatus === "synced") {
    throw new Error("This entry has already been submitted.");
  }
  const db = await getDb();
  await db.runAsync("DELETE FROM application_pyrolysis_links WHERE application_entry_id = ?", [entryId]);
  await db.runAsync(
    "DELETE FROM sync_queue WHERE entity_type = ? AND entity_local_id = ?",
    ["application_entry", entryId],
  );
  await db.runAsync("DELETE FROM application_entries WHERE id = ?", [entryId]);
}

export type ApplicationEntryUpdate = {
  farmId?: string | null;
  farmName?: string | null;
  farmFieldId?: string | null;
  fieldCode?: string | null;
  applicationBoundary?: GeoPoint[] | null;
  locationLat?: number | null;
  locationLng?: number | null;
  locationAddress?: string | null;
  comment?: string | null;
  kilnUse?: "hub" | "mobile" | null;
  buyerName?: string | null;
  buyerContact?: string | null;
  mixingEntryId?: string | null;
  mediaType?: ApplicationMediaType | null;
  mediaLocalUri?: string | null;
  mediaUrl?: string | null;
  mediaMetadata?: FieldPhotoMetadata | null;
};

export async function updateApplicationEntryLocal(
  entryId: string,
  patch: ApplicationEntryUpdate,
) {
  const db = await getDb();
  const columns: Record<string, unknown> = {};

  if (patch.farmId !== undefined) columns.farm_id = patch.farmId;
  if (patch.farmName !== undefined) columns.farm_name = patch.farmName;
  if (patch.farmFieldId !== undefined) columns.farm_field_id = patch.farmFieldId;
  if (patch.fieldCode !== undefined) columns.field_code = patch.fieldCode;
  if (patch.applicationBoundary !== undefined) {
    columns.application_boundary_json = patch.applicationBoundary?.length
      ? JSON.stringify(patch.applicationBoundary)
      : null;
  }
  if (patch.locationLat !== undefined) columns.location_lat = patch.locationLat;
  if (patch.locationLng !== undefined) columns.location_lng = patch.locationLng;
  if (patch.locationAddress !== undefined) columns.location_address = patch.locationAddress;
  if (patch.comment !== undefined) columns.comment = patch.comment;
  if (patch.kilnUse !== undefined) columns.kiln_use = patch.kilnUse;
  if (patch.buyerName !== undefined) columns.buyer_name = patch.buyerName;
  if (patch.buyerContact !== undefined) columns.buyer_contact = patch.buyerContact;
  if (patch.mixingEntryId !== undefined) columns.mixing_entry_id = patch.mixingEntryId;
  if (patch.mediaType !== undefined) columns.media_type = patch.mediaType;
  if (patch.mediaLocalUri !== undefined) columns.media_local_uri = patch.mediaLocalUri;
  if (patch.mediaUrl !== undefined) columns.media_url = patch.mediaUrl;
  if (patch.mediaMetadata !== undefined) {
    columns.media_metadata_json = patch.mediaMetadata
      ? JSON.stringify(patch.mediaMetadata)
      : null;
  }
  columns.updated_at = Date.now();

  const { sql, args } = buildUpdate("application_entries", columns, "id = ?", [entryId]);
  await db.runAsync(sql, args);
}

export async function setApplicationPyrolysisLinks(
  entryId: string,
  selected: SelectablePyrolysisBatch[],
) {
  const db = await getDb();

  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM application_pyrolysis_links WHERE application_entry_id = ?", [
      entryId,
    ]);

    for (const batch of selected) {
      const row = applicationPyrolysisLinkToRow({
        applicationEntryId: entryId,
        pyrolysisBatchServerId: batch.id,
        pyrolysisBatchLocalId: batch.localBatchId ?? null,
        kontikkiCode: batch.kontikki_code ?? null,
        batchNumber: batch.batch_number ?? null,
        zoneName: batch.zone_name ?? null,
      });
      const { sql, args } = buildInsert("application_pyrolysis_links", {
        id: generateId(),
        ...row,
      });
      await db.runAsync(sql, args);
    }

    await db.runAsync("UPDATE application_entries SET updated_at = ? WHERE id = ?", [
      Date.now(),
      entryId,
    ]);
  });
}

export async function setApplicationBagLinks(entryId: string, bags: PackedBiocharBag[]) {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM application_bag_links WHERE application_entry_id = ?", [
      entryId,
    ]);
    for (const bag of bags) {
      const { sql, args } = buildInsert("application_bag_links", {
        id: generateId(),
        application_entry_id: entryId,
        packed_bag_local_id: bag.id,
        packed_bag_server_id: bag.serverId,
        qr_code: bag.qrCode,
        weight_kg: bag.weightKg,
        production_batch_label: bag.productionBatchLabel,
        pyrolysis_batch_server_id: bag.pyrolysisBatchServerId,
        kontikki_code: bag.kontikkiCode,
        batch_number: bag.batchNumber,
      });
      await db.runAsync(sql, args);
    }
    await db.runAsync("UPDATE application_entries SET updated_at = ? WHERE id = ?", [
      Date.now(),
      entryId,
    ]);
  });
}

export async function removeApplicationBagLink(entryId: string, qrCode: string) {
  const db = await getDb();
  await db.runAsync(
    "DELETE FROM application_bag_links WHERE application_entry_id = ? AND qr_code = ?",
    [entryId, qrCode],
  );
  await db.runAsync("UPDATE application_entries SET updated_at = ? WHERE id = ?", [
    Date.now(),
    entryId,
  ]);
}

export async function bagAlreadyDelivered(qr: string, exceptEntryId: string): Promise<boolean> {
  const normalized = normalizeBagQrCode(qr);
  if (!normalized) return false;
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT application_entry_id, qr_code FROM application_bag_links",
  );
  return rows.some(
    (row) =>
      normalizeBagQrCode(row.qr_code) === normalized && row.application_entry_id !== exceptEntryId,
  );
}

export function validateApplicationEntry(view: ApplicationEntryView): string[] {
  const errors: string[] = [];

  if (!view.farmId) errors.push("Select the farmer.");
  if (!view.farmFieldId) errors.push("Select the farm plot.");
  if (view.applicationBoundary.length < 3) {
    errors.push("Draw where the biochar was applied on the farm.");
  }
  if ((view.kilnUse === "hub" || view.kilnUse === "mobile") && !view.mixingEntryId) {
    errors.push("Select the mixed biochar for this farmer.");
  }
  if (
    view.kilnUse !== "mobile" &&
    view.kilnUse !== "hub" &&
    view.bagLinks.length === 0 &&
    view.pyrolysisLinks.length === 0
  ) {
    errors.push("Select a kiln run, or scan a bag QR.");
  }
  if (!view.mediaLocalUri || !view.mediaType) {
    errors.push("Capture a photo or video.");
  }
  if (view.kilnUse !== "mobile" && view.kilnUse !== "hub" && view.bagLinks.length > 0) {
    const delivered = view.bagLinks.reduce((sum, link) => sum + (link.weightKg ?? 0), 0);
    if (!(delivered > 0)) errors.push("Each scanned bag needs a weight in kilograms.");
    const batches = new Set(
      view.bagLinks.map((link) => link.productionBatchLabel).filter((label) => label),
    );
    if (batches.size > 1) {
      errors.push("Scan bags from one production batch on this delivery.");
    }
    if (!view.buyerName?.trim()) errors.push("Enter the buyer's name.");
    if (!view.buyerContact?.trim()) errors.push("Enter the buyer's phone or contact.");
  }

  return errors;
}

export async function submitApplicationEntry(entryId: string) {
  const db = await getDb();
  const entry = await findEntryOrThrow(entryId);
  const view = await toApplicationEntryView(entry);
  const errors = validateApplicationEntry(view);

  if (errors.length) {
    throw new Error(errors.join("\n"));
  }

  await db.runAsync(
    "UPDATE application_entries SET status = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    ["submitted", "pending", Date.now(), entryId],
  );

  const existing = await db.getAllAsync<any>(
    "SELECT * FROM sync_queue WHERE entity_type = ? AND entity_local_id = ?",
    ["application_entry", entryId],
  );

  const failed = existing.find((item) => item.status === "failed");

  if (failed) {
    await db.runAsync(
      "UPDATE sync_queue SET status = ?, retries = ?, error_message = NULL WHERE id = ?",
      ["pending", 0, failed.id],
    );
  } else if (existing.length === 0) {
    const row = syncQueueItemToRow({
      entityType: "application_entry",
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

  let serverRows: AvailableApplicationPyrolysisBatch[] = [];

  try {
    serverRows = await backendFetch<AvailableApplicationPyrolysisBatch[]>(
      "/application-entries/available-pyrolysis-batches",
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
      source: "local",
      localBatchId: row.id,
    });
  }

  return Array.from(byServerId.values()).sort((a, b) =>
    (b.batch_number ?? b.kontikki_code).localeCompare(a.batch_number ?? a.kontikki_code),
  );
}

export async function syncApplicationEntry(entry: ApplicationEntry) {
  const db = await getDb();
  const view = await toApplicationEntryView(entry);

  if (view.serverId) {
    return;
  }

  if (!view.mediaType) {
    throw new Error("Media type is required before sync.");
  }

  for (const link of view.bagLinks) {
    if (!link.packedBagLocalId) continue;
    const packed = await getPackedBag(link.packedBagLocalId);
    if (packed && packed.status !== "submitted" && !packed.serverId) {
      throw new Error(`Save packed bag ${link.qrCode} before this application.`);
    }
    if (packed && !packed.serverId) {
      await syncPackedBag(packed);
    }
  }

  let mixingServerId: string | null = null;
  let mixingRegistry: "csi" | "rainbow" | null = null;
  if (view.kilnUse === "hub" || view.kilnUse === "mobile") {
    if (!view.mixingEntryId) {
      throw new Error("Select the mixed biochar for this farmer.");
    }
    const mix = await db.getFirstAsync<{
      server_id: string | null;
      protocol: string | null;
    }>(
      `SELECT e.server_id,
              (SELECT protocol FROM mixing_pyrolysis_links
                WHERE mixing_entry_id = e.id AND protocol IS NOT NULL
                LIMIT 1) AS protocol
       FROM mixing_entries e
       WHERE e.id = ?`,
      [view.mixingEntryId],
    );
    if (!mix?.server_id) {
      throw new Error("Sync the mixing entry before this application.");
    }
    mixingServerId = mix.server_id;
    mixingRegistry = mix.protocol === "rainbow" ? "rainbow" : "csi";
  } else if (
    view.kilnUse !== "mobile" &&
    view.bagLinks.length === 0 &&
    view.pyrolysisLinks.length === 0
  ) {
    throw new Error("Select a kiln run, or scan a bag QR, before sync.");
  }

  const uploadedMedia = await uploadApplicationEntryMedia(entry.id, {
    media_type: view.mediaType,
    media_local_uri: view.mediaLocalUri,
    media_url: view.mediaUrl,
  });

  const payload: CreateApplicationEntryPayload = {
    applied_at: view.appliedAt,
    farm_id: view.farmId,
    farm_name: view.farmName,
    farm_field_id: view.farmFieldId,
    field_code: view.fieldCode,
    application_boundary: view.applicationBoundary,
    location_lat: view.locationLat,
    location_lng: view.locationLng,
    location_address: view.locationAddress,
    comment: view.comment,
    buyer_name: view.kilnUse === "mobile" || view.kilnUse === "hub" ? null : view.buyerName,
    buyer_contact: view.kilnUse === "mobile" || view.kilnUse === "hub" ? null : view.buyerContact,
    bag_qr_codes:
      view.kilnUse === "mobile" || view.kilnUse === "hub"
        ? []
        : view.bagLinks.map((link) => link.qrCode),
    kiln_use: view.kilnUse,
    mixing_entry_id: mixingServerId,
    mixing_registry: mixingRegistry,
    media_type: view.mediaType,
    media_url: uploadedMedia.media_url,
    media_metadata: view.mediaMetadata,
    pyrolysis_batch_ids:
      view.kilnUse === "mobile" || view.kilnUse === "hub"
        ? []
        : view.bagLinks.length
          ? [
              ...new Set(
                view.bagLinks
                  .map((link) => link.pyrolysisBatchServerId)
                  .filter((id): id is string => Boolean(id)),
              ),
            ]
          : view.pyrolysisLinks.map((link) => link.pyrolysisBatchServerId),
  };

  const created = await backendFetch<ApplicationEntryRecord>("/application-entries", {
    method: "POST",
    body: JSON.stringify(toPostgresJson(payload)),
  });

  const fresh = await findEntryOrThrow(entry.id);

  await db.runAsync(
    `UPDATE application_entries SET
      server_id = ?, status = ?, sync_status = ?, sync_error = NULL,
      review_status = ?, reviewer_notes = ?, media_url = ?, updated_at = ?
     WHERE id = ?`,
    [
      created.id,
      "synced",
      "synced",
      created.entry_status?.status ?? "pending_review",
      created.entry_status?.reviewer_notes ?? null,
      uploadedMedia.media_url ?? fresh.mediaUrl,
      Date.now(),
      entry.id,
    ],
  );
  await stampUploadedAt(db, "application_entries", entry.id, serverUploadedAt(created));
}

export type HubMixForApplication = {
  id: string;
  serverId: string | null;
  farmId: string;
  farmName: string | null;
  biocharKg: number | null;
  startedAt: string;
  bagCount: number;
  runCount: number;
};

/**
 * Mixing entries already on an application, other than this one.
 * Server ids catch a mix applied on another phone. Local ids catch one
 * still only on this phone.
 */
async function appliedMixingIds(currentApplicationId: string): Promise<{
  localIds: Set<string>;
  serverIds: Set<string>;
}> {
  const db = await getDb();
  const current = await db.getFirstAsync<{ server_id: string | null }>(
    "SELECT server_id FROM application_entries WHERE id = ?",
    [currentApplicationId],
  );
  const used = await db.getAllAsync<{ mixing_entry_id: string | null }>(
    `SELECT mixing_entry_id FROM application_entries
     WHERE mixing_entry_id IS NOT NULL AND id != ?`,
    [currentApplicationId],
  );
  const localIds = new Set(used.map((row) => row.mixing_entry_id).filter((id): id is string => Boolean(id)));
  try {
    const remote = await backendFetch<ApplicationEntryRecord[]>("/application-entries");
    const serverIds = new Set<string>();
    for (const row of remote) {
      if (current?.server_id && row.id === current.server_id) continue;
      if (row.mixing_entry_id) serverIds.add(row.mixing_entry_id);
    }
    return { localIds, serverIds };
  } catch {
    return { localIds, serverIds: new Set() };
  }
}

function mixAlreadyApplied(
  row: { id: string; server_id: string | null },
  applied: { localIds: Set<string>; serverIds: Set<string> },
): boolean {
  return applied.localIds.has(row.id) || (row.server_id != null && applied.serverIds.has(row.server_id));
}

/** Submitted hub mixes that still have packed bags and have not been applied. */
export async function listHubMixesForApplication(
  currentApplicationId: string,
): Promise<HubMixForApplication[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    server_id: string | null;
    farm_id: string;
    farm_name: string | null;
    biochar_kg: number | null;
    started_at: string;
    bag_scans_json: string | null;
  }>(
    `SELECT id, server_id, farm_id, farm_name, biochar_kg, started_at, bag_scans_json
     FROM mixing_entries
     WHERE farm_id IS NOT NULL
       AND status IN ('submitted', 'synced')
       AND IFNULL(kiln_use, 'hub') != 'mobile'`,
  );
  const applied = await appliedMixingIds(currentApplicationId);
  return rows.flatMap((row) => {
    if (mixAlreadyApplied(row, applied)) return [];
    let bagCount = 0;
    try {
      const parsed = JSON.parse(row.bag_scans_json || "[]") as unknown;
      bagCount = Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      bagCount = 0;
    }
    if (bagCount === 0) return [];
    return [
      {
        id: row.id,
        serverId: row.server_id,
        farmId: row.farm_id,
        farmName: row.farm_name,
        biocharKg: row.biochar_kg,
        startedAt: row.started_at,
        bagCount,
        runCount: 0,
      },
    ];
  });
}

/** Submitted mobile mixes that claim kiln runs and have not been applied. */
export async function listMobileMixesForApplication(
  currentApplicationId: string,
): Promise<HubMixForApplication[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    server_id: string | null;
    farm_id: string;
    farm_name: string | null;
    biochar_kg: number | null;
    started_at: string;
    run_count: number;
  }>(
    `SELECT e.id, e.server_id, e.farm_id, e.farm_name, e.biochar_kg, e.started_at,
            (SELECT COUNT(*) FROM mixing_pyrolysis_links l WHERE l.mixing_entry_id = e.id) AS run_count
     FROM mixing_entries e
     WHERE e.farm_id IS NOT NULL
       AND e.status IN ('submitted', 'synced')
       AND e.kiln_use = 'mobile'`,
  );
  const applied = await appliedMixingIds(currentApplicationId);
  return rows.flatMap((row) => {
    if (mixAlreadyApplied(row, applied) || row.run_count < 1) return [];
    return [
      {
        id: row.id,
        serverId: row.server_id,
        farmId: row.farm_id,
        farmName: row.farm_name,
        biocharKg: row.biochar_kg,
        startedAt: row.started_at,
        bagCount: 0,
        runCount: row.run_count,
      },
    ];
  });
}
