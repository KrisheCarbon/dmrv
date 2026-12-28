import {
  toPostgresJson,
  kontikkiWorkflowProgress,
  pyrolysisProtocolForRegistry,
  rainbowKontikkiWorkflowProgress,
  type PyrolysisBatchRecord,
  type PyrolysisKontikkiOption,
  type PyrolysisKontikkiWorkflowSection,
  type PyrolysisSessionRecord,
  type PyrolysisStep,
  type PyrolysisKontikkiData,
  type PyrolysisProtocol,
  type RainbowBiomassLoad,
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
  syncQueueItemToRow,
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

const LOCAL_SYNC_STATUS = "local";

export type SessionKontikkiView = {
  id: string;
  sessionId: string;
  serverId: string | null;
  kontikkiId: string;
  kontikkiCode: string;
  zoneName: string | null;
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
    zoneName: batch.zoneName,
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
  const row = await db.getFirstAsync<any>(
    "SELECT * FROM pyrolysis_sessions WHERE id = ?",
    [sessionId],
  );
  if (!row) {
    throw new Error(`Pyrolysis session with id ${sessionId} not found`);
  }
  return rowToPyrolysisSession(row);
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
    zone_id: row.zone_id,
    zone_name: row.zone?.name ?? null,
    zone_registry: row.zone?.registry ?? null,
    capacity: row.capacity ?? null,
  };
}

export async function fetchAvailableKontikkis(): Promise<{
  kontikkis: PyrolysisKontikkiOption[];
  occupiedIds: Set<string>;
}> {
  const overview: MobileNetworkOverview = await fetchMobileNetworkOverview();
  const occupiedIds = await getLocallyOccupiedKontikkiIds();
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
  for (const row of rows) {
    const batch = rowToPyrolysisBatch(row);
    const payload = await assembleBatchPayload(batch.id);
    views.push(toView(batch, payload));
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
      zoneName: batch.zoneName,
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
      if (pyrolysisProtocolForRegistry(kontikki.zone_registry) === "rainbow") {
        await insertRainbowBatchLocal(sessionId, kontikki, now, db);
        continue;
      }

      const batchRow = pyrolysisBatchToRow({
        sessionId,
        serverId: null,
        kontikkiId: kontikki.id,
        kontikkiCode: kontikki.kontikki_code,
        zoneName: kontikki.zone_name ?? null,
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
 * A final submit passes every draft in the session, including ones that are
 * not fully completed. Once submitted, those entries can no longer be changed.
 */
export async function submitSelectedKontikkisLocal(
  sessionId: string,
  batchRowIds: string[],
) {
  if (batchRowIds.length === 0) {
    throw new Error("Select at least one kontikki to submit.");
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
 * Removes a pyrolysis session that never received a kontikki.
 * A session that has a kontikki is a started run and cannot be deleted —
 * failed and incomplete runs are submitted with the rest.
 */
export async function deletePyrolysisDraftSession(sessionId: string) {
  const kontikkis = await getSessionKontikkis(sessionId);
  if (kontikkis.length > 0) {
    throw new Error(
      "A started run cannot be deleted. Submit the session, including failed or incomplete runs.",
    );
  }

  const db = await getDb();
  await db.runAsync(
    "DELETE FROM sync_queue WHERE entity_local_id = ? AND entity_type = ?",
    [sessionId, "pyrolysis_session"],
  );
  await db.runAsync("DELETE FROM pyrolysis_sessions WHERE id = ?", [sessionId]);
}

export function isKontikkiReadyToSubmit(row: SessionKontikkiView): boolean {
  if (row.standard === "rainbow") {
    return (
      row.infoCompleted &&
      row.moistureCompleted &&
      Boolean(row.productionCompleted) &&
      Boolean(row.yieldCompleted) &&
      row.sampleCompleted
    );
  }
  return (
    row.infoCompleted &&
    row.moistureCompleted &&
    row.pyrolysisCompleted &&
    row.sampleCompleted
  );
}

export function kontikkiSectionProgress(row: SessionKontikkiView): number {
  if (row.standard === "rainbow") {
    return rainbowKontikkiWorkflowProgress(
      {
        infoCompleted: row.infoCompleted,
        moistureCompleted: row.moistureCompleted,
        productionCompleted: Boolean(row.productionCompleted),
        yieldCompleted: Boolean(row.yieldCompleted),
        sampleCompleted: row.sampleCompleted,
      },
      row.biomassLoads ?? [],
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

async function enqueuePyrolysisBatchSync(sessionLocalId: string) {
  const db = await getDb();

  const existing = await db.getAllAsync<any>(
    "SELECT * FROM sync_queue WHERE entity_local_id = ? AND entity_type = ?",
    [sessionLocalId, "pyrolysis_session"],
  );

  const pending = existing.find((item) => item.status === "pending");
  if (pending) return;

  const failed = existing.find((item) => item.status === "failed");
  if (failed) {
    await db.runAsync(
      "UPDATE sync_queue SET status = ?, retries = ?, error_message = NULL WHERE id = ?",
      ["pending", 0, failed.id],
    );
    return;
  }

  const row = syncQueueItemToRow({
    entityType: "pyrolysis_session",
    entityLocalId: sessionLocalId,
    operation: "complete",
    status: "pending",
    retries: 0,
    errorMessage: null,
    createdAt: Date.now(),
  });
  const { sql, args } = buildInsert("sync_queue", { id: generateId(), ...row });
  await db.runAsync(sql, args);
}

function sanitizeApiBatchPayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...payload };
  if (next.feedstock_id === "") next.feedstock_id = null;
  return toPostgresJson(next);
}

async function resolveServerPyrolysisSession(
  session: PyrolysisSession,
  batches: PyrolysisBatch[],
): Promise<{
  serverSession: PyrolysisSessionRecord;
  serverBatchesByKontikki: Map<string, PyrolysisBatchRecord>;
}> {
  const kontikkiIds = batches.map((row) => row.kontikkiId);

  if (session.serverId) {
    const existing = await backendFetch<PyrolysisSessionRecord>(
      `/pyrolysis-sessions/${session.serverId}`,
    );
    return {
      serverSession: existing,
      serverBatchesByKontikki: new Map(
        existing.batches.map((row) => [row.kontikki_id, row]),
      ),
    };
  }

  try {
    const created = await backendFetch<PyrolysisSessionRecord>(
      "/pyrolysis-sessions/start",
      {
        method: "POST",
        body: JSON.stringify({ kontikki_ids: kontikkiIds }),
      },
    );
    return {
      serverSession: created,
      serverBatchesByKontikki: new Map(
        created.batches.map((row) => [row.kontikki_id, row]),
      ),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/active batch|already in an active/i.test(message)) {
      throw err;
    }

    const list = await backendFetch<PyrolysisSessionRecord[]>("/pyrolysis-sessions");
    const resumed = list.find((row) => {
      if (row.status !== "active") return false;
      const ids = new Set([
        ...row.batches.map((batch) => batch.kontikki_id),
        ...(row.rainbow_batches ?? []).map((batch) => batch.kontikki_id),
      ]);
      return kontikkiIds.every((id) => ids.has(id));
    });

    if (!resumed) throw err;

    return {
      serverSession: resumed,
      serverBatchesByKontikki: new Map(
        resumed.batches.map((row) => [row.kontikki_id, row]),
      ),
    };
  }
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

export async function syncPyrolysisBatch(session: PyrolysisSession) {
  const db = await getDb();
  const batchRows = await db.getAllAsync<any>(
    "SELECT * FROM pyrolysis_batches WHERE session_id = ?",
    [session.id],
  );
  const batches = batchRows.map(rowToPyrolysisBatch);
  const rainbowBatches = await listRainbowBatchesForSession(session.id);

  const { serverSession, serverBatchesByKontikki } =
    await resolveServerPyrolysisSession(session, [
      ...batches,
      ...rainbowBatches.map((row) => ({ kontikkiId: row.kontikkiId } as PyrolysisBatch)),
    ]);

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

  const submittedBatches = batches.filter((batch) => batch.submissionStatus === "submitted");

  for (const localBatch of submittedBatches) {
    const serverBatch = serverBatchesByKontikki.get(localBatch.kontikkiId);
    const serverBatchId = serverBatch?.id;
    if (!serverBatchId) {
      throw new Error(`Server batch missing for kontikki ${localBatch.kontikkiCode}.`);
    }
    if (localBatch.uploadStatus === "synced") continue;

    let payload = await assembleBatchPayload(localBatch.id);
    payload = await uploadPyrolysisBatchPhotos(serverBatchId, localBatch.id, payload);

    const apiRecord = batchToApiRecord(localBatch, payload);
    apiRecord.id = serverBatchId;
    apiRecord.submission_status = "submitted";
    let serverUploadedAtValue: string | null = null;

    try {
        const uploadedSession = await backendFetch<PyrolysisSessionRecord>(
          `/pyrolysis-sessions/${serverId}/batches/${serverBatchId}`,
          {
            method: "PATCH",
            body: JSON.stringify(
              sanitizeApiBatchPayload({
                ...apiRecord,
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
        if (!isUploadedLockError(error)) throw error;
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
      "UPDATE pyrolysis_batches SET server_id = ?, sync_status = ?, sync_error = NULL, review_status = COALESCE(review_status, ?), updated_at = ? WHERE id = ?",
      [serverBatchId, "synced", "pending", Date.now(), localBatch.id],
    );
    await stampUploadedAt(db, "pyrolysis_batches", localBatch.id, serverUploadedAtValue);
  }

  const submittedRainbow = rainbowBatches.filter((batch) => batch.submissionStatus === "submitted");
  for (const localBatch of submittedRainbow) {
    const serverBatch = rainbowByKontikki.get(localBatch.kontikkiId);
    const serverBatchId = serverBatch?.id;
    if (!serverBatchId) {
      throw new Error(`Server Rainbow batch missing for kontikki ${localBatch.kontikkiCode}.`);
    }
    if (localBatch.uploadStatus === "synced") continue;

    const draft = await loadRainbowDraft(localBatch.id);
    const { data: uploaded, loads } = await uploadRainbowPhotos(
      serverBatchId,
      rainbowDraftToKontikkiData(draft),
      draft.biomassLoads,
    );
    await saveRainbowInfoLocal(localBatch.id, uploaded);
    await saveRainbowMoistureLocal(localBatch.id, uploaded.moisture_readings ?? []);
    await saveRainbowBiomassLoadsLocal(localBatch.id, loads, uploaded);
    await saveRainbowYieldLocal(localBatch.id, uploaded);
    await saveRainbowSampleLocal(localBatch.id, uploaded);

    const refreshed = await loadRainbowDraft(localBatch.id);
    const apiRecord = toRainbowApiRecord(refreshed);
    if (apiRecord.kiln_photo_url) {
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
        if (!isUploadedLockError(error)) throw error;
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
      "UPDATE rainbow_pyrolysis_batches SET server_id = ?, sync_status = ?, sync_error = NULL, review_status = COALESCE(review_status, ?), updated_at = ? WHERE id = ?",
      [serverBatchId, "synced", "pending", Date.now(), localBatch.id],
    );
    await stampUploadedAt(db, "rainbow_pyrolysis_batches", localBatch.id, serverUploadedAtValue);
  }

  const hasRemainingDrafts =
    batches.some((batch) => batch.submissionStatus !== "submitted") ||
    rainbowBatches.some((batch) => batch.submissionStatus !== "submitted");

  if (!hasRemainingDrafts && serverSession.status !== "completed") {
    await backendFetch(`/pyrolysis-sessions/${serverId}/step`, {
      method: "PATCH",
      body: JSON.stringify({ current_step: "complete" }),
    });

    await backendFetch(`/pyrolysis-sessions/${serverId}/complete`, {
      method: "POST",
    });
  }

  await db.runAsync(
    "UPDATE pyrolysis_sessions SET server_id = ?, sync_status = ?, sync_error = NULL, updated_at = ? WHERE id = ?",
    [serverId, "synced", Date.now(), session.id],
  );
  await stampUploadedAt(db, "pyrolysis_sessions", session.id, serverSession.uploaded_at ?? null);
}
