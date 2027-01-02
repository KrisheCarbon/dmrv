import {
  toPostgresJson,
  flatRowToKontikkiData,
  kontikkiWorkflowProgress,
  pyrolysisProtocolForRegistry,
  rainbowKontikkiWorkflowProgress,
  isRainbowInfoComplete,
  isSamplePacketRecorded,
  resolveRainbowFeedstockClass,
  type PyrolysisBatchRecord,
  type PyrolysisKontikkiOption,
  type PyrolysisKontikkiWorkflowSection,
  type PyrolysisSessionRecord,
  type PyrolysisStep,
  type PyrolysisKontikkiData,
  type PyrolysisProtocol,
  type RainbowBiomassLoad,
  type RainbowProcessProof,
  type RainbowPyrolysisBatchRecord,
  type RainbowSectionInput,
} from "@krishecarbon/shared";
import { getDb } from "../database/db";
import { directoryKilnUses } from "./phoneDirectory";
import { stampUploadedAt } from "../database/uploadStamp";
import { buildInsert, buildUpdate, generateId } from "../database/sqlHelpers";
import {
  pyrolysisBatchToRow,
  pyrolysisSessionToRow,
  rowToPyrolysisBatch,
  rowToPyrolysisSession,
  type PyrolysisBatch,
  type PyrolysisSession,
} from "../database/types";
import {
  fetchMobileNetworkOverview,
  backendFetch,
  type MobileNetworkOverview,
  type NetworkKontikki,
} from "./backendApi";
import {
  applyBatchPayload,
  assembleBatchPayload,
  batchToApiRecord,
} from "./batchData";
import { uploadPyrolysisBatchPhotos, uploadRainbowPhotos } from "../utils/pyrolysisPhotoUpload";
import {
  insertRainbowBatchLocal,
  listRainbowBatchesForSession,
  loadRainbowDraft,
  rainbowDraftToKontikkiData,
  saveRainbowBiomassLoadsLocal,
  saveRainbowInfoLocal,
  saveRainbowMoistureLocal,
  saveRainbowSampleCollection,
  saveRainbowSampleLocal,
  saveRainbowYieldLocal,
  toRainbowApiRecord,
} from "./rainbowPyrolysisService";
import {
  isInfoSectionComplete,
  isMoistureSectionComplete,
  isSampleSectionComplete,
  isYieldSectionComplete,
  sectionCompletionPayload,
} from "../utils/pyrolysisSectionValidation";
import { getCurrentIST } from "./trustedtime";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getStoredAuthUser } from "./auth";
import {
  ALLOW_EDIT_CLUSTER_KILN_RUNS,
  ALLOW_EDIT_SYNCED_KILN_RUNS,
  SUBMITTED_KILN_RUN_LOCKED,
} from "./kilnRunLocks";

const INCOMPLETE_KILN_RUN_RESCUE_KEY = "kiln_run_incomplete_rescue_v1";

/**
 * Submit stays hidden until every required kiln-run entry is filled.
 */
export const ALLOW_INCOMPLETE_KILN_RUN_SUBMIT = false;

/** Temporary. The same kontikki can be started in another session. */
export const ALLOW_KONTIKKI_REUSE = true;

export {
  ALLOW_EDIT_CLUSTER_KILN_RUNS,
  ALLOW_EDIT_SYNCED_KILN_RUNS,
} from "./kilnRunLocks";

const LOCAL_SYNC_STATUS = "local";

export type SessionKontikkiView = {
  id: string;
  sessionId: string;
  serverId: string | null;
  kontikkiId: string;
  kontikkiCode: string;
  clusterName: string | null;
  batchNumber: string | null;
  generatedBatchCode: string | null;
  kilnRunCode?: string | null;
  standard: PyrolysisProtocol;
  infoCompleted: boolean;
  moistureCompleted: boolean;
  pyrolysisCompleted: boolean;
  sampleCompleted: boolean;
  productionCompleted?: boolean;
  yieldCompleted?: boolean;
  biomassLoads?: RainbowBiomassLoad[];
  asksForFarmer?: boolean;
  payload: PyrolysisKontikkiData;
  submissionStatus: string;
  uploadStatus: string;
  syncError: string | null;
  reviewStatus: string | null;
  reviewerNotes: string | null;
  createdAt: number;
  updatedAt: number;
};

function toView(batch: PyrolysisBatch, payload: PyrolysisKontikkiData): SessionKontikkiView {
  return {
    id: batch.id,
    sessionId: batch.sessionId,
    serverId: batch.serverId,
    kontikkiId: batch.kontikkiId,
    kontikkiCode: batch.kontikkiCode,
    clusterName: batch.clusterName,
    batchNumber: batch.batchNumber,
    generatedBatchCode: batch.generatedBatchCode,
    standard: "csi",
    infoCompleted: batch.infoCompleted,
    moistureCompleted: batch.moistureCompleted,
    pyrolysisCompleted: batch.pyrolysisCompleted,
    sampleCompleted: batch.sampleCompleted,
    payload,
    submissionStatus: batch.submissionStatus,
    uploadStatus: batch.uploadStatus,
    syncError: batch.syncError,
    reviewStatus: batch.reviewStatus,
    reviewerNotes: batch.reviewerNotes,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
  };
}

async function triggerBackgroundSync() {
  const { processSyncQueue } = await import("./syncService");
  void processSyncQueue();
}

async function findSessionOrThrow(sessionId: string): Promise<PyrolysisSession> {
  const db = await getDb();
  const byId = await db.getFirstAsync<any>(
    "SELECT * FROM pyrolysis_sessions WHERE id = ?",
    [sessionId],
  );
  if (byId) return rowToPyrolysisSession(byId);
  const byServer = await db.getFirstAsync<any>(
    "SELECT * FROM pyrolysis_sessions WHERE server_id = ?",
    [sessionId],
  );
  if (!byServer) {
    throw new Error(`Pyrolysis session with id ${sessionId} not found`);
  }
  return rowToPyrolysisSession(byServer);
}

/** A mobile kiln asks which farmer the biomass came from. A hub kiln does not. */
export async function kontikkiAsksForFarmer(kontikkiId: string): Promise<boolean> {
  const uses = await directoryKilnUses();
  return uses.useByKontikki.get(kontikkiId) === "mobile";
}

async function findBatchOrThrow(batchId: string): Promise<PyrolysisBatch> {
  const db = await getDb();
  const row = await db.getFirstAsync<any>(
    "SELECT * FROM pyrolysis_batches WHERE id = ?",
    [batchId],
  );
  if (!row) {
    throw new Error(`Pyrolysis batch with id ${batchId} not found`);
  }
  return rowToPyrolysisBatch(row);
}

export function mapNetworkKontikki(row: NetworkKontikki): PyrolysisKontikkiOption {
  return {
    id: row.id,
    kontikki_code: row.kontikki_code,
    status: row.status,
    cluster_id: row.cluster_id,
    cluster_name: row.cluster?.name ?? null,
    cluster_registry: row.cluster?.registry ?? null,
    capacity: row.capacity ?? null,
  };
}

export async function fetchAvailableKontikkis(): Promise<{
  kontikkis: PyrolysisKontikkiOption[];
  occupiedIds: Set<string>;
}> {
  const overview: MobileNetworkOverview = await fetchMobileNetworkOverview();
  const occupiedIds = ALLOW_KONTIKKI_REUSE
    ? new Set<string>()
    : await getLocallyOccupiedKontikkiIds();
  // Show every kontikki this person can run (active or inactive) so they can
  // see what they have access to. The UI disables selection of anything that
  // isn't "active" — only active kontikkis can actually be used for a batch.
  const kontikkis = overview.kontikkis.map(mapNetworkKontikki);

  return { kontikkis, occupiedIds };
}

export async function getLocallyOccupiedKontikkiIds(): Promise<Set<string>> {
  const db = await getDb();
  // A kontikki stays reserved while it belongs to an active session — unless
  // its own entry has already been submitted *and* synced. That way a
  // kontikki frees up for the next batch as soon as its data is safely on
  // the server, without waiting for the rest of the session to finish.
  const rows = await db.getAllAsync<{ kontikki_id: string }>(
    `SELECT b.kontikki_id as kontikki_id
     FROM pyrolysis_batches b
     JOIN pyrolysis_sessions s ON s.id = b.session_id
     WHERE s.status = ?
       AND NOT (b.submission_status = ? AND b.sync_status = ?)
     UNION
     SELECT b.kontikki_id as kontikki_id
     FROM rainbow_pyrolysis_batches b
     JOIN pyrolysis_sessions s ON s.id = b.session_id
     WHERE s.status = ?
       AND NOT (b.submission_status = ? AND b.sync_status = ?)`,
    ["active", "submitted", "synced", "active", "submitted", "synced"],
  );

  return new Set(rows.map((row) => row.kontikki_id));
}

export async function listPyrolysisSessions(operatorId: string): Promise<PyrolysisSession[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM pyrolysis_sessions WHERE operator_id = ? ORDER BY created_at DESC",
    [operatorId],
  );
  return rows.map(rowToPyrolysisSession);
}

function rainbowRecordToKontikkiData(
  row: RainbowPyrolysisBatchRecord,
): PyrolysisKontikkiData {
  return {
    batch_number: row.batch_number ?? "",
    feedstock_quantity: row.feedstock_quantity ?? null,
    avg_feedstock_size_cm: row.avg_feedstock_size_cm ?? null,
    feedstock_id: row.feedstock_id ?? null,
    feedstock_name: row.feedstock_name ?? "",
    source_farm_id: row.source_farm_id ?? null,
    source_farm_name: row.source_farm_name ?? null,
    source_farm_field_id: row.source_farm_field_id ?? null,
    source_field_code: row.source_field_code ?? null,
    feedstock_class: row.feedstock_class ?? null,
    location:
      row.location_lat != null && row.location_lng != null
        ? {
            lat: row.location_lat,
            lng: row.location_lng,
            address: row.location_address ?? null,
          }
        : null,
    kiln_photo_url: row.kiln_photo_url ?? null,
    kiln_photo_metadata: row.kiln_photo_metadata ?? null,
    ground_pour_photo_url: row.ground_pour_photo_url ?? null,
    ground_pour_photo_metadata: row.ground_pour_photo_metadata ?? null,
    feedstock_photo_url: row.feedstock_photo_url ?? null,
    feedstock_photo_metadata: row.feedstock_photo_metadata ?? null,
    feedstock_size_photo_url: row.feedstock_size_photo_url ?? null,
    feedstock_size_photo_metadata: row.feedstock_size_photo_metadata ?? null,
    moisture_readings: row.moisture ?? [],
    yield_percent: row.yield_percent ?? null,
    comment: row.comment ?? null,
    yield_saved_at: row.yield_saved_at ?? null,
    sample_id: row.sample_id ?? null,
    sample_photo_url: row.sample_photo_url ?? null,
    sample_photo_metadata: row.sample_photo_metadata ?? null,
    sample_saved_at: row.sample_saved_at ?? null,
    sample_qr_code: row.sample_qr_code ?? null,
    sample_qr_photo_url: row.sample_qr_photo_url ?? null,
    sample_qr_photo_metadata: row.sample_qr_photo_metadata ?? null,
    sample_packet_photo_url: row.sample_packet_photo_url ?? null,
    sample_packet_photo_metadata: row.sample_packet_photo_metadata ?? null,
    sample_drum_photo_url: row.sample_drum_photo_url ?? null,
    sample_drum_photo_metadata: row.sample_drum_photo_metadata ?? null,
    sample_spots: row.sample_spots ?? [],
    sample_pile_photo_url: row.sample_pile_photo_url ?? null,
    sample_pile_photo_metadata: row.sample_pile_photo_metadata ?? null,
    sample_bag_code: row.sample_bag_code ?? null,
    sample_bag_photo_url: row.sample_bag_photo_url ?? null,
    sample_bag_photo_metadata: row.sample_bag_photo_metadata ?? null,
    sample_bag_not_used: Boolean(row.sample_bag_not_used),
    sample_collected_at: row.sample_collected_at ?? null,
    info_saved_at: row.info_saved_at ?? null,
    moisture_saved_at: row.moisture_saved_at ?? null,
    last_layer_confirmed: Boolean(row.last_layer_confirmed),
    flame_curtain_photo_url: row.flame_curtain_photo_url ?? null,
    flame_curtain_photo_metadata: row.flame_curtain_photo_metadata ?? null,
    volume_level_photo_url: row.volume_level_photo_url ?? null,
    volume_level_photo_metadata: row.volume_level_photo_metadata ?? null,
    volume_percent: row.volume_percent ?? null,
    biochar_volume_liters: row.biochar_volume_liters ?? null,
    biochar_mass_kg: row.biochar_mass_kg ?? null,
    quench_start_photo_url: row.quench_start_photo_url ?? null,
    quench_start_photo_metadata: row.quench_start_photo_metadata ?? null,
    quench_end_photo_url: row.quench_end_photo_url ?? null,
    quench_end_photo_metadata: row.quench_end_photo_metadata ?? null,
    quench_photos: row.quench_photos ?? [],
    quench_video_url: row.quench_video_url ?? null,
    quench_video_metadata: row.quench_video_metadata ?? null,
    quench_video_duration_seconds: row.quench_video_duration_seconds ?? null,
  };
}

async function importServerKilnSession(
  operatorId: string,
  session: PyrolysisSessionRecord,
): Promise<string> {
  const db = await getDb();
  const now = Date.now();
  const sessionId = generateId();
  try {
    return await writeImportedKilnSession(db, operatorId, session, sessionId, now);
  } catch (error) {
    await deleteImportedKilnSession(sessionId);
    throw error;
  }
}

async function writeImportedKilnSession(
  db: Awaited<ReturnType<typeof getDb>>,
  operatorId: string,
  session: PyrolysisSessionRecord,
  sessionId: string,
  now: number,
): Promise<string> {
  const createdAt = session.created_at ? Date.parse(session.created_at) || now : now;
  const sessionRow = pyrolysisSessionToRow({
    serverId: session.id,
    operatorId,
    status: session.status === "completed" ? "completed" : "active",
    currentStep: session.current_step,
    uploadStatus: "synced",
    syncError: null,
    createdAt,
    updatedAt: now,
  });
  const sessionInsert = buildInsert("pyrolysis_sessions", { id: sessionId, ...sessionRow });
  await db.runAsync(sessionInsert.sql, sessionInsert.args);
  await writeImportedKilnBatches(db, sessionId, session, createdAt, now);
  return sessionId;
}

async function writeImportedKilnBatches(
  db: Awaited<ReturnType<typeof getDb>>,
  sessionId: string,
  session: PyrolysisSessionRecord,
  createdAt: number,
  now: number,
) {
  for (const batch of session.batches ?? []) {
    const batchId = generateId();
    await db.runAsync(
      `INSERT INTO pyrolysis_batches (
        id, session_id, server_id, kontikki_id, kontikki_code,
        info_completed, moisture_completed, pyrolysis_completed, sample_completed,
        submission_status, sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?)`,
      [
        batchId,
        sessionId,
        batch.id,
        batch.kontikki_id,
        batch.kontikki_code,
        batch.submission_status === "submitted" ? "submitted" : "draft",
        "synced",
        createdAt,
        now,
      ],
    );
    await applyBatchPayload(
      batchId,
      flatRowToKontikkiData(batch as Parameters<typeof flatRowToKontikkiData>[0]),
    );
    await db.runAsync(
      `UPDATE pyrolysis_batches
       SET server_id = ?, generated_batch_code = ?, submission_status = ?,
           sync_status = ?, review_status = ?, reviewer_notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        batch.id,
        batch.generated_batch_code ?? null,
        batch.submission_status === "submitted" ? "submitted" : "draft",
        "synced",
        batch.review_status ?? null,
        batch.reviewer_notes ?? null,
        now,
        batchId,
      ],
    );
  }

  for (const batch of session.rainbow_batches ?? []) {
    const option: PyrolysisKontikkiOption = {
      id: batch.kontikki_id,
      kontikki_code: batch.kontikki_code,
      status: "in_use",
      cluster_id: batch.cluster_id ?? null,
      cluster_name: batch.cluster_name ?? null,
      cluster_registry: "rainbow",
    };
    const batchId = await insertRainbowBatchLocal(sessionId, option, now, db);
    const data = rainbowRecordToKontikkiData(batch);
    await saveRainbowInfoLocal(batchId, data);
    await saveRainbowMoistureLocal(batchId, data.moisture_readings ?? []);
    await saveRainbowBiomassLoadsLocal(batchId, batch.biomass_loads ?? [], data);
    await saveRainbowYieldLocal(batchId, data);
    await saveRainbowSampleCollection(batchId, data);
    await saveRainbowSampleLocal(batchId, data);
    await db.runAsync(
      `UPDATE rainbow_pyrolysis_batches
       SET server_id = ?, generated_batch_code = ?, kiln_run_code = ?, submission_status = ?,
           sync_status = ?, review_status = ?, reviewer_notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        batch.id,
        batch.generated_batch_code ?? null,
        batch.kiln_run_code ?? null,
        batch.submission_status === "submitted" ? "submitted" : "draft",
        "synced",
        batch.review_status ?? null,
        batch.reviewer_notes ?? null,
        now,
        batchId,
      ],
    );
  }
}

async function localKilnBatchCount(sessionId: string): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT (
        (SELECT COUNT(*) FROM pyrolysis_batches WHERE session_id = ?)
        + (SELECT COUNT(*) FROM rainbow_pyrolysis_batches WHERE session_id = ?)
      ) as count`,
    [sessionId, sessionId],
  );
  return row?.count ?? 0;
}

/** Puts server kiln runs back onto a local session that lost its kontikki rows. */
async function fillMissingKilnBatches(
  localSessionId: string,
  session: PyrolysisSessionRecord,
) {
  if ((await localKilnBatchCount(localSessionId)) > 0) return;
  const remoteCount =
    (session.batches?.length ?? 0) + (session.rainbow_batches?.length ?? 0);
  if (remoteCount === 0) return;

  const db = await getDb();
  const local = await db.getFirstAsync<{ created_at: number }>(
    "SELECT created_at FROM pyrolysis_sessions WHERE id = ?",
    [localSessionId],
  );
  const now = Date.now();
  await writeImportedKilnBatches(
    db,
    localSessionId,
    session,
    local?.created_at ?? now,
    now,
  );
  await db.runAsync(
    "UPDATE pyrolysis_sessions SET server_id = COALESCE(server_id, ?), status = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    [
      session.id,
      session.status === "completed" ? "completed" : "active",
      "synced",
      now,
      localSessionId,
    ],
  );
}

/** Puts this operator's uploaded kiln runs back on the phone so they can be viewed. */
export async function restoreOwnSubmittedKilnRuns(operatorId: string) {
  const remote = await backendFetch<PyrolysisSessionRecord[]>("/pyrolysis-sessions");
  for (const session of remote) {
    if (session.operator_id !== operatorId) continue;
    if (session.status === "cancelled") continue;
    const localId = await localSessionIdForImportedRun(session);
    if (localId) {
      try {
        await fillMissingKilnBatches(localId, session);
      } catch {
        // Keep the local session. The next dashboard open retries the fill.
      }
      continue;
    }
    try {
      await importServerKilnSession(operatorId, session);
    } catch {
      // The failed import already removed only the copy it created.
    }
  }
}

async function deleteImportedKilnSession(localSessionId: string) {
  const db = await getDb();
  await db.runAsync(
    "DELETE FROM rainbow_pyrolysis_moisture WHERE batch_id IN (SELECT id FROM rainbow_pyrolysis_batches WHERE session_id = ?)",
    [localSessionId],
  );
  await db.runAsync(
    "DELETE FROM rainbow_pyrolysis_biomass_loads WHERE batch_id IN (SELECT id FROM rainbow_pyrolysis_batches WHERE session_id = ?)",
    [localSessionId],
  );
  await db.runAsync("DELETE FROM rainbow_pyrolysis_batches WHERE session_id = ?", [localSessionId]);
  await db.runAsync("DELETE FROM pyrolysis_batches WHERE session_id = ?", [localSessionId]);
  await db.runAsync("DELETE FROM pyrolysis_sessions WHERE id = ?", [localSessionId]);
}

async function localSessionIdForServerRun(serverId: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM pyrolysis_sessions WHERE server_id = ?",
    [serverId],
  );
  return row?.id ?? null;
}

async function localSessionIdForServerBatches(
  session: PyrolysisSessionRecord,
): Promise<string | null> {
  const batchIds = [
    ...(session.batches ?? []).map((row) => row.id),
    ...(session.rainbow_batches ?? []).map((row) => row.id),
  ];
  if (batchIds.length === 0) return null;
  const placeholders = batchIds.map(() => "?").join(", ");
  const db = await getDb();
  const row = await db.getFirstAsync<{ session_id: string }>(
    `SELECT session_id FROM pyrolysis_batches WHERE server_id IN (${placeholders})
     UNION
     SELECT session_id FROM rainbow_pyrolysis_batches WHERE server_id IN (${placeholders})
     LIMIT 1`,
    [...batchIds, ...batchIds],
  );
  if (!row?.session_id) return null;
  const sessionRow = await db.getFirstAsync<{
    id: string;
    server_id: string | null;
    operator_id: string | null;
  }>(
    "SELECT id, server_id, operator_id FROM pyrolysis_sessions WHERE id = ?",
    [row.session_id],
  );
  if (!sessionRow) return null;
  if (sessionRow.operator_id && sessionRow.operator_id !== session.operator_id) {
    return null;
  }
  if (sessionRow.server_id && sessionRow.server_id !== session.id) {
    return null;
  }
  await db.runAsync(
    "UPDATE pyrolysis_sessions SET server_id = COALESCE(server_id, ?) WHERE id = ?",
    [session.id, row.session_id],
  );
  return row.session_id;
}

async function localSessionIdForImportedRun(
  session: PyrolysisSessionRecord,
): Promise<string | null> {
  return (
    (await localSessionIdForServerRun(session.id)) ??
    (await localSessionIdForServerBatches(session))
  );
}

const clusterImportLocks = new Map<string, Promise<string>>();

async function importClusterSessionForEdit(
  session: PyrolysisSessionRecord,
): Promise<string> {
  const existing = await localSessionIdForImportedRun(session);
  if (existing) return existing;
  const inflight = clusterImportLocks.get(session.id);
  if (inflight) return inflight;

  const task = (async () => {
    const again = await localSessionIdForImportedRun(session);
    if (again) return again;
    try {
      const createdId = await importServerKilnSession(session.operator_id, session);
      const created = await localSessionIdForServerRun(session.id);
      return created ?? createdId;
    } catch (error) {
      const recovered = await localSessionIdForImportedRun(session);
      if (recovered) return recovered;
      throw error;
    }
  })();

  clusterImportLocks.set(session.id, task);
  try {
    return await task;
  } finally {
    if (clusterImportLocks.get(session.id) === task) {
      clusterImportLocks.delete(session.id);
    }
  }
}

/** Puts cluster peers' uploaded kiln runs on this phone so they can be edited. */
export async function restoreClusterKilnRunsForEdit(userId: string) {
  if (!ALLOW_EDIT_CLUSTER_KILN_RUNS || !ALLOW_EDIT_SYNCED_KILN_RUNS) return;
  const remote = await backendFetch<PyrolysisSessionRecord[]>("/pyrolysis-sessions");
  for (const session of remote) {
    if (session.operator_id === userId) continue;
    if (session.status === "cancelled") continue;
    try {
      await importClusterSessionForEdit(session);
    } catch {
      // Edit retries the same import if this background copy did not finish.
    }
  }
}

/** Opens a cluster peer's submitted kiln run on this phone for editing. */
export async function openClusterKilnRunForEdit(serverSessionId: string): Promise<string> {
  if (!ALLOW_EDIT_CLUSTER_KILN_RUNS || !ALLOW_EDIT_SYNCED_KILN_RUNS) {
    throw new Error("Cluster kiln runs cannot be edited.");
  }
  const existing = await localSessionIdForServerRun(serverSessionId);
  if (existing) return existing;
  const session = await backendFetch<PyrolysisSessionRecord>(
    `/pyrolysis-sessions/${serverSessionId}`,
  );
  if (session.status === "cancelled") {
    throw new Error("This kiln run was cancelled.");
  }
  const localId = await importClusterSessionForEdit(session);
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM pyrolysis_sessions WHERE id = ?",
    [localId],
  );
  if (!row) throw new Error("Could not open this cluster kiln run.");
  return row.id;
}

export async function getPyrolysisSession(sessionId: string): Promise<PyrolysisSession> {
  return findSessionOrThrow(sessionId);
}

export async function getSessionKontikkis(sessionId: string): Promise<SessionKontikkiView[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<any>(
    "SELECT * FROM pyrolysis_batches WHERE session_id = ? ORDER BY kontikki_code ASC",
    [sessionId],
  );

  const views: SessionKontikkiView[] = [];
  const kilnUses = await directoryKilnUses().catch(() => null);
  for (const row of rows) {
    const batch = rowToPyrolysisBatch(row);
    const payload = await assembleBatchPayload(batch.id);
    views.push({
      ...toView(batch, payload),
      asksForFarmer: kilnUses?.useByKontikki.get(batch.kontikkiId) === "mobile",
    });
  }

  const rainbowBatches = await listRainbowBatchesForSession(sessionId);
  for (const batch of rainbowBatches) {
    const draft = await loadRainbowDraft(batch.id);
    views.push({
      id: batch.id,
      sessionId: batch.sessionId,
      serverId: batch.serverId,
      kontikkiId: batch.kontikkiId,
      kontikkiCode: batch.kontikkiCode,
      clusterName: batch.clusterName,
      batchNumber: batch.batchNumber,
      generatedBatchCode: batch.generatedBatchCode,
      kilnRunCode: batch.kilnRunCode ?? null,
      standard: "rainbow",
      infoCompleted: batch.infoCompleted,
      moistureCompleted: batch.moistureCompleted,
      pyrolysisCompleted: batch.yieldCompleted,
      sampleCompleted: batch.sampleCompleted,
      productionCompleted: batch.productionCompleted,
      yieldCompleted: batch.yieldCompleted,
      biomassLoads: draft.biomassLoads,
      asksForFarmer: kilnUses?.useByKontikki.get(batch.kontikkiId) === "mobile",
      payload: rainbowDraftToKontikkiData(draft),
      submissionStatus: batch.submissionStatus,
      uploadStatus: batch.uploadStatus,
      syncError: batch.syncError,
      reviewStatus: batch.reviewStatus,
      reviewerNotes: batch.reviewerNotes,
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
    });
  }

  return views.sort((a, b) => a.kontikkiCode.localeCompare(b.kontikkiCode));
}

export async function refreshPyrolysisReviewStatuses() {
  const remote = await backendFetch<
    Array<{
      batch_id: string;
      review_status: string;
      reviewer_notes: string | null;
      kiln_run_code?: string | null;
      generated_batch_code?: string | null;
    }>
  >("/pyrolysis-sessions/review-statuses");

  const byServerId = new Map(
    remote.map((row) => [row.batch_id, row] as const),
  );
  if (byServerId.size === 0) return;

  const db = await getDb();
  const rainbowLocals = await db.getAllAsync<{
    id: string;
    server_id: string;
    kiln_run_code: string | null;
    generated_batch_code: string | null;
    review_status: string | null;
    reviewer_notes: string | null;
  }>(
    "SELECT id, server_id, kiln_run_code, generated_batch_code, review_status, reviewer_notes FROM rainbow_pyrolysis_batches WHERE server_id IS NOT NULL",
  );
  for (const row of rainbowLocals) {
    const next = byServerId.get(row.server_id);
    const code = next?.kiln_run_code;
    if (!next || !code) continue;
    const productionCode = next.generated_batch_code || row.generated_batch_code;
    const reviewStatus = next.review_status || "pending";
    const reviewerNotes = next.reviewer_notes ?? null;
    if (
      code === row.kiln_run_code &&
      productionCode === row.generated_batch_code &&
      reviewStatus === row.review_status &&
      reviewerNotes === row.reviewer_notes
    ) {
      continue;
    }
    await db.runAsync(
      "UPDATE rainbow_pyrolysis_batches SET kiln_run_code = ?, generated_batch_code = ?, review_status = ?, reviewer_notes = ? WHERE id = ?",
      [code, productionCode, reviewStatus, reviewerNotes, row.id],
    );
  }

  const locals = await db.getAllAsync<any>("SELECT * FROM pyrolysis_batches");

  for (const row of locals) {
    const batch = rowToPyrolysisBatch(row);
    if (!batch.serverId) continue;
    const next = byServerId.get(batch.serverId);
    if (!next) continue;
    const reviewStatus = next.review_status || "pending";
    const reviewerNotes = next.reviewer_notes ?? null;
    if (batch.reviewStatus === reviewStatus && batch.reviewerNotes === reviewerNotes) {
      continue;
    }

    await db.runAsync(
      "UPDATE pyrolysis_batches SET review_status = ?, reviewer_notes = ? WHERE id = ?",
      [reviewStatus, reviewerNotes, batch.id],
    );
  }
}

export async function createPyrolysisSessionLocal(
  operatorId: string,
  selected: PyrolysisKontikkiOption[],
): Promise<string> {
  const db = await getDb();
  const now = Date.now();
  const sessionId = generateId();

  await db.withTransactionAsync(async () => {
    const sessionRow = pyrolysisSessionToRow({
      serverId: null,
      operatorId,
      status: "active",
      currentStep: "info",
      uploadStatus: LOCAL_SYNC_STATUS,
      syncError: null,
      createdAt: now,
      updatedAt: now,
    });
    const sessionInsert = buildInsert("pyrolysis_sessions", { id: sessionId, ...sessionRow });
    await db.runAsync(sessionInsert.sql, sessionInsert.args);

    for (const kontikki of selected) {
      if (pyrolysisProtocolForRegistry(kontikki.cluster_registry) === "rainbow") {
        await insertRainbowBatchLocal(sessionId, kontikki, now, db);
        continue;
      }

      const batchRow = pyrolysisBatchToRow({
        sessionId,
        serverId: null,
        kontikkiId: kontikki.id,
        kontikkiCode: kontikki.kontikki_code,
        clusterName: kontikki.cluster_name ?? null,
        batchNumber: null,
        generatedBatchCode: null,
        feedstockQuantity: null,
        avgFeedstockSizeCm: null,
        feedstockId: null,
        feedstockName: null,
        locationLat: null,
        locationLng: null,
        locationAddress: null,
        kilnPhotoLocalUri: null,
        kilnPhotoUrl: null,
        kilnPhotoMetadataJson: null,
        feedstockPhotoLocalUri: null,
        feedstockPhotoUrl: null,
        feedstockSizePhotoLocalUri: null,
        feedstockSizePhotoUrl: null,
        feedstockPhotoMetadataJson: null,
        feedstockSizePhotoMetadataJson: null,
        moistureReading1: null,
        moistureReading2: null,
        moistureReading3: null,
        moistureReading4: null,
        moistureReading5: null,
        moisturePhotoLocalUri1: null,
        moisturePhotoLocalUri2: null,
        moisturePhotoLocalUri3: null,
        moisturePhotoLocalUri4: null,
        moisturePhotoLocalUri5: null,
        moisturePhotoUrl1: null,
        moisturePhotoUrl2: null,
        moisturePhotoUrl3: null,
        moisturePhotoUrl4: null,
        moisturePhotoUrl5: null,
        moisturePhotoMetadataJson1: null,
        moisturePhotoMetadataJson2: null,
        moisturePhotoMetadataJson3: null,
        moisturePhotoMetadataJson4: null,
        moisturePhotoMetadataJson5: null,
        stageInitialPhotoLocalUri: null,
        stageMiddlePhotoLocalUri: null,
        stageFinalPhotoLocalUri: null,
        stageQuenchingPhotoLocalUri: null,
        stageInitialPhotoUrl: null,
        stageMiddlePhotoUrl: null,
        stageFinalPhotoUrl: null,
        stageQuenchingPhotoUrl: null,
        stageInitialCapturedAt: null,
        stageMiddleCapturedAt: null,
        stageFinalCapturedAt: null,
        stageQuenchingCapturedAt: null,
        stageInitialSavedAt: null,
        stageMiddleSavedAt: null,
        stageFinalSavedAt: null,
        stageQuenchingSavedAt: null,
        stageInitialPhotoMetadataJson: null,
        stageMiddlePhotoMetadataJson: null,
        stageFinalPhotoMetadataJson: null,
        stageQuenchingPhotoMetadataJson: null,
        infoCompleted: false,
        moistureCompleted: false,
        pyrolysisCompleted: false,
        infoSavedAt: null,
        moistureSavedAt: null,
        pyrolysisSavedAt: null,
        yieldSavedAt: null,
        yieldPercent: null,
        comment: null,
        sampleId: null,
        samplePhotoLocalUri: null,
        samplePhotoUrl: null,
        samplePhotoMetadataJson: null,
        sampleSavedAt: null,
        sampleQrCode: null,
        sampleQrPhotoLocalUri: null,
        sampleQrPhotoUrl: null,
        sampleQrPhotoMetadataJson: null,
        samplePacketPhotoLocalUri: null,
        samplePacketPhotoUrl: null,
        samplePacketPhotoMetadataJson: null,
        sampleDrumPhotoLocalUri: null,
        sampleDrumPhotoUrl: null,
        sampleDrumPhotoMetadataJson: null,
        sampleCompleted: false,
        reviewStatus: null,
        reviewerNotes: null,
        submissionStatus: "draft",
        uploadStatus: LOCAL_SYNC_STATUS,
        syncError: null,
        createdAt: now,
        updatedAt: now,
      });

      const batchInsert = buildInsert("pyrolysis_batches", { id: generateId(), ...batchRow });
      await db.runAsync(batchInsert.sql, batchInsert.args);
    }
  });

  return sessionId;
}

export async function sessionStepIsComplete(
  sessionId: string,
  step: PyrolysisStep,
): Promise<boolean> {
  const rows = await getSessionKontikkis(sessionId);
  if (rows.length === 0) return false;

  if (step === "info") return rows.every((row) => row.infoCompleted);
  if (step === "moisture") return rows.every((row) => row.moistureCompleted);
  if (step === "pyrolysis") return rows.every((row) => row.pyrolysisCompleted);
  return true;
}

export type PyrolysisKontikkiSection = PyrolysisKontikkiWorkflowSection;

function sectionTimestamp(): string {
  try {
    return getCurrentIST();
  } catch {
    return new Date().toISOString();
  }
}

function buildMergedDraft(
  current: PyrolysisKontikkiData,
  section: PyrolysisKontikkiSection,
  payload: Partial<PyrolysisKontikkiData>,
  requireSourceFarm = false,
): PyrolysisKontikkiData {
  const savedAt = sectionTimestamp();
  const completionPatch = sectionCompletionPayload(
    section,
    { ...current, ...payload },
    savedAt,
    requireSourceFarm,
  );

  return {
    ...current,
    ...payload,
    ...completionPatch,
    stage_saved_at: {
      ...(current.stage_saved_at ?? {}),
      ...(payload.stage_saved_at ?? {}),
      ...(completionPatch.stage_saved_at ?? {}),
    },
    stage_photos: payload.stage_photos
      ? { ...(current.stage_photos ?? {}), ...payload.stage_photos }
      : current.stage_photos,
    moisture_readings: payload.moisture_readings ?? current.moisture_readings,
  };
}

function sectionCompletionFlags(
  section: PyrolysisKontikkiSection,
  merged: PyrolysisKontikkiData,
  requireSourceFarm = false,
  requireGroundPour = false,
): {
  infoCompleted?: boolean;
  moistureCompleted?: boolean;
  pyrolysisCompleted?: boolean;
  sampleCompleted?: boolean;
} {
  if (section === "info") {
    return { infoCompleted: isInfoSectionComplete(merged, requireSourceFarm) };
  }
  if (section === "moisture") {
    return { moistureCompleted: isMoistureSectionComplete(merged.moisture_readings ?? []) };
  }
  if (section === "yield") {
    return { pyrolysisCompleted: isYieldSectionComplete(merged, requireGroundPour) };
  }
  if (section === "sample") {
    return { sampleCompleted: isSampleSectionComplete(merged) };
  }
  return {};
}

export async function autoSaveKontikkiSectionLocal(
  sessionId: string,
  kontikkiRowId: string,
  section: PyrolysisKontikkiSection,
  payload: Partial<PyrolysisKontikkiData>,
) {
  const db = await getDb();
  const current = await assembleBatchPayload(kontikkiRowId);
  const batch = await findBatchOrThrow(kontikkiRowId);
  if (!ALLOW_EDIT_SYNCED_KILN_RUNS && batch.submissionStatus === "submitted") {
    throw new Error(SUBMITTED_KILN_RUN_LOCKED);
  }
  const alreadyEntered =
    batch.infoCompleted && !current.source_farm_id && !current.source_farm_field_id;
  const mobileKiln = await kontikkiAsksForFarmer(batch.kontikkiId);
  const requireSourceFarm = section === "info" && !alreadyEntered ? mobileKiln : false;
  const requireGroundPour = section === "yield" && mobileKiln;
  const merged = buildMergedDraft(current, section, payload, requireSourceFarm);
  const now = Date.now();

  await applyBatchPayload(kontikkiRowId, merged);

  const flags = sectionCompletionFlags(
    section,
    merged,
    requireSourceFarm,
    requireGroundPour,
  );
  const patch: Record<string, unknown> = { updated_at: now };
  if (flags.infoCompleted != null) patch.info_completed = flags.infoCompleted ? 1 : 0;
  if (flags.moistureCompleted != null) patch.moisture_completed = flags.moistureCompleted ? 1 : 0;
  if (flags.pyrolysisCompleted != null) patch.pyrolysis_completed = flags.pyrolysisCompleted ? 1 : 0;
  if (flags.sampleCompleted != null) patch.sample_completed = flags.sampleCompleted ? 1 : 0;

  const { sql, args } = buildUpdate("pyrolysis_batches", patch, "id = ?", [kontikkiRowId]);
  await db.runAsync(sql, args);

  await maybeAdvanceSessionStep(sessionId);
}

export async function saveKontikkiSectionLocal(
  sessionId: string,
  kontikkiRowId: string,
  section: PyrolysisKontikkiSection,
  payload: Partial<PyrolysisKontikkiData>,
) {
  const db = await getDb();
  const now = Date.now();

  await applyBatchPayload(kontikkiRowId, payload);

  const patch: Record<string, unknown> = { updated_at: now };
  if (section === "info") patch.info_completed = 1;
  if (section === "moisture") patch.moisture_completed = 1;
  if (section === "yield") patch.pyrolysis_completed = 1;
  if (section === "sample") patch.sample_completed = 1;

  const { sql, args } = buildUpdate("pyrolysis_batches", patch, "id = ?", [kontikkiRowId]);
  await db.runAsync(sql, args);

  await maybeAdvanceSessionStep(sessionId);
}

async function maybeAdvanceSessionStep(sessionId: string) {
  const db = await getDb();
  const session = await findSessionOrThrow(sessionId);
  const rows = await getSessionKontikkis(sessionId);

  let nextStep: PyrolysisStep = "info";
  if (rows.every((row) => row.sampleCompleted)) {
    nextStep = "complete";
  } else if (rows.every((row) => row.moistureCompleted)) {
    nextStep = "pyrolysis";
  } else if (rows.every((row) => row.infoCompleted)) {
    nextStep = "moisture";
  }

  if (session.currentStep === nextStep) return;

  await db.runAsync(
    "UPDATE pyrolysis_sessions SET current_step = ?, updated_at = ? WHERE id = ?",
    [nextStep, Date.now(), sessionId],
  );
}

/**
 * Marks the given kontikki entries as submitted (queuing them for sync).
 * Every selected run must have its mandatory entries filled. Once submitted,
 * those entries can no longer be changed.
 */
export async function submitSelectedKontikkisLocal(
  sessionId: string,
  batchRowIds: string[],
  options?: { allowIncomplete?: boolean },
) {
  if (batchRowIds.length === 0) {
    throw new Error("Select at least one kontikki to submit.");
  }

  const rows = await getSessionKontikkis(sessionId);
  const selected = rows.filter((row) => batchRowIds.includes(row.id));
  const incomplete = selected.filter(
    (row) => row.submissionStatus !== "submitted" && !isKontikkiReadyToSubmit(row),
  );
  if (
    !ALLOW_INCOMPLETE_KILN_RUN_SUBMIT &&
    !options?.allowIncomplete &&
    incomplete.length > 0
  ) {
    const codes = incomplete.map((row) => row.kontikkiCode).join(", ");
    throw new Error(
      incomplete.length === 1
        ? `Fill every required entry on kiln run ${codes} before submitting.`
        : `Fill every required entry on kiln runs ${codes} before submitting.`,
    );
  }

  const db = await getDb();
  const now = Date.now();

  await db.withTransactionAsync(async () => {
    for (const batchRowId of batchRowIds) {
      await db.runAsync(
        "UPDATE pyrolysis_batches SET submission_status = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ? AND session_id = ?",
        ["submitted", "pending", now, batchRowId, sessionId],
      );
      await db.runAsync(
        "UPDATE rainbow_pyrolysis_batches SET submission_status = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ? AND session_id = ?",
        ["submitted", "pending", now, batchRowId, sessionId],
      );
    }

    const remainingCsi = await db.getFirstAsync<{ count: number }>(
      "SELECT COUNT(*) as count FROM pyrolysis_batches WHERE session_id = ? AND submission_status = ?",
      [sessionId, "draft"],
    );
    const remainingRainbow = await db.getFirstAsync<{ count: number }>(
      "SELECT COUNT(*) as count FROM rainbow_pyrolysis_batches WHERE session_id = ? AND submission_status = ?",
      [sessionId, "draft"],
    );

    if ((remainingCsi?.count ?? 0) + (remainingRainbow?.count ?? 0) === 0) {
      await db.runAsync(
        "UPDATE pyrolysis_sessions SET status = ?, current_step = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
        ["completed", "complete", "pending", now, sessionId],
      );
    } else {
      await db.runAsync(
        "UPDATE pyrolysis_sessions SET sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
        ["pending", now, sessionId],
      );
    }
  });

  await enqueuePyrolysisBatchSync(sessionId);
  void triggerBackgroundSync();
}

/**
 * One-time rescue: submit every kiln run already sitting unfinished on this
 * phone, including runs that never got a sample QR. After this pass, Submit
 * stays hidden until every required field is filled.
 */
export async function rescueStuckPyrolysisDrafts(operatorId: string) {
  if (process.env.EXPO_PUBLIC_SCREENSHOTS === "1") return;
  const alreadyDone = await AsyncStorage.getItem(INCOMPLETE_KILN_RUN_RESCUE_KEY);
  if (alreadyDone === "1") return;

  const sessions = await listPyrolysisSessions(operatorId);
  for (const session of sessions) {
    const rows = await getSessionKontikkis(session.id);
    const draftIds = rows
      .filter((row) => row.submissionStatus !== "submitted")
      .map((row) => row.id);
    if (draftIds.length === 0) continue;
    await submitSelectedKontikkisLocal(session.id, draftIds, { allowIncomplete: true });
  }

  await AsyncStorage.setItem(INCOMPLETE_KILN_RUN_RESCUE_KEY, "1");
}

function csiBatchHasSavedData(batch: PyrolysisBatch): boolean {
  return Boolean(
    batch.infoCompleted ||
      batch.moistureCompleted ||
      batch.pyrolysisCompleted ||
      batch.sampleCompleted ||
      batch.infoSavedAt ||
      batch.moistureSavedAt ||
      batch.pyrolysisSavedAt ||
      batch.yieldSavedAt ||
      batch.sampleSavedAt ||
      batch.feedstockQuantity != null ||
      batch.kilnPhotoUrl ||
      batch.kilnPhotoLocalUri ||
      batch.sampleId,
  );
}

function rainbowBatchHasSavedData(batch: {
  infoCompleted: boolean;
  moistureCompleted: boolean;
  productionCompleted: boolean;
  yieldCompleted: boolean;
  sampleCompleted: boolean;
  infoSavedAt: string | null;
  moistureSavedAt: string | null;
  productionSavedAt: string | null;
  yieldSavedAt: string | null;
  sampleSavedAt: string | null;
  feedstockQuantity: number | null;
  kilnPhotoUrl: string | null;
  kilnPhotoLocalUri: string | null;
  sampleId: string | null;
}): boolean {
  return Boolean(
    batch.infoCompleted ||
      batch.moistureCompleted ||
      batch.productionCompleted ||
      batch.yieldCompleted ||
      batch.sampleCompleted ||
      batch.infoSavedAt ||
      batch.moistureSavedAt ||
      batch.productionSavedAt ||
      batch.yieldSavedAt ||
      batch.sampleSavedAt ||
      batch.feedstockQuantity != null ||
      batch.kilnPhotoUrl ||
      batch.kilnPhotoLocalUri ||
      batch.sampleId,
  );
}

/** Submit kiln drafts only after every required entry is filled. */
export async function autoSubmitFilledKilnDrafts(operatorId: string) {
  if (process.env.EXPO_PUBLIC_SCREENSHOTS === "1") return;
  const sessions = await listPyrolysisSessions(operatorId);
  for (const session of sessions) {
    const rows = await getSessionKontikkis(session.id);
    const filledDraftIds = rows
      .filter((row) => row.submissionStatus !== "submitted" && isKontikkiReadyToSubmit(row))
      .map((row) => row.id);
    if (filledDraftIds.length === 0) continue;
    await submitSelectedKontikkisLocal(session.id, filledDraftIds);
  }
}

/**
 * Queues kiln runs that were already submitted and are still waiting to upload.
 * Drafts stay on the phone until the operator taps Submit.
 */
export async function queueAllLocalKilnRunsForSync(operatorId: string) {
  if (process.env.EXPO_PUBLIC_SCREENSHOTS === "1") return;
  const sessions = await listPyrolysisSessions(operatorId);
  const db = await getDb();
  for (const session of sessions) {
    const submitted = await db.getFirstAsync<{ count: number }>(
      `SELECT (
          (SELECT COUNT(*) FROM pyrolysis_batches WHERE session_id = ? AND submission_status = ?)
          + (SELECT COUNT(*) FROM rainbow_pyrolysis_batches WHERE session_id = ? AND submission_status = ?)
        ) as count`,
      [session.id, "submitted", session.id, "submitted"],
    );
    if ((submitted?.count ?? 0) === 0) continue;
    const waiting = await db.getFirstAsync<{ count: number }>(
      `SELECT (
          (SELECT COUNT(*) FROM pyrolysis_batches WHERE session_id = ? AND submission_status = ? AND sync_status != ?)
          + (SELECT COUNT(*) FROM rainbow_pyrolysis_batches WHERE session_id = ? AND submission_status = ? AND sync_status != ?)
        ) as count`,
      [session.id, "submitted", "synced", session.id, "submitted", "synced"],
    );
    if (session.uploadStatus === "error") continue;
    if ((waiting?.count ?? 0) === 0 && session.uploadStatus === "synced") continue;
    await requeuePyrolysisSession(session.id);
  }
}

/** Kept so older callers still queue drafts instead of auto-submitting them. */
export async function syncKilnRunsThroughYesterday(operatorId: string) {
  await queueAllLocalKilnRunsForSync(operatorId);
}

async function requeuePyrolysisSession(sessionId: string) {
  const db = await getDb();
  await db.runAsync(
    "UPDATE pyrolysis_sessions SET sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    ["pending", Date.now(), sessionId],
  );
  await enqueuePyrolysisBatchSync(sessionId, false);
}

/**
 * Removes a pyrolysis session that never received a kontikki.
 * A session that has a kontikki is a started run and cannot be deleted.
 */
export async function deletePyrolysisDraftSession(sessionId: string) {
  const kontikkis = await getSessionKontikkis(sessionId);
  if (kontikkis.length > 0) {
    throw new Error(
      "A started run cannot be deleted. Fill every required entry, then submit.",
    );
  }

  const db = await getDb();
  await db.runAsync(
    "DELETE FROM sync_queue WHERE entity_local_id = ? AND entity_type = ?",
    [sessionId, "pyrolysis_session"],
  );
  await db.runAsync("DELETE FROM pyrolysis_sessions WHERE id = ?", [sessionId]);
}

function rainbowProofFromPayload(data: PyrolysisKontikkiData): RainbowProcessProof {
  const photos = (data.quench_photos ?? []).filter(
    (photo) => photo.photo_local_uri || photo.photo_url,
  );
  const first = photos[0];
  const last = photos.length >= 2 ? photos[photos.length - 1] : undefined;
  return {
    lastLayerConfirmed: Boolean(data.last_layer_confirmed),
    flameCurtainPhoto: data.flame_curtain_photo_local_uri || data.flame_curtain_photo_url,
    volumeLevelPhoto: data.volume_level_photo_local_uri || data.volume_level_photo_url,
    volumePercent: data.volume_percent ?? null,
    biocharVolumeLiters: data.biochar_volume_liters ?? null,
    biocharMassKg: data.biochar_mass_kg ?? null,
    quenchStartPhoto:
      first?.photo_local_uri ||
      first?.photo_url ||
      data.quench_start_photo_local_uri ||
      data.quench_start_photo_url,
    quenchEndPhoto:
      last?.photo_local_uri ||
      last?.photo_url ||
      data.quench_end_photo_local_uri ||
      data.quench_end_photo_url,
    quenchVideo: data.quench_video_local_uri || data.quench_video_url,
    quenchPhotoCount: photos.length,
  };
}

function rainbowInputFromPayload(
  data: PyrolysisKontikkiData,
  requireSourceFarm = false,
): RainbowSectionInput {
  const feedstockClass = resolveRainbowFeedstockClass(
    data.feedstock_class,
    data.feedstock_name,
  );
  return {
    readings: data.moisture_readings ?? [],
    feedstockName: data.feedstock_name,
    feedstockClass,
    feedstockKg: data.feedstock_quantity,
    requireGroundPour: Boolean(data.source_farm_id),
    groundPourPhoto: Boolean(
      data.ground_pour_photo_local_uri || data.ground_pour_photo_url,
    ),
    infoComplete: isRainbowInfoComplete({
      batchNumber: data.batch_number,
      feedstockId: data.feedstock_id,
      feedstockName: data.feedstock_name,
      feedstockClass,
      feedstockPhoto: data.feedstock_photo_local_uri || data.feedstock_photo_url,
      feedstockQuantity: data.feedstock_quantity,
      kilnPhoto: data.kiln_photo_local_uri || data.kiln_photo_url,
      requireSourceFarm,
      sourceFarmId: data.source_farm_id,
      sourceFarmFieldId: data.source_farm_field_id,
    }),
    sampleComplete: isSamplePacketRecorded(data),
  };
}

/** True when every mandatory section on this started kiln run is filled. */
export function isKontikkiReadyToSubmit(row: SessionKontikkiView): boolean {
  return kontikkiSectionProgress(row) === 100;
}

export function kontikkiSectionProgress(row: SessionKontikkiView): number {
  if (row.standard === "rainbow") {
    const payload = row.payload ?? {};
    return rainbowKontikkiWorkflowProgress(
      {
        infoCompleted: row.infoCompleted,
        moistureCompleted: row.moistureCompleted,
        productionCompleted: Boolean(row.productionCompleted),
        yieldCompleted: Boolean(row.yieldCompleted),
        sampleCompleted: row.sampleCompleted,
      },
      row.biomassLoads ?? [],
      rainbowProofFromPayload(payload),
      rainbowInputFromPayload(payload, Boolean(row.asksForFarmer)),
      payload,
    );
  }
  return kontikkiWorkflowProgress(
    {
      infoCompleted: row.infoCompleted,
      moistureCompleted: row.moistureCompleted,
      pyrolysisCompleted: row.pyrolysisCompleted,
      sampleCompleted: row.sampleCompleted,
    },
    row.payload,
  );
}

export async function queuePyrolysisSessionSync(sessionLocalId: string) {
  await enqueuePyrolysisBatchSync(sessionLocalId);
  await triggerBackgroundSync();
}

/** Queues a session only after at least one kiln run has been submitted. */
export async function queueKilnRunSync(sessionLocalId: string) {
  const db = await getDb();
  const submitted = await db.getFirstAsync<{ count: number }>(
    `SELECT (
        (SELECT COUNT(*) FROM pyrolysis_batches WHERE session_id = ? AND submission_status = ?)
        + (SELECT COUNT(*) FROM rainbow_pyrolysis_batches WHERE session_id = ? AND submission_status = ?)
      ) as count`,
    [sessionLocalId, "submitted", sessionLocalId, "submitted"],
  );
  if ((submitted?.count ?? 0) === 0) return;
  await db.runAsync(
    "UPDATE pyrolysis_sessions SET sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    ["pending", Date.now(), sessionLocalId],
  );
  await queuePyrolysisSessionSync(sessionLocalId);
}

/** Marks a submitted kiln run pending again so an edit can upload. */
export async function queueEditedSubmittedKilnRun(sessionLocalId: string) {
  if (!ALLOW_EDIT_SYNCED_KILN_RUNS) return;
  await queueKilnRunSync(sessionLocalId);
}

async function enqueuePyrolysisBatchSync(
  sessionLocalId: string,
  reviveFailed = true,
) {
  const { enqueueSyncItem } = await import("./syncQueueEnqueue");
  await enqueueSyncItem("pyrolysis_session", sessionLocalId, "complete", {
    reviveFailed,
  });
}

function sanitizeApiBatchPayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...payload };
  if (next.feedstock_id === "") next.feedstock_id = null;
  return toPostgresJson(next);
}

function serverSessionResult(serverSession: PyrolysisSessionRecord) {
  return {
    serverSession,
    serverBatchesByKontikki: new Map(
      serverSession.batches.map((row) => [row.kontikki_id, row]),
    ),
  };
}

function canUseServerSession(
  record: PyrolysisSessionRecord,
  userId: string | undefined,
) {
  if (!userId) return false;
  if (record.operator_id !== userId) return false;
  if (record.status === "cancelled") return false;
  return true;
}

async function clearLocalServerMapping(sessionId: string) {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE pyrolysis_sessions SET server_id = NULL, updated_at = ? WHERE id = ?",
      [Date.now(), sessionId],
    );
    await db.runAsync(
      "UPDATE pyrolysis_batches SET server_id = NULL, updated_at = ? WHERE session_id = ?",
      [Date.now(), sessionId],
    );
    await db.runAsync(
      "UPDATE rainbow_pyrolysis_batches SET server_id = NULL, updated_at = ? WHERE session_id = ?",
      [Date.now(), sessionId],
    );
  });
}

async function resolveServerPyrolysisSession(
  session: PyrolysisSession,
  batches: PyrolysisBatch[],
): Promise<{
  serverSession: PyrolysisSessionRecord;
  serverBatchesByKontikki: Map<string, PyrolysisBatchRecord>;
}> {
  const kontikkiIds = batches.map((row) => row.kontikkiId);
  const user = await getStoredAuthUser();

  if (session.serverId) {
    try {
      const existing = await backendFetch<PyrolysisSessionRecord>(
        `/pyrolysis-sessions/${session.serverId}`,
      );
      if (canUseServerSession(existing, user?.id)) {
        const localAlreadySaved = await localSessionHasOwnUpload(session.id);
        if (localAlreadySaved || !serverSessionHasCapture(existing)) {
          return serverSessionResult(existing);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/not found|not allowed|cancelled|no longer/i.test(message)) {
        throw err;
      }
    }
    await clearLocalServerMapping(session.id);
  }

  try {
    const created = await backendFetch<PyrolysisSessionRecord>(
      "/pyrolysis-sessions/start",
      {
        method: "POST",
        body: JSON.stringify({ kontikki_ids: kontikkiIds }),
      },
    );
    await assertFreshOwnedServerSession(session, created, user?.id);
    return serverSessionResult(created);
  } catch (err) {
    throw err;
  }
}

async function assertFreshOwnedServerSession(
  session: PyrolysisSession,
  serverSession: PyrolysisSessionRecord,
  userId: string | undefined,
) {
  if (!canUseServerSession(serverSession, userId)) {
    throw new Error("Only the person who started this kiln run can change it.");
  }

  const db = await getDb();
  const other = await db.getFirstAsync<{ id: string }>(
    "SELECT id FROM pyrolysis_sessions WHERE server_id = ? AND id != ?",
    [serverSession.id, session.id],
  );
  if (other) {
    throw new Error(
      "The server returned an existing kiln-run session. A new entry must be saved as a new record.",
    );
  }

  const alreadySaved = [
    ...(serverSession.batches ?? []),
    ...(serverSession.rainbow_batches ?? []),
  ].some(
    (batch) =>
      batch.submission_status === "submitted" ||
      Boolean(
        ("kiln_photo_url" in batch && batch.kiln_photo_url) ||
          ("feedstock_photo_url" in batch && batch.feedstock_photo_url) ||
          ("batch_number" in batch && batch.batch_number),
      ),
  );
  if (alreadySaved) {
    throw new Error(
      "The server returned an existing kiln-run session. A new entry must be saved as a new record.",
    );
  }

  const serverCreated = serverSession.created_at ? Date.parse(serverSession.created_at) : NaN;
  if (Number.isFinite(serverCreated) && serverCreated < session.createdAt - 60_000) {
    throw new Error(
      "The server returned an existing kiln-run session. A new entry must be saved as a new record.",
    );
  }
}

async function localSessionHasOwnUpload(sessionId: string) {
  const db = await getDb();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT (
        (SELECT COUNT(*) FROM pyrolysis_batches
          WHERE session_id = ? AND (sync_status = ? OR kiln_photo_url IS NOT NULL OR feedstock_photo_url IS NOT NULL))
        + (SELECT COUNT(*) FROM rainbow_pyrolysis_batches
          WHERE session_id = ? AND (sync_status = ? OR kiln_photo_url IS NOT NULL OR feedstock_photo_url IS NOT NULL))
      ) as count`,
    [sessionId, "synced", sessionId, "synced"],
  );
  return (row?.count ?? 0) > 0;
}

function serverSessionHasCapture(session: PyrolysisSessionRecord) {
  return [...(session.batches ?? []), ...(session.rainbow_batches ?? [])].some((batch) =>
    serverBatchHasCapture(batch),
  );
}

function serverBatchHasCapture(batch: {
  submission_status?: string;
  kiln_photo_url?: string | null;
  feedstock_photo_url?: string | null;
  batch_number?: string | null;
}) {
  return (
    batch.submission_status === "submitted" ||
    Boolean(batch.kiln_photo_url || batch.feedstock_photo_url || batch.batch_number)
  );
}

async function keepOwnSavedBatchOrRefuse(
  db: Awaited<ReturnType<typeof getDb>>,
  table: "pyrolysis_batches" | "rainbow_pyrolysis_batches",
  localBatch: { id: string; serverId: string | null },
  serverBatch: {
    id: string;
    submission_status?: string;
    kiln_photo_url?: string | null;
    feedstock_photo_url?: string | null;
    batch_number?: string | null;
  },
): Promise<boolean> {
  if (!serverBatchHasCapture(serverBatch)) return false;
  if (localBatch.serverId === serverBatch.id && serverBatch.submission_status === "submitted") {
    await db.runAsync(
      `UPDATE ${table} SET sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?`,
      ["synced", Date.now(), localBatch.id],
    );
    return true;
  }
  if (localBatch.serverId === serverBatch.id) return false;
  throw new Error(
    "This kiln run is already saved as a different entry. Start a new session.",
  );
}

async function persistServerSessionMapping(
  session: PyrolysisSession,
  batches: PyrolysisBatch[],
  serverSession: PyrolysisSessionRecord,
  serverBatchesByKontikki: Map<string, PyrolysisBatchRecord>,
) {
  const db = await getDb();

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "UPDATE pyrolysis_sessions SET server_id = ?, updated_at = ? WHERE id = ?",
      [serverSession.id, Date.now(), session.id],
    );

    for (const localBatch of batches) {
      const serverBatch = serverBatchesByKontikki.get(localBatch.kontikkiId);
      if (!serverBatch) continue;

      await db.runAsync(
        "UPDATE pyrolysis_batches SET server_id = ?, generated_batch_code = COALESCE(?, generated_batch_code), updated_at = ? WHERE id = ?",
        [serverBatch.id, serverBatch.generated_batch_code ?? null, Date.now(), localBatch.id],
      );
    }
  });
}

function isUploadedLockError(error: unknown) {
  return error instanceof Error && error.message.includes("can no longer be changed");
}

async function syncSubmittedCsiBatch(input: {
  db: Awaited<ReturnType<typeof getDb>>;
  localBatch: PyrolysisBatch;
  serverBatchesByKontikki: Map<string, PyrolysisBatchRecord>;
  serverId: string;
  incompleteRescueIds: Set<string>;
}) {
  const { db, localBatch, serverBatchesByKontikki, serverId, incompleteRescueIds } = input;
  const serverBatch = serverBatchesByKontikki.get(localBatch.kontikkiId);
  const serverBatchId = serverBatch?.id;
  if (!serverBatchId) {
    throw new Error(`Server batch missing for kontikki ${localBatch.kontikkiCode}.`);
  }
  if (localBatch.submissionStatus !== "submitted") return;
  const hasSavedData = csiBatchHasSavedData(localBatch);
  const isDraft = false;
  if (!ALLOW_EDIT_SYNCED_KILN_RUNS && localBatch.uploadStatus === "synced") return;
  if (await keepOwnSavedBatchOrRefuse(db, "pyrolysis_batches", localBatch, serverBatch)) {
    return;
  }

  let payload = await assembleBatchPayload(localBatch.id);
  try {
    payload = await uploadPyrolysisBatchPhotos(serverBatchId, localBatch.id, payload);
  } catch (error) {
    if (!isDraft) throw error;
  }

  const apiRecord = batchToApiRecord(localBatch, payload);
  apiRecord.id = serverBatchId;
  apiRecord.submission_status = isDraft ? "draft" : "submitted";
  let serverUploadedAtValue: string | null = null;

  try {
    const uploadedSession = await backendFetch<PyrolysisSessionRecord>(
      `/pyrolysis-sessions/${serverId}/batches/${serverBatchId}`,
      {
        method: "PATCH",
        body: JSON.stringify(
          sanitizeApiBatchPayload({
            ...apiRecord,
            incomplete_rescue:
              isDraft ||
              hasSavedData ||
              incompleteRescueIds.has(localBatch.id) ||
              undefined,
            id: undefined,
            session_id: undefined,
            kontikki_id: undefined,
            kontikki_code: undefined,
            created_at: undefined,
            updated_at: undefined,
          }),
        ),
      },
    );
    const uploadedBatch = uploadedSession.batches.find((row) => row.id === serverBatchId);
    serverUploadedAtValue = uploadedBatch?.uploaded_at ?? null;
    if (uploadedBatch?.generated_batch_code) {
      await db.runAsync(
        "UPDATE pyrolysis_batches SET generated_batch_code = ? WHERE id = ?",
        [uploadedBatch.generated_batch_code, localBatch.id],
      );
    }
  } catch (error) {
    if (!isUploadedLockError(error) || ALLOW_EDIT_SYNCED_KILN_RUNS) throw error;
    const current = await backendFetch<PyrolysisSessionRecord>(
      `/pyrolysis-sessions/${serverId}`,
    );
    const locked = current.batches.find((row) => row.id === serverBatchId);
    serverUploadedAtValue = locked?.uploaded_at ?? serverUploadedAtValue;
    if (locked?.generated_batch_code) {
      await db.runAsync(
        "UPDATE pyrolysis_batches SET generated_batch_code = ? WHERE id = ?",
        [locked.generated_batch_code, localBatch.id],
      );
    }
  }

  await applyBatchPayload(localBatch.id, payload);

  await db.runAsync(
    "UPDATE pyrolysis_batches SET server_id = ?, submission_status = ?, sync_status = ?, sync_error = NULL, review_status = COALESCE(review_status, ?), updated_at = ? WHERE id = ?",
    [serverBatchId, isDraft ? "draft" : "submitted", "synced", isDraft ? null : "pending", Date.now(), localBatch.id],
  );
  await stampUploadedAt(db, "pyrolysis_batches", localBatch.id, serverUploadedAtValue);
}

async function syncSubmittedRainbowBatch(input: {
  db: Awaited<ReturnType<typeof getDb>>;
  localBatch: Awaited<ReturnType<typeof listRainbowBatchesForSession>>[number];
  rainbowByKontikki: Map<string, RainbowPyrolysisBatchRecord>;
  serverId: string;
  incompleteRescueIds: Set<string>;
}) {
  const { db, localBatch, rainbowByKontikki, serverId, incompleteRescueIds } = input;
  const serverBatch = rainbowByKontikki.get(localBatch.kontikkiId);
  const serverBatchId = serverBatch?.id;
  if (!serverBatchId) {
    throw new Error(`Server Rainbow batch missing for kontikki ${localBatch.kontikkiCode}.`);
  }
  if (localBatch.submissionStatus !== "submitted") return;
  const hasSavedData = rainbowBatchHasSavedData(localBatch);
  const isDraft = false;
  if (!ALLOW_EDIT_SYNCED_KILN_RUNS && localBatch.uploadStatus === "synced") return;
  if (await keepOwnSavedBatchOrRefuse(db, "rainbow_pyrolysis_batches", localBatch, serverBatch)) {
    return;
  }

  const draft = await loadRainbowDraft(localBatch.id);
  let uploaded = rainbowDraftToKontikkiData(draft);
  let loads = draft.biomassLoads;
  try {
    const photos = await uploadRainbowPhotos(
      serverBatchId,
      localBatch.id,
      uploaded,
      draft.biomassLoads,
    );
    uploaded = photos.data;
    loads = photos.loads;
    await saveRainbowInfoLocal(localBatch.id, uploaded);
    await saveRainbowMoistureLocal(localBatch.id, uploaded.moisture_readings ?? []);
    await saveRainbowBiomassLoadsLocal(localBatch.id, loads, uploaded);
    await saveRainbowYieldLocal(localBatch.id, uploaded);
    await saveRainbowSampleLocal(localBatch.id, uploaded);
  } catch (error) {
    if (!isDraft) throw error;
  }

  const refreshed = await loadRainbowDraft(localBatch.id);
  const apiRecord = toRainbowApiRecord(refreshed);
  const rescueIncomplete =
    isDraft ||
    hasSavedData ||
    incompleteRescueIds.has(localBatch.id) ||
    (ALLOW_EDIT_SYNCED_KILN_RUNS && !apiRecord.kiln_photo_url);
  if (isDraft) {
    apiRecord.submission_status = "draft";
  } else if (apiRecord.kiln_photo_url || rescueIncomplete) {
    apiRecord.submission_status = "submitted";
  } else {
    // The live API rejects a submitted Rainbow run that has no kiln photo.
    // Save the partial entry, keep it locked on the phone, and close the
    // session so it cannot be edited.
    apiRecord.submission_status = "draft";
    apiRecord.info_completed = false;
  }
  let serverUploadedAtValue: string | null = null;

  try {
    const uploadedSession = await backendFetch<PyrolysisSessionRecord>(
      `/pyrolysis-sessions/${serverId}/rainbow-batches/${serverBatchId}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          ...apiRecord,
          incomplete_rescue: rescueIncomplete || undefined,
          id: undefined,
          session_id: undefined,
          kontikki_id: undefined,
          kontikki_code: undefined,
          protocol: undefined,
          created_at: undefined,
          updated_at: undefined,
        }),
      },
    );
    const uploadedBatch = (uploadedSession.rainbow_batches ?? []).find(
      (row) => row.id === serverBatchId,
    );
    serverUploadedAtValue = uploadedBatch?.uploaded_at ?? null;
    if (uploadedBatch?.generated_batch_code) {
      await db.runAsync(
        "UPDATE rainbow_pyrolysis_batches SET generated_batch_code = ? WHERE id = ?",
        [uploadedBatch.generated_batch_code, localBatch.id],
      );
    }
    if (uploadedBatch?.kiln_run_code) {
      await db.runAsync(
        "UPDATE rainbow_pyrolysis_batches SET kiln_run_code = ? WHERE id = ?",
        [uploadedBatch.kiln_run_code, localBatch.id],
      );
    }
  } catch (error) {
    if (!isUploadedLockError(error) || ALLOW_EDIT_SYNCED_KILN_RUNS) throw error;
    const current = await backendFetch<PyrolysisSessionRecord>(
      `/pyrolysis-sessions/${serverId}`,
    );
    const locked = (current.rainbow_batches ?? []).find((row) => row.id === serverBatchId);
    serverUploadedAtValue = locked?.uploaded_at ?? serverUploadedAtValue;
    if (locked?.generated_batch_code) {
      await db.runAsync(
        "UPDATE rainbow_pyrolysis_batches SET generated_batch_code = ? WHERE id = ?",
        [locked.generated_batch_code, localBatch.id],
      );
    }
    if (locked?.kiln_run_code) {
      await db.runAsync(
        "UPDATE rainbow_pyrolysis_batches SET kiln_run_code = ? WHERE id = ?",
        [locked.kiln_run_code, localBatch.id],
      );
    }
  }

  await db.runAsync(
    "UPDATE rainbow_pyrolysis_batches SET server_id = ?, submission_status = ?, sync_status = ?, sync_error = NULL, review_status = COALESCE(review_status, ?), updated_at = ? WHERE id = ?",
    [serverBatchId, isDraft ? "draft" : "submitted", "synced", isDraft ? null : "pending", Date.now(), localBatch.id],
  );
  await stampUploadedAt(db, "rainbow_pyrolysis_batches", localBatch.id, serverUploadedAtValue);
}

export async function syncPyrolysisBatch(session: PyrolysisSession) {
  const db = await getDb();
  const user = await getStoredAuthUser();
  if (user?.id && session.operatorId && session.operatorId !== user.id) {
    await db.runAsync(
      "UPDATE pyrolysis_sessions SET sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
      ["synced", Date.now(), session.id],
    );
    return;
  }
  const batchRows = await db.getAllAsync<any>(
    "SELECT * FROM pyrolysis_batches WHERE session_id = ?",
    [session.id],
  );
  const batches = batchRows.map(rowToPyrolysisBatch);
  const rainbowBatches = await listRainbowBatchesForSession(session.id);
  const sessionRows = await getSessionKontikkis(session.id);
  const incompleteRescueIds = new Set(
    sessionRows
      .filter((row) => row.submissionStatus === "submitted" && !isKontikkiReadyToSubmit(row))
      .map((row) => row.id),
  );

  const { serverSession, serverBatchesByKontikki } =
    await resolveServerPyrolysisSession(session, [
      ...batches,
      ...rainbowBatches.map((row) => ({ kontikkiId: row.kontikkiId } as PyrolysisBatch)),
    ]);

  if (user?.id && serverSession.operator_id !== user.id) {
    await clearLocalServerMapping(session.id);
    throw new Error("Only the person who started this kiln run can change it.");
  }
  if (serverSession.status === "cancelled") {
    await clearLocalServerMapping(session.id);
    throw new Error("This kiln-run session is cancelled. Start a fresh session for this kiln.");
  }

  const serverId = serverSession.id;
  await persistServerSessionMapping(session, batches, serverSession, serverBatchesByKontikki);

  const rainbowByKontikki = new Map(
    (serverSession.rainbow_batches ?? []).map((row) => [row.kontikki_id, row] as const),
  );
  await db.withTransactionAsync(async () => {
    for (const localBatch of rainbowBatches) {
      const serverBatch = rainbowByKontikki.get(localBatch.kontikkiId);
      if (!serverBatch) continue;
      await db.runAsync(
        "UPDATE rainbow_pyrolysis_batches SET server_id = ?, generated_batch_code = COALESCE(?, generated_batch_code), kiln_run_code = COALESCE(?, kiln_run_code), updated_at = ? WHERE id = ?",
        [serverBatch.id, serverBatch.generated_batch_code ?? null, serverBatch.kiln_run_code ?? null, Date.now(), localBatch.id],
      );
    }
  });

  for (const localBatch of batches) {
    if (!serverBatchesByKontikki.get(localBatch.kontikkiId)?.id) {
      throw new Error(`Server batch missing for kontikki ${localBatch.kontikkiCode}.`);
    }
  }
  for (const localBatch of rainbowBatches) {
    if (!rainbowByKontikki.get(localBatch.kontikkiId)?.id) {
      throw new Error(`Server Rainbow batch missing for kontikki ${localBatch.kontikkiCode}.`);
    }
  }

  const uploadJobs = [
    ...batches
      .filter(
        (localBatch) =>
          localBatch.submissionStatus === "submitted" &&
          (ALLOW_EDIT_SYNCED_KILN_RUNS || localBatch.uploadStatus !== "synced"),
      )
      .map(
        (localBatch) => () =>
          syncSubmittedCsiBatch({
            db,
            localBatch,
            serverBatchesByKontikki,
            serverId,
            incompleteRescueIds,
          }),
      ),
    ...rainbowBatches
      .filter(
        (localBatch) =>
          localBatch.submissionStatus === "submitted" &&
          (ALLOW_EDIT_SYNCED_KILN_RUNS || localBatch.uploadStatus !== "synced"),
      )
      .map(
        (localBatch) => () =>
          syncSubmittedRainbowBatch({
            db,
            localBatch,
            rainbowByKontikki,
            serverId,
            incompleteRescueIds,
          }),
      ),
  ];
  const failedUploads: unknown[] = [];
  await Promise.all(
    uploadJobs.map(async (uploadJob) => {
      try {
        await uploadJob();
      } catch (error) {
        failedUploads.push(error);
      }
    }),
  );
  if (failedUploads.length > 0) {
    const first = failedUploads[0];
    throw first instanceof Error ? first : new Error(String(first));
  }

  const remainingCsi = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) as count FROM pyrolysis_batches WHERE session_id = ? AND submission_status != ?",
    [session.id, "submitted"],
  );
  const remainingRainbow = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) as count FROM rainbow_pyrolysis_batches WHERE session_id = ? AND submission_status != ?",
    [session.id, "submitted"],
  );
  const hasRemainingDrafts =
    (remainingCsi?.count ?? 0) + (remainingRainbow?.count ?? 0) > 0;

  if (!hasRemainingDrafts && serverSession.status !== "completed") {
    await backendFetch(`/pyrolysis-sessions/${serverId}/step`, {
      method: "PATCH",
      body: JSON.stringify({ current_step: "complete" }),
    });

    await backendFetch(`/pyrolysis-sessions/${serverId}/complete`, {
      method: "POST",
    });
  }

  const pendingAfterSync = await db.getFirstAsync<{ count: number }>(
    `SELECT (
        (SELECT COUNT(*) FROM pyrolysis_batches WHERE session_id = ? AND submission_status = ? AND sync_status != ?)
        + (SELECT COUNT(*) FROM rainbow_pyrolysis_batches WHERE session_id = ? AND submission_status = ? AND sync_status != ?)
      ) as count`,
    [session.id, "submitted", "synced", session.id, "submitted", "synced"],
  );
  await db.runAsync(
    "UPDATE pyrolysis_sessions SET server_id = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    [serverId, (pendingAfterSync?.count ?? 0) > 0 ? "pending" : "synced", Date.now(), session.id],
  );
  await stampUploadedAt(db, "pyrolysis_sessions", session.id, serverSession.uploaded_at ?? null);
}
