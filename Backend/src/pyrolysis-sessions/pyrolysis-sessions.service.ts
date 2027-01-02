import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canAccessMobileApp,
  isRainbowInfoComplete,
  isRainbowMoistureComplete,
  isRainbowProductionComplete,
  isSamplePacketRecorded,
  escapeIlikeExact,
  normalizeSampleQrCode,
  pyrolysisProtocolForRegistry,
  rainbowRequiredMoistureCount,
  type PyrolysisBatchRecord,
  type PyrolysisSessionRecord,
  type PyrolysisStep,
  type RainbowPyrolysisBatchRecord,
  type StartPyrolysisSessionPayload,
} from '@krishecarbon/shared';
import { randomUUID } from 'crypto';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';
import { EvidenceFingerprintsService } from '../evidence-fingerprints/evidence-fingerprints.service';
import { MobileNetworkService } from '../mobile-network/mobile-network.service';
import { ProductionBatchesService } from '../production-batches/production-batches.service';
import {
  assertSupervisorCannotEnter,
  clusterPeerIds,
} from '../farms/farm-visibility';

const BATCH_UPDATABLE_FIELDS = [
  'batch_number',
  'feedstock_quantity',
  'avg_feedstock_size_cm',
  'feedstock_id',
  'feedstock_name',
  'source_farm_id',
  'source_farm_name',
  'source_farm_field_id',
  'source_field_code',
  'location_lat',
  'location_lng',
  'location_address',
  'kiln_photo_url',
  'kiln_photo_metadata',
  'ground_pour_photo_url',
  'ground_pour_photo_metadata',
  'feedstock_photo_url',
  'feedstock_size_photo_url',
  'feedstock_photo_metadata',
  'feedstock_size_photo_metadata',
  'moisture_reading_1',
  'moisture_reading_2',
  'moisture_reading_3',
  'moisture_reading_4',
  'moisture_reading_5',
  'moisture_photo_url_1',
  'moisture_photo_url_2',
  'moisture_photo_url_3',
  'moisture_photo_url_4',
  'moisture_photo_url_5',
  'moisture_photo_metadata_1',
  'moisture_photo_metadata_2',
  'moisture_photo_metadata_3',
  'moisture_photo_metadata_4',
  'moisture_photo_metadata_5',
  'stage_initial_photo_url',
  'stage_middle_photo_url',
  'stage_final_photo_url',
  'stage_quenching_photo_url',
  'stage_initial_captured_at',
  'stage_middle_captured_at',
  'stage_final_captured_at',
  'stage_quenching_captured_at',
  'stage_initial_saved_at',
  'stage_middle_saved_at',
  'stage_final_saved_at',
  'stage_quenching_saved_at',
  'stage_initial_photo_metadata',
  'stage_middle_photo_metadata',
  'stage_final_photo_metadata',
  'stage_quenching_photo_metadata',
  'info_completed',
  'moisture_completed',
  'pyrolysis_completed',
  'info_saved_at',
  'moisture_saved_at',
  'pyrolysis_saved_at',
  'yield_saved_at',
  'yield_percent',
  'comment',
  'sample_id',
  'sample_photo_url',
  'sample_photo_metadata',
  'sample_saved_at',
  'sample_qr_code',
  'sample_qr_photo_url',
  'sample_qr_photo_metadata',
  'sample_packet_photo_url',
  'sample_packet_photo_metadata',
  'sample_drum_photo_url',
  'sample_drum_photo_metadata',
  'submission_status',
] as const;

export type UpdatePyrolysisBatchPayload = Partial<
  Pick<PyrolysisBatchRecord, (typeof BATCH_UPDATABLE_FIELDS)[number]>
> & {
  /** One-time field rescue: accept a submitted run that is still missing photos or a sample QR. */
  incomplete_rescue?: boolean;
};

function isIncompleteRescue(payload: { incomplete_rescue?: unknown }): boolean {
  return payload.incomplete_rescue === true;
}

/** Submitted kiln runs cannot be edited. */
const ALLOW_EDIT_SUBMITTED_KILN_RUNS = false;
/** Cluster peers can view submitted kiln runs. They cannot edit them. */
const ALLOW_EDIT_CLUSTER_KILN_RUNS = false;

@Injectable()
export class PyrolysisSessionsService {
  private readonly logger = new Logger(PyrolysisSessionsService.name);

  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly mobileNetworkService: MobileNetworkService,
    private readonly fingerprints: EvidenceFingerprintsService,
    private readonly productionBatches: ProductionBatchesService,
  ) {}

  async listSessions(user: AuthenticatedUser): Promise<PyrolysisSessionRecord[]> {
    this.assertMobileAccess(user);
    const peers = await clusterPeerIds(this.db, user);

    const rows: Array<{ id: string; created_at?: string }> = [];
    for (const table of this.sessionTables) {
      let query = this.db.from(table).select('id, created_at');
      if (peers) query = query.in('operator_id', peers);
      const { data, error } = await query;
      if (error) throw new BadRequestException(error.message);
      rows.push(...((data ?? []) as Array<{ id: string; created_at?: string }>));
    }

    const byId = new Map<string, { id: string; created_at?: string }>();
    for (const row of rows) byId.set(row.id, row);
    const ordered = [...byId.values()].sort((left, right) =>
      String(right.created_at ?? '').localeCompare(String(left.created_at ?? '')),
    );

    return Promise.all(ordered.map((row) => this.getSession(user, row.id, peers)));
  }

  async startSession(
    user: AuthenticatedUser,
    payload: StartPyrolysisSessionPayload,
  ): Promise<PyrolysisSessionRecord> {
    this.assertMobileAccess(user);
    assertSupervisorCannotEnter(user, 'pyrolysis');

    const kontikkiIds = [...new Set(payload.kontikki_ids ?? [])];
    if (kontikkiIds.length === 0) {
      throw new BadRequestException('Select at least one kontikki.');
    }

    const allowed = await this.getAllowedKontikkiIds(user);
    const unauthorized = kontikkiIds.filter((id) => !allowed.has(id));
    if (unauthorized.length > 0) {
      throw new ForbiddenException('One or more kontikkis are not in your cluster.');
    }

    // Each start is a new session. An earlier run on the same kiln stays as its own record.

    const { data: kontikkis, error: kontikkiError } = await this.db
      .from('kontikkis')
      .select(
        `
        id,
        kontikki_code,
        status,
        use_model,
        cluster_id,
        cluster:clusters ( registry, name )
      `,
      )
      .in('id', kontikkiIds);

    if (kontikkiError) throw new BadRequestException(kontikkiError.message);
    if ((kontikkis ?? []).length !== kontikkiIds.length) {
      throw new BadRequestException('One or more kontikkis were not found.');
    }

    const inactive = (kontikkis ?? []).filter((row) => row.status !== 'active');
    if (inactive.length > 0) {
      throw new BadRequestException('Only active kontikkis can start a batch.');
    }
    const uses = new Set(
      (kontikkis ?? []).map((row) => (row.use_model === 'mobile' ? 'mobile' : 'hub')),
    );
    if (uses.size > 1) {
      throw new BadRequestException(
        'Start hub kilns and mobile kilns as separate runs. They follow different steps.',
      );
    }

    const sessionId = randomUUID();
    const csiRows = [];
    const rainbowRows = [];
    for (const row of kontikkis ?? []) {
      const clusterRaw = row.cluster as
        | { registry?: string | null; name?: string | null }
        | { registry?: string | null; name?: string | null }[]
        | null;
      const cluster = Array.isArray(clusterRaw) ? clusterRaw[0] : clusterRaw;
      const protocol = pyrolysisProtocolForRegistry(cluster?.registry);
      const kilnUse = row.use_model === 'mobile' ? 'mobile' : 'hub';
      if (protocol === 'rainbow') {
        rainbowRows.push({
          session_id: sessionId,
          kontikki_id: row.id,
          kontikki_code: row.kontikki_code,
          cluster_id: row.cluster_id,
          cluster_name: cluster?.name ?? null,
          kiln_use: kilnUse,
        });
      } else {
        csiRows.push({
          session_id: sessionId,
          kontikki_id: row.id,
          kontikki_code: row.kontikki_code,
          kiln_use: kilnUse,
        });
      }
    }

    const sessionRow = {
      id: sessionId,
      operator_id: user.id,
      status: 'active',
      current_step: 'info',
    };
    if (csiRows.length > 0) {
      const { error: sessionError } = await this.db
        .from('csi_pyrolysis_sessions')
        .insert(sessionRow);
      if (sessionError) throw new BadRequestException(sessionError.message);
    }
    if (rainbowRows.length > 0) {
      const { error: sessionError } = await this.db
        .from('rainbow_pyrolysis_sessions')
        .insert(sessionRow);
      if (sessionError) {
        await this.deleteSessions(sessionId);
        throw new BadRequestException(sessionError.message);
      }
    }

    if (csiRows.length > 0) {
      const { error: batchError } = await this.db
        .from('csi_pyrolysis_batches')
        .insert(csiRows);
      if (batchError) {
        await this.deleteSessions(sessionId);
        throw new BadRequestException(batchError.message);
      }
    }

    if (rainbowRows.length > 0) {
      const { data: rainbowBatches, error: rainbowError } = await this.db
        .from('rainbow_pyrolysis_batches')
        .insert(rainbowRows)
        .select('id');
      if (rainbowError) {
        await this.deleteSessions(sessionId);
        throw new BadRequestException(rainbowError.message);
      }
      const moistureRows = (rainbowBatches ?? []).flatMap((batch) =>
        Array.from({ length: 10 }, (_, index) => ({
          batch_id: batch.id,
          slot: index + 1,
        })),
      );
      if (moistureRows.length > 0) {
        const { error: moistureError } = await this.db
          .from('rainbow_pyrolysis_moisture')
          .insert(moistureRows);
        if (moistureError) {
          await this.deleteSessions(sessionId);
          throw new BadRequestException(moistureError.message);
        }
      }
    }

    return this.getSession(user, sessionId);
  }

  async getSession(
    user: AuthenticatedUser,
    sessionId: string,
    knownPeers?: string[] | null,
  ): Promise<PyrolysisSessionRecord> {
    this.assertMobileAccess(user);

    const data = await this.readSessionRow(sessionId);
    if (!data) throw new NotFoundException('Pyrolysis session not found.');
    const peers =
      knownPeers === undefined
        ? await clusterPeerIds(this.db, user)
        : knownPeers;
    const operatorId = String(data.operator_id ?? '');
    if (operatorId !== user.id && peers !== null && !peers.includes(operatorId)) {
      throw new ForbiddenException('Not allowed to view this session.');
    }

    const batches = await this.loadBatchesForSession(sessionId);
    const rainbowBatches = await this.loadRainbowBatchesForSession(sessionId);
    return {
      id: data.id as string,
      operator_id: data.operator_id as string,
      status: data.status as PyrolysisSessionRecord['status'],
      current_step: data.current_step as PyrolysisSessionRecord['current_step'],
      batches,
      rainbow_batches: rainbowBatches,
      uploaded_at: (data.uploaded_at as string | null) ?? null,
      created_at: data.created_at as string | undefined,
      updated_at: data.updated_at as string | undefined,
    };
  }

  async updateSessionStep(
    user: AuthenticatedUser,
    sessionId: string,
    currentStep: PyrolysisStep,
  ): Promise<PyrolysisSessionRecord> {
    await this.assertCanChangeSession(user, sessionId);

    await this.patchSessions(sessionId, {
      current_step: currentStep,
      updated_at: new Date().toISOString(),
    });
    return this.getSession(user, sessionId);
  }

  async updateBatch(
    user: AuthenticatedUser,
    sessionId: string,
    batchId: string,
    payload: UpdatePyrolysisBatchPayload,
  ): Promise<PyrolysisSessionRecord> {
    await this.assertCanChangeSession(user, sessionId);
    const session = await this.getSession(user, sessionId);
    const existing = session.batches.find((row) => row.id === batchId);
    if (!existing) throw new NotFoundException('Batch not found in this session.');
    if (!ALLOW_EDIT_SUBMITTED_KILN_RUNS && existing.submission_status === 'submitted') {
      throw new ConflictException('This kiln run is uploaded and can no longer be changed.');
    }

    const kilnPhoto =
      payload.kiln_photo_url !== undefined ? payload.kiln_photo_url : existing.kiln_photo_url;
    if (
      !isIncompleteRescue(payload) &&
      (payload.info_completed || payload.submission_status === 'submitted') &&
      !kilnPhoto
    ) {
      throw new BadRequestException(
        'Take a photo of the kontikki before completing this batch.',
      );
    }
    const batchUpdates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      uploaded_at: new Date().toISOString(),
    };

    for (const field of BATCH_UPDATABLE_FIELDS) {
      if (payload[field] !== undefined) batchUpdates[field] = payload[field];
    }
    this.applyScannedSampleId(batchUpdates);

    const scannedCode = normalizeSampleQrCode(batchUpdates.sample_qr_code as string | null | undefined);
    if (scannedCode) await this.assertSampleQrFree(scannedCode, batchId);

    const { error: batchError } = await this.db
      .from('csi_pyrolysis_batches')
      .update(batchUpdates)
      .eq('id', batchId)
      .eq('session_id', sessionId);

    if (batchError) {
      if (batchError.code === '23505' && batchError.message.includes('sample_qr')) {
        throw new BadRequestException('This sample QR is already on another kiln run.');
      }
      throw new BadRequestException(batchError.message);
    }

    await this.assignGeneratedBatchCode(
      'csi',
      batchId,
      payload.submission_status === 'submitted',
    );
    await this.rememberFingerprints('csi', batchId);
    return this.getSession(user, sessionId);
  }

  async deleteBatch(
    user: AuthenticatedUser,
    sessionId: string,
    batchId: string,
  ): Promise<{ session: PyrolysisSessionRecord | null }> {
    await this.assertCanChangeSession(user, sessionId);
    const session = await this.getSession(user, sessionId);

    const batch = session.batches.find((row) => row.id === batchId);
    if (!batch) {
      throw new NotFoundException('Batch not found in this session.');
    }
    if (batch.submission_status === 'submitted') {
      throw new BadRequestException(
        'This kiln run has been submitted. Project records are kept for 10 years after the final monitoring period and cannot be deleted.',
      );
    }

    const { error } = await this.db
      .from('csi_pyrolysis_batches')
      .delete()
      .eq('id', batchId)
      .eq('session_id', sessionId);

    if (error) throw new BadRequestException(error.message);
    await this.forgetFingerprints('csi', batchId);

    const remaining = session.batches.filter((row) => row.id !== batchId);
    const rainbowRemaining = session.rainbow_batches ?? [];
    if (remaining.length === 0 && rainbowRemaining.length === 0) {
      await this.patchSessions(sessionId, {
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      });
      return { session: null };
    }

    return { session: await this.getSession(user, sessionId) };
  }

  async completeSession(
    user: AuthenticatedUser,
    sessionId: string,
  ): Promise<PyrolysisSessionRecord> {
    await this.assertCanChangeSession(user, sessionId);

    await this.patchSessions(sessionId, {
      status: 'completed',
      current_step: 'complete',
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    return this.getSession(user, sessionId);
  }

  async listBatchReviewStatuses(user: AuthenticatedUser): Promise<
    Array<{
      batch_id: string;
      review_status: string;
      reviewer_notes: string | null;
      kiln_run_code?: string | null;
      generated_batch_code?: string | null;
    }>
  > {
    this.assertMobileAccess(user);

    const peers = await clusterPeerIds(this.db, user);
    const sessionIds: string[] = [];
    for (const table of this.sessionTables) {
      let query = this.db.from(table).select('id');
      if (peers) query = query.in('operator_id', peers);
      const { data: sessions, error: sessionError } = await query;
      if (sessionError) throw new BadRequestException(sessionError.message);
      sessionIds.push(...(sessions ?? []).map((row) => row.id as string));
    }
    if (sessionIds.length === 0) return [];

    const { data, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select('id, csi_pyrolysis_batch_status ( status, reviewer_notes )')
      .in('session_id', sessionIds);

    if (error) throw new BadRequestException(error.message);

    const { data: rainbow, error: rainbowError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('id, kiln_run_code, generated_batch_code, rainbow_pyrolysis_batch_status ( status, reviewer_notes )')
      .in('session_id', sessionIds)
      .eq('submission_status', 'submitted');
    if (rainbowError) throw new BadRequestException(rainbowError.message);

    const csi = (data ?? []).map((row) => {
      const statusRow = this.unwrapRecord(row.csi_pyrolysis_batch_status);
      return {
        batch_id: row.id as string,
        review_status: (statusRow?.status as string | undefined) ?? 'pending',
        reviewer_notes: (statusRow?.reviewer_notes as string | null | undefined) ?? null,
      };
    });

    return [
      ...csi,
      ...(rainbow ?? []).filter((row) => row.kiln_run_code).map((row) => {
        const statusRow = this.unwrapRecord(row.rainbow_pyrolysis_batch_status);
        return {
          batch_id: row.id as string,
          review_status: (statusRow?.status as string | undefined) ?? 'pending',
          reviewer_notes: (statusRow?.reviewer_notes as string | null | undefined) ?? null,
          kiln_run_code: row.kiln_run_code as string,
          generated_batch_code: (row.generated_batch_code as string) ?? null,
        };
      }),
    ];
  }

  private async loadBatchesForSession(sessionId: string): Promise<PyrolysisBatchRecord[]> {
    const { data: batches, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select(
        `
        *,
        csi_pyrolysis_batch_status (
          status,
          reviewer_notes
        )
      `,
      )
      .eq('session_id', sessionId)
      .order('kontikki_code', { ascending: true });

    if (error) throw new BadRequestException(error.message);

    return (batches ?? []).map((row) => this.mapBatch(row));
  }

  private mapBatch(row: Record<string, unknown>): PyrolysisBatchRecord {
    const numeric = (value: unknown) => (value != null ? Number(value) : null);
    const batchStatus = this.unwrapRecord(row.csi_pyrolysis_batch_status);

    return {
      id: row.id as string,
      session_id: row.session_id as string,
      kontikki_id: row.kontikki_id as string,
      kontikki_code: row.kontikki_code as string,
      submission_status: ((row.submission_status as string) ?? 'draft') as PyrolysisBatchRecord['submission_status'],
      review_status: (batchStatus?.status as string | undefined) ?? 'pending',
      reviewer_notes: (batchStatus?.reviewer_notes as string | null | undefined) ?? null,
      batch_number: (row.batch_number as string) ?? null,
      generated_batch_code: (row.generated_batch_code as string) ?? null,
      feedstock_quantity: numeric(row.feedstock_quantity),
      avg_feedstock_size_cm: numeric(row.avg_feedstock_size_cm),
      feedstock_id: (row.feedstock_id as string) ?? null,
      feedstock_name: (row.feedstock_name as string) ?? null,
      source_farm_id: (row.source_farm_id as string) ?? null,
      source_farm_name: (row.source_farm_name as string) ?? null,
      source_farm_field_id: (row.source_farm_field_id as string) ?? null,
      source_field_code: (row.source_field_code as string) ?? null,
      location_lat: numeric(row.location_lat),
      location_lng: numeric(row.location_lng),
      location_address: (row.location_address as string) ?? null,
      kiln_photo_url: (row.kiln_photo_url as string) ?? null,
      kiln_photo_metadata:
        (row.kiln_photo_metadata as PyrolysisBatchRecord['kiln_photo_metadata']) ?? null,
      ground_pour_photo_url: (row.ground_pour_photo_url as string) ?? null,
      ground_pour_photo_metadata:
        (row.ground_pour_photo_metadata as PyrolysisBatchRecord['ground_pour_photo_metadata']) ??
        null,
      feedstock_photo_url: (row.feedstock_photo_url as string) ?? null,
      feedstock_size_photo_url: (row.feedstock_size_photo_url as string) ?? null,
      feedstock_photo_metadata: (row.feedstock_photo_metadata as PyrolysisBatchRecord['feedstock_photo_metadata']) ?? null,
      feedstock_size_photo_metadata: (row.feedstock_size_photo_metadata as PyrolysisBatchRecord['feedstock_size_photo_metadata']) ?? null,
      moisture_reading_1: numeric(row.moisture_reading_1),
      moisture_reading_2: numeric(row.moisture_reading_2),
      moisture_reading_3: numeric(row.moisture_reading_3),
      moisture_reading_4: numeric(row.moisture_reading_4),
      moisture_reading_5: numeric(row.moisture_reading_5),
      moisture_photo_url_1: (row.moisture_photo_url_1 as string) ?? null,
      moisture_photo_url_2: (row.moisture_photo_url_2 as string) ?? null,
      moisture_photo_url_3: (row.moisture_photo_url_3 as string) ?? null,
      moisture_photo_url_4: (row.moisture_photo_url_4 as string) ?? null,
      moisture_photo_url_5: (row.moisture_photo_url_5 as string) ?? null,
      moisture_photo_metadata_1: (row.moisture_photo_metadata_1 as PyrolysisBatchRecord['moisture_photo_metadata_1']) ?? null,
      moisture_photo_metadata_2: (row.moisture_photo_metadata_2 as PyrolysisBatchRecord['moisture_photo_metadata_2']) ?? null,
      moisture_photo_metadata_3: (row.moisture_photo_metadata_3 as PyrolysisBatchRecord['moisture_photo_metadata_3']) ?? null,
      moisture_photo_metadata_4: (row.moisture_photo_metadata_4 as PyrolysisBatchRecord['moisture_photo_metadata_4']) ?? null,
      moisture_photo_metadata_5: (row.moisture_photo_metadata_5 as PyrolysisBatchRecord['moisture_photo_metadata_5']) ?? null,
      stage_initial_photo_url: (row.stage_initial_photo_url as string) ?? null,
      stage_middle_photo_url: (row.stage_middle_photo_url as string) ?? null,
      stage_final_photo_url: (row.stage_final_photo_url as string) ?? null,
      stage_quenching_photo_url: (row.stage_quenching_photo_url as string) ?? null,
      stage_initial_captured_at: (row.stage_initial_captured_at as string) ?? null,
      stage_middle_captured_at: (row.stage_middle_captured_at as string) ?? null,
      stage_final_captured_at: (row.stage_final_captured_at as string) ?? null,
      stage_quenching_captured_at: (row.stage_quenching_captured_at as string) ?? null,
      stage_initial_saved_at: (row.stage_initial_saved_at as string) ?? null,
      stage_middle_saved_at: (row.stage_middle_saved_at as string) ?? null,
      stage_final_saved_at: (row.stage_final_saved_at as string) ?? null,
      stage_quenching_saved_at: (row.stage_quenching_saved_at as string) ?? null,
      stage_initial_photo_metadata: (row.stage_initial_photo_metadata as PyrolysisBatchRecord['stage_initial_photo_metadata']) ?? null,
      stage_middle_photo_metadata: (row.stage_middle_photo_metadata as PyrolysisBatchRecord['stage_middle_photo_metadata']) ?? null,
      stage_final_photo_metadata: (row.stage_final_photo_metadata as PyrolysisBatchRecord['stage_final_photo_metadata']) ?? null,
      stage_quenching_photo_metadata: (row.stage_quenching_photo_metadata as PyrolysisBatchRecord['stage_quenching_photo_metadata']) ?? null,
      yield_percent: numeric(row.yield_percent),
      comment: (row.comment as string) ?? null,
      sample_id: (row.sample_id as string) ?? null,
      sample_photo_url: (row.sample_photo_url as string) ?? null,
      sample_photo_metadata:
        (row.sample_photo_metadata as PyrolysisBatchRecord['sample_photo_metadata']) ??
        null,
      sample_saved_at: (row.sample_saved_at as string) ?? null,
      sample_qr_code: (row.sample_qr_code as string) ?? null,
      sample_qr_photo_url: (row.sample_qr_photo_url as string) ?? null,
      sample_qr_photo_metadata:
        (row.sample_qr_photo_metadata as PyrolysisBatchRecord['sample_qr_photo_metadata']) ??
        null,
      sample_packet_photo_url: (row.sample_packet_photo_url as string) ?? null,
      sample_packet_photo_metadata:
        (row.sample_packet_photo_metadata as PyrolysisBatchRecord['sample_packet_photo_metadata']) ??
        null,
      sample_drum_photo_url: (row.sample_drum_photo_url as string) ?? null,
      sample_drum_photo_metadata:
        (row.sample_drum_photo_metadata as PyrolysisBatchRecord['sample_drum_photo_metadata']) ??
        null,
      info_completed: Boolean(row.info_completed),
      moisture_completed: Boolean(row.moisture_completed),
      pyrolysis_completed: Boolean(row.pyrolysis_completed),
      info_saved_at: (row.info_saved_at as string) ?? null,
      moisture_saved_at: (row.moisture_saved_at as string) ?? null,
      pyrolysis_saved_at: (row.pyrolysis_saved_at as string) ?? null,
      yield_saved_at: (row.yield_saved_at as string) ?? null,
      uploaded_at: (row.uploaded_at as string | null) ?? null,
      created_at: row.created_at as string | undefined,
      updated_at: row.updated_at as string | undefined,
    };
  }

  private unwrapRecord(value: unknown): Record<string, unknown> | null {
    if (!value) return null;
    if (Array.isArray(value)) {
      return (value[0] as Record<string, unknown> | undefined) ?? null;
    }
    return value as Record<string, unknown>;
  }

  private unwrapSession(value: unknown): {
    id?: string;
    status?: string;
    operator_id?: string;
    reviewer_notes?: string | null;
  } | null {
    return this.unwrapRecord(value) as {
      id?: string;
      status?: string;
      operator_id?: string;
      reviewer_notes?: string | null;
    } | null;
  }

  private isAbandonedBatch(
    row: Pick<
      PyrolysisBatchRecord,
      | 'batch_number'
      | 'info_completed'
      | 'moisture_completed'
      | 'pyrolysis_completed'
      | 'yield_percent'
      | 'sample_id'
    >,
  ): boolean {
    return (
      !row.batch_number &&
      !row.info_completed &&
      !row.moisture_completed &&
      !row.pyrolysis_completed &&
      row.yield_percent == null &&
      !row.sample_id
    );
  }

  private readonly sessionTables = [
    'csi_pyrolysis_sessions',
    'rainbow_pyrolysis_sessions',
  ] as const;

  private async readSessionRow(sessionId: string) {
    for (const table of this.sessionTables) {
      const columns =
        'id, operator_id, status, current_step, created_at, updated_at, uploaded_at';
      let { data, error } = await this.db
        .from(table)
        .select(columns)
        .eq('id', sessionId)
        .maybeSingle();
      if (error && /uploaded_at/i.test(error.message)) {
        ({ data, error } = await this.db
          .from(table)
          .select('id, operator_id, status, current_step, created_at, updated_at')
          .eq('id', sessionId)
          .maybeSingle());
      }
      if (error) throw new BadRequestException(error.message);
      if (data) return data;
    }
    return null;
  }

  private async patchSessions(
    sessionId: string,
    patch: Record<string, unknown>,
    onlyActive = false,
  ) {
    for (const table of this.sessionTables) {
      let query = this.db.from(table).update(patch).eq('id', sessionId);
      if (onlyActive) query = query.eq('status', 'active');
      const { error } = await query;
      if (error) throw new BadRequestException(error.message);
    }
  }

  private async deleteSessions(sessionId: string) {
    for (const table of this.sessionTables) {
      const { error } = await this.db.from(table).delete().eq('id', sessionId);
      if (error) throw new BadRequestException(error.message);
    }
  }

  private async cancelSession(sessionId: string): Promise<void> {
    await this.patchSessions(
      sessionId,
      {
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      },
      true,
    );
  }

  private async resumeOrClearActiveKontikkiUse(
    user: AuthenticatedUser,
    kontikkiIds: string[],
  ): Promise<PyrolysisSessionRecord | null> {
    // Temporary field rescue: the same kontikki can be started in another session.
    return null;

    // Only draft (not-yet-submitted) batches keep a kontikki reserved —
    // once an entry is submitted it no longer blocks starting a new batch
    // for that kontikki, even while the rest of its session is still active.
    const { data: csiUse, error: activeError } = await this.db
      .from('csi_pyrolysis_batches')
      .select(
        'kontikki_id, kontikki_code, session_id, csi_pyrolysis_sessions!inner(id, status, operator_id)',
      )
      .in('kontikki_id', kontikkiIds)
      .eq('submission_status', 'draft')
      .eq('csi_pyrolysis_sessions.status', 'active');

    if (activeError) throw new BadRequestException(activeError?.message ?? 'Could not check kiln use.');

    const { data: rainbowUse, error: rainbowActiveError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select(
        'kontikki_id, kontikki_code, session_id, rainbow_pyrolysis_sessions!inner(id, status, operator_id)',
      )
      .in('kontikki_id', kontikkiIds)
      .eq('submission_status', 'draft')
      .eq('rainbow_pyrolysis_sessions.status', 'active');

    if (rainbowActiveError) throw new BadRequestException(rainbowActiveError?.message ?? 'Could not check kiln use.');

    const activeUse = [
      ...(csiUse ?? []).map((row) => ({
        kontikki_id: row.kontikki_id,
        kontikki_code: row.kontikki_code,
        session_id: row.session_id,
        session: row.csi_pyrolysis_sessions,
      })),
      ...(rainbowUse ?? []).map((row) => ({
        kontikki_id: row.kontikki_id,
        kontikki_code: row.kontikki_code,
        session_id: row.session_id,
        session: row.rainbow_pyrolysis_sessions,
      })),
    ];
    if (activeUse.length === 0) return null;

    const bySession = new Map<
      string,
      { operatorId: string; kontikkiIds: string[]; codes: string[] }
    >();

    for (const row of activeUse) {
      const session = this.unwrapSession(row.session);
      const sessionId = (session?.id as string | undefined) ?? (row.session_id as string);
      if (!sessionId) continue;

      const current = bySession.get(sessionId) ?? {
        operatorId: (session?.operator_id as string | undefined) ?? '',
        kontikkiIds: [],
        codes: [],
      };
      current.kontikkiIds.push(row.kontikki_id as string);
      if (row.kontikki_code) current.codes.push(row.kontikki_code as string);
      bySession.set(sessionId, current);
    }

    const foreign = [...bySession.entries()].filter(
      ([, value]) => value.operatorId !== user.id,
    );
    if (foreign.length > 0) {
      const codes = [...new Set(foreign.flatMap(([, value]) => value.codes))];
      throw new ConflictException(
        codes.length
          ? `One or more kontikkis are already in an active batch (${codes.join(', ')}).`
          : 'One or more kontikkis are already in an active batch.',
      );
    }

    const requested = new Set(kontikkiIds);
    for (const [sessionId] of bySession) {
      const session = await this.getSession(user, sessionId);
      const sessionKontikkiIds = new Set([
        ...session.batches.map((batch) => batch.kontikki_id),
        ...(session.rainbow_batches ?? []).map((batch) => batch.kontikki_id),
      ]);
      const coversRequested = kontikkiIds.every((id) => sessionKontikkiIds.has(id));
      if (coversRequested) {
        return session;
      }

      const abandoned = session.batches.every((batch) =>
        this.isAbandonedBatch(batch),
      );
      const overlapsRequested = session.batches.some((batch) =>
        requested.has(batch.kontikki_id),
      );
      if (abandoned && overlapsRequested) {
        await this.cancelSession(sessionId);
      }
    }

    const { data: stillLocked, error: lockedError } = await this.db
      .from('csi_pyrolysis_batches')
      .select('kontikki_code, csi_pyrolysis_sessions!inner(status, operator_id)')
      .in('kontikki_id', kontikkiIds)
      .eq('submission_status', 'draft')
      .eq('csi_pyrolysis_sessions.status', 'active');

    if (lockedError) throw new BadRequestException(lockedError?.message ?? 'Could not check kiln use.');

    const { data: rainbowLocked, error: rainbowLockedError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('kontikki_code, rainbow_pyrolysis_sessions!inner(status)')
      .in('kontikki_id', kontikkiIds)
      .eq('submission_status', 'draft')
      .eq('rainbow_pyrolysis_sessions.status', 'active');

    if (rainbowLockedError) throw new BadRequestException(rainbowLockedError?.message ?? 'Could not check kiln use.');
    const lockedRows = [...(stillLocked ?? []), ...(rainbowLocked ?? [])];
    if (lockedRows.length) {
      const codes = [
        ...new Set(
          lockedRows
            .map((row) => row.kontikki_code as string | null)
            .filter((code): code is string => Boolean(code)),
        ),
      ];
      throw new ConflictException(
        codes.length
          ? `One or more kontikkis are already in an active batch (${codes.join(', ')}). Complete or cancel that batch first.`
          : 'One or more kontikkis are already in an active batch.',
      );
    }

    return null;
  }

  private async loadRainbowBatchesForSession(
    sessionId: string,
  ): Promise<RainbowPyrolysisBatchRecord[]> {
    const { data: batches, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('*, rainbow_pyrolysis_batch_status ( status, reviewer_notes )')
      .eq('session_id', sessionId)
      .order('kontikki_code', { ascending: true });

    if (error) throw new BadRequestException(error.message);
    if (!batches?.length) return [];

    const batchIds = batches.map((row) => row.id as string);
    const { data: moisture, error: moistureError } = await this.db
      .from('rainbow_pyrolysis_moisture')
      .select('*')
      .in('batch_id', batchIds)
      .order('slot', { ascending: true });
    if (moistureError) throw new BadRequestException(moistureError.message);

    const { data: loads, error: loadsError } = await this.db
      .from('rainbow_pyrolysis_biomass_loads')
      .select('*')
      .in('batch_id', batchIds)
      .order('sequence', { ascending: true });
    if (loadsError) throw new BadRequestException(loadsError.message);

    const moistureByBatch = new Map<string, typeof moisture>();
    for (const row of moisture ?? []) {
      const list = moistureByBatch.get(row.batch_id as string) ?? [];
      list.push(row);
      moistureByBatch.set(row.batch_id as string, list);
    }
    const loadsByBatch = new Map<string, typeof loads>();
    for (const row of loads ?? []) {
      const list = loadsByBatch.get(row.batch_id as string) ?? [];
      list.push(row);
      loadsByBatch.set(row.batch_id as string, list);
    }

    return batches.map((row) => {
      const numeric = (value: unknown) => (value != null ? Number(value) : null);
      const moistureRows = moistureByBatch.get(row.id as string) ?? [];
      const loadRows = loadsByBatch.get(row.id as string) ?? [];
      const batchStatus = this.unwrapRecord(row.rainbow_pyrolysis_batch_status);
      return {
        review_status: (batchStatus?.status as string | undefined) ?? 'pending',
        reviewer_notes: (batchStatus?.reviewer_notes as string | null | undefined) ?? null,
        id: row.id as string,
        session_id: row.session_id as string,
        kontikki_id: row.kontikki_id as string,
        kontikki_code: row.kontikki_code as string,
        cluster_id: (row.cluster_id as string) ?? null,
        cluster_name: (row.cluster_name as string) ?? null,
        protocol: 'rainbow' as const,
        batch_number: (row.batch_number as string) ?? null,
      generated_batch_code: (row.generated_batch_code as string) ?? null,
        kiln_run_code: (row.kiln_run_code as string) ?? null,
        feedstock_quantity: numeric(row.feedstock_quantity),
        avg_feedstock_size_cm: numeric(row.avg_feedstock_size_cm),
        feedstock_id: (row.feedstock_id as string) ?? null,
        feedstock_name: (row.feedstock_name as string) ?? null,
        source_farm_id: (row.source_farm_id as string) ?? null,
        source_farm_name: (row.source_farm_name as string) ?? null,
        source_farm_field_id: (row.source_farm_field_id as string) ?? null,
        source_field_code: (row.source_field_code as string) ?? null,
        feedstock_class:
          row.feedstock_class === 'woody' || row.feedstock_class === 'other'
            ? row.feedstock_class
            : null,
        location_lat: numeric(row.location_lat),
        location_lng: numeric(row.location_lng),
        location_address: (row.location_address as string) ?? null,
        kiln_photo_url: (row.kiln_photo_url as string) ?? null,
        kiln_photo_metadata:
          (row.kiln_photo_metadata as RainbowPyrolysisBatchRecord['kiln_photo_metadata']) ??
          null,
        ground_pour_photo_url: (row.ground_pour_photo_url as string) ?? null,
        ground_pour_photo_metadata:
          (row.ground_pour_photo_metadata as RainbowPyrolysisBatchRecord['ground_pour_photo_metadata']) ??
          null,
        feedstock_photo_url: (row.feedstock_photo_url as string) ?? null,
        feedstock_size_photo_url: (row.feedstock_size_photo_url as string) ?? null,
        feedstock_photo_metadata:
          (row.feedstock_photo_metadata as RainbowPyrolysisBatchRecord['feedstock_photo_metadata']) ??
          null,
        feedstock_size_photo_metadata:
          (row.feedstock_size_photo_metadata as RainbowPyrolysisBatchRecord['feedstock_size_photo_metadata']) ??
          null,
        moisture: Array.from({
          length: Math.max(
            rainbowRequiredMoistureCount(
              (row.feedstock_name as string) ?? null,
              numeric(row.feedstock_quantity),
            ),
            moistureRows.reduce((max, item) => Math.max(max, Number(item.slot) || 0), 0),
          ),
        }, (_, index) => {
          const slot = moistureRows.find((item) => Number(item.slot) === index + 1);
          return {
            reading: slot?.reading != null ? Number(slot.reading) : null,
            photo_url: (slot?.photo_url as string) ?? null,
            photo_metadata:
              (slot?.photo_metadata as RainbowPyrolysisBatchRecord['moisture'][number]['photo_metadata']) ??
              null,
          };
        }),
        biomass_loads: loadRows.map((item) => ({
          id: item.id as string,
          sequence: Number(item.sequence),
          photo_url: (item.photo_url as string) ?? null,
          photo_metadata:
            (item.photo_metadata as RainbowPyrolysisBatchRecord['biomass_loads'][number]['photo_metadata']) ??
            null,
          captured_at: (item.captured_at as string) ?? null,
          note: (item.note as string) ?? null,
        })),
        info_completed: Boolean(row.info_completed),
        moisture_completed: Boolean(row.moisture_completed),
        production_completed: Boolean(row.production_completed),
        yield_completed: Boolean(row.yield_completed),
        sample_completed: Boolean(row.sample_completed),
        info_saved_at: (row.info_saved_at as string) ?? null,
        moisture_saved_at: (row.moisture_saved_at as string) ?? null,
        production_saved_at: (row.production_saved_at as string) ?? null,
        yield_saved_at: (row.yield_saved_at as string) ?? null,
        yield_percent: numeric(row.yield_percent),
        comment: (row.comment as string) ?? null,
        sample_id: (row.sample_id as string) ?? null,
        sample_photo_url: (row.sample_photo_url as string) ?? null,
        sample_photo_metadata:
          (row.sample_photo_metadata as RainbowPyrolysisBatchRecord['sample_photo_metadata']) ??
          null,
        sample_saved_at: (row.sample_saved_at as string) ?? null,
        sample_qr_code: (row.sample_qr_code as string) ?? null,
        sample_qr_photo_url: (row.sample_qr_photo_url as string) ?? null,
        sample_qr_photo_metadata:
          (row.sample_qr_photo_metadata as RainbowPyrolysisBatchRecord['sample_qr_photo_metadata']) ??
          null,
        sample_packet_photo_url: (row.sample_packet_photo_url as string) ?? null,
        sample_packet_photo_metadata:
          (row.sample_packet_photo_metadata as RainbowPyrolysisBatchRecord['sample_packet_photo_metadata']) ??
          null,
        sample_drum_photo_url: (row.sample_drum_photo_url as string) ?? null,
        sample_drum_photo_metadata:
          (row.sample_drum_photo_metadata as RainbowPyrolysisBatchRecord['sample_drum_photo_metadata']) ??
          null,
        sample_spots: Array.isArray(row.sample_spots) ? row.sample_spots : [],
        sample_pile_photo_url: (row.sample_pile_photo_url as string) ?? null,
        sample_pile_photo_metadata:
          (row.sample_pile_photo_metadata as RainbowPyrolysisBatchRecord['sample_pile_photo_metadata']) ??
          null,
        sample_bag_code: (row.sample_bag_code as string) ?? null,
        sample_bag_photo_url: (row.sample_bag_photo_url as string) ?? null,
        sample_bag_photo_metadata:
          (row.sample_bag_photo_metadata as RainbowPyrolysisBatchRecord['sample_bag_photo_metadata']) ??
          null,
        sample_bag_not_used: Boolean(row.sample_bag_not_used),
        sample_collected_at: (row.sample_collected_at as string) ?? null,
        last_layer_confirmed: Boolean(row.last_layer_confirmed),
        flame_curtain_photo_url: (row.flame_curtain_photo_url as string) ?? null,
        flame_curtain_photo_metadata:
          (row.flame_curtain_photo_metadata as RainbowPyrolysisBatchRecord['flame_curtain_photo_metadata']) ??
          null,
        volume_level_photo_url: (row.volume_level_photo_url as string) ?? null,
        volume_level_photo_metadata:
          (row.volume_level_photo_metadata as RainbowPyrolysisBatchRecord['volume_level_photo_metadata']) ??
          null,
        volume_percent:
          row.volume_percent != null && Number.isFinite(Number(row.volume_percent))
            ? Number(row.volume_percent)
            : null,
        biochar_volume_liters: numeric(row.biochar_volume_liters),
        biochar_mass_kg: numeric(row.biochar_mass_kg),
        quench_start_photo_url: (row.quench_start_photo_url as string) ?? null,
        quench_start_photo_metadata:
          (row.quench_start_photo_metadata as RainbowPyrolysisBatchRecord['quench_start_photo_metadata']) ??
          null,
        quench_end_photo_url: (row.quench_end_photo_url as string) ?? null,
        quench_end_photo_metadata:
          (row.quench_end_photo_metadata as RainbowPyrolysisBatchRecord['quench_end_photo_metadata']) ??
          null,
        submission_status: ((row.submission_status as string) ?? 'draft') as
          | 'draft'
          | 'submitted',
        uploaded_at: (row.uploaded_at as string | null) ?? null,
        created_at: row.created_at as string | undefined,
        updated_at: row.updated_at as string | undefined,
      };
    });
  }

  async updateRainbowBatch(
    user: AuthenticatedUser,
    sessionId: string,
    batchId: string,
    payload: Partial<RainbowPyrolysisBatchRecord> & { incomplete_rescue?: boolean },
  ): Promise<PyrolysisSessionRecord> {
    await this.assertCanChangeSession(user, sessionId);
    const session = await this.getSession(user, sessionId);

    const header: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    const headerFields = [
      'batch_number',
      'feedstock_quantity',
      'avg_feedstock_size_cm',
      'feedstock_id',
      'feedstock_name',
      'source_farm_id',
      'source_farm_name',
      'source_farm_field_id',
      'source_field_code',
      'feedstock_class',
      'location_lat',
      'location_lng',
      'location_address',
      'kiln_photo_url',
      'kiln_photo_metadata',
      'ground_pour_photo_url',
      'ground_pour_photo_metadata',
      'feedstock_photo_url',
      'feedstock_size_photo_url',
      'feedstock_photo_metadata',
      'feedstock_size_photo_metadata',
      'info_completed',
      'moisture_completed',
      'production_completed',
      'yield_completed',
      'sample_completed',
      'info_saved_at',
      'moisture_saved_at',
      'production_saved_at',
      'yield_saved_at',
      'yield_percent',
      'comment',
      'sample_id',
      'sample_photo_url',
      'sample_photo_metadata',
      'sample_saved_at',
      'sample_qr_code',
      'sample_qr_photo_url',
      'sample_qr_photo_metadata',
      'sample_packet_photo_url',
      'sample_packet_photo_metadata',
      'sample_drum_photo_url',
      'sample_drum_photo_metadata',
      'sample_spots',
      'sample_pile_photo_url',
      'sample_pile_photo_metadata',
      'volume_percent',
      'biochar_volume_liters',
      'biochar_mass_kg',
      'last_layer_confirmed',
      'flame_curtain_photo_url',
      'flame_curtain_photo_metadata',
      'volume_level_photo_url',
      'volume_level_photo_metadata',
      'quench_start_photo_url',
      'quench_start_photo_metadata',
      'quench_end_photo_url',
      'quench_end_photo_metadata',
      'quench_photos',
      'quench_video_url',
      'quench_video_metadata',
      'quench_video_duration_seconds',
      'submission_status',
      'sample_bag_code',
      'sample_bag_photo_url',
      'sample_bag_photo_metadata',
      'sample_bag_not_used',
      'sample_collected_at',
    ] as const;

    const existing = (session.rainbow_batches ?? []).find((row) => row.id === batchId);
    if (!existing) throw new NotFoundException('Rainbow batch not found in this session.');
    if (!ALLOW_EDIT_SUBMITTED_KILN_RUNS && existing.submission_status === 'submitted') {
      throw new ConflictException('This kiln run is uploaded and can no longer be changed.');
    }
    const kilnPhoto =
      payload.kiln_photo_url !== undefined
        ? payload.kiln_photo_url
        : existing?.kiln_photo_url;
    if (
      !isIncompleteRescue(payload) &&
      (payload.info_completed || payload.submission_status === 'submitted') &&
      !kilnPhoto
    ) {
      throw new BadRequestException(
        'A Rainbow kiln run needs a photo of the kiln, showing the permanent mark and the cone, before it can be completed.',
      );
    }
    const assignedFeedstock = await this.productionBatches.feedstockForKiln(existing.kontikki_id);
    const batchClass =
      assignedFeedstock?.feedstock_class ??
      (payload.feedstock_class !== undefined ? payload.feedstock_class : existing.feedstock_class);
    if (
      !isIncompleteRescue(payload) &&
      (payload.info_completed || payload.submission_status === 'submitted')
    ) {
      const infoOk = isRainbowInfoComplete({
        batchNumber:
          payload.batch_number !== undefined ? payload.batch_number : existing.batch_number,
        feedstockId:
          payload.feedstock_id !== undefined ? payload.feedstock_id : existing.feedstock_id,
        feedstockName:
          payload.feedstock_name !== undefined
            ? payload.feedstock_name
            : existing.feedstock_name,
        feedstockClass: batchClass,
        feedstockPhoto:
          payload.feedstock_photo_url !== undefined
            ? payload.feedstock_photo_url
            : existing.feedstock_photo_url,
        kilnPhoto,
        requireSourceFarm: Boolean(
          (payload.source_farm_id !== undefined
            ? payload.source_farm_id
            : existing.source_farm_id) ||
            (payload.source_farm_field_id !== undefined
              ? payload.source_farm_field_id
              : existing.source_farm_field_id),
        ),
        sourceFarmId:
          payload.source_farm_id !== undefined
            ? payload.source_farm_id
            : existing.source_farm_id,
        sourceFarmFieldId:
          payload.source_farm_field_id !== undefined
            ? payload.source_farm_field_id
            : existing.source_farm_field_id,
      });
      if (!infoOk) {
        throw new BadRequestException(
          'Record the batch number, feedstock, and feedstock photo before this kiln run can be completed.',
        );
      }
    }
    if (!isIncompleteRescue(payload) && payload.moisture_completed && payload.moisture) {
      const feedstockName =
        payload.feedstock_name !== undefined
          ? payload.feedstock_name
          : existing.feedstock_name;
      const feedstockKg =
        payload.feedstock_quantity !== undefined
          ? payload.feedstock_quantity
          : existing.feedstock_quantity;
      const ok = isRainbowMoistureComplete(
        payload.moisture,
        feedstockName,
        batchClass,
        feedstockKg,
      );
      if (!ok) {
        throw new BadRequestException(
          'Take all moisture photos before loading the kiln. At least 10 readings are required, and 1 per 100 kg. The mean must stay within the feedstock limit, and no reading may be above 25%.',
        );
      }
    }
    if (payload.volume_percent != null) {
      const value = Number(payload.volume_percent);
      if (!Number.isFinite(value) || value <= 0 || value > 100) {
        throw new BadRequestException(
          'Volume percent must be greater than 0 and at most 100.',
        );
      }
      payload.volume_percent = value;
    }
    if (payload.biochar_volume_liters != null) {
      const value = Number(payload.biochar_volume_liters);
      if (!Number.isFinite(value) || value <= 0) {
        throw new BadRequestException('Biochar volume must be greater than 0 liters.');
      }
      payload.biochar_volume_liters = value;
    }
    if (payload.biochar_mass_kg != null) {
      const value = Number(payload.biochar_mass_kg);
      if (!Number.isFinite(value) || value <= 0) {
        throw new BadRequestException('Biochar mass must be greater than 0 kg.');
      }
      payload.biochar_mass_kg = value;
    }
    if (!isIncompleteRescue(payload) && payload.production_completed) {
      const photos = payload.quench_photos ?? [];
      const filled = photos.filter((photo) => photo.photo_url);
      const feedstockName =
        payload.feedstock_name !== undefined
          ? payload.feedstock_name
          : existing.feedstock_name;
      const ok = isRainbowProductionComplete(
        payload.biomass_loads ?? [],
        {
          lastLayerConfirmed: Boolean(payload.last_layer_confirmed),
          flameCurtainPhoto: payload.flame_curtain_photo_url,
          quenchStartPhoto: filled[0]?.photo_url ?? payload.quench_start_photo_url,
          quenchEndPhoto:
            filled.length >= 2
              ? filled[filled.length - 1]?.photo_url
              : payload.quench_end_photo_url,
          quenchVideo: payload.quench_video_url,
          quenchPhotoCount: filled.length,
          volumeLevelPhoto:
            payload.volume_level_photo_url !== undefined
              ? payload.volume_level_photo_url
              : existing.volume_level_photo_url,
          volumePercent:
            payload.volume_percent !== undefined
              ? payload.volume_percent
              : existing.volume_percent,
          biocharVolumeLiters:
            payload.biochar_volume_liters !== undefined
              ? payload.biochar_volume_liters
              : existing.biochar_volume_liters,
          biocharMassKg:
            payload.biochar_mass_kg !== undefined
              ? payload.biochar_mass_kg
              : existing.biochar_mass_kg,
        },
        payload.moisture,
        feedstockName,
        batchClass,
        payload.feedstock_quantity !== undefined
          ? payload.feedstock_quantity
          : existing.feedstock_quantity,
      );
      if (!ok) {
        throw new BadRequestException(
          'Finish the moisture photos first, then photograph at least 5 layers. After the last layer, photograph the flame curtain, then record the biochar level, volume, and kilograms, then record quenching.',
        );
      }
    }

    for (const field of headerFields) {
      if (payload[field] !== undefined) header[field] = payload[field];
    }
    await this.lockBatchFeedstock(existing.kontikki_id, payload, header, isIncompleteRescue(payload));
    this.applyScannedSampleId(header);
    const bagNotUsed =
      payload.sample_bag_not_used !== undefined
        ? Boolean(payload.sample_bag_not_used)
        : Boolean(existing.sample_bag_not_used);
    const bagCode =
      payload.sample_bag_code !== undefined
        ? payload.sample_bag_code
        : existing.sample_bag_code;
    if (payload.sample_bag_code !== undefined || payload.sample_bag_not_used !== undefined) {
      header.sample_bag_code = bagNotUsed ? null : bagCode?.trim() || null;
      header.sample_bag_not_used = bagNotUsed;
    }
    const finishingSample =
      !isIncompleteRescue(payload) &&
      (payload.sample_completed === true || payload.submission_status === 'submitted');
    if (finishingSample) {
      const recorded = isSamplePacketRecorded({
        sample_qr_code:
          (header.sample_qr_code as string | null | undefined) ?? existing.sample_qr_code,
        sample_qr_photo_url:
          (header.sample_qr_photo_url as string | null | undefined) ?? existing.sample_qr_photo_url,
        sample_packet_photo_url:
          (header.sample_packet_photo_url as string | null | undefined) ??
          existing.sample_packet_photo_url,
        sample_drum_photo_url:
          (header.sample_drum_photo_url as string | null | undefined) ??
          existing.sample_drum_photo_url,
      });
      if (!recorded) {
        throw new BadRequestException(
          'Scan the sample QR, store the ID, then photograph the sample with the QR.',
        );
      }
    }
    const scannedCode = normalizeSampleQrCode(
      (header.sample_qr_code as string | null | undefined) ?? existing.sample_qr_code,
    );
    if (scannedCode) await this.assertSampleQrFree(scannedCode, batchId);
    if (!bagNotUsed && bagCode?.trim()) {
      await this.assertSampleBagFree(bagCode.trim(), batchId);
    }
    header.uploaded_at = new Date().toISOString();

    const { error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .update(header)
      .eq('id', batchId)
      .eq('session_id', sessionId);
    if (error) {
      if (error.code === '23505' && error.message.includes('sample_qr')) {
        throw new BadRequestException('This sample QR is already on another kiln run.');
      }
      if (error.code === '23505' && error.message.includes('sample_bag')) {
        throw new BadRequestException(
          'This sample bag code is already on another kiln run.',
        );
      }
      throw new BadRequestException(error.message);
    }

    await this.assignGeneratedBatchCode(
      'rainbow',
      batchId,
      payload.submission_status === 'submitted',
    );

    if (payload.moisture) {
      for (let index = 0; index < payload.moisture.length; index += 1) {
        const reading = payload.moisture[index];
        const { error: moistureError } = await this.db
          .from('rainbow_pyrolysis_moisture')
          .upsert(
            {
              batch_id: batchId,
              slot: index + 1,
              reading: reading.reading ?? null,
              photo_url: reading.photo_url ?? null,
              photo_metadata: reading.photo_metadata ?? null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'batch_id,slot' },
          );
        if (moistureError) throw new BadRequestException(moistureError.message);
      }
    }

    if (payload.biomass_loads) {
      await this.db
        .from('rainbow_pyrolysis_biomass_loads')
        .delete()
        .eq('batch_id', batchId);
      if (payload.biomass_loads.length > 0) {
        const { error: loadsError } = await this.db
          .from('rainbow_pyrolysis_biomass_loads')
          .insert(
            payload.biomass_loads.map((load, index) => ({
              id: load.id || undefined,
              batch_id: batchId,
              sequence: load.sequence || index + 1,
              photo_url: load.photo_url ?? null,
              photo_metadata: load.photo_metadata ?? null,
              captured_at: load.captured_at ?? null,
              note: load.note ?? null,
            })),
          );
        if (loadsError) throw new BadRequestException(loadsError.message);
      }
    }

    await this.rememberFingerprints('rainbow', batchId);
    if (payload.volume_percent !== undefined || payload.submission_status === 'submitted') {
      const { error: refreshError } = await this.db.rpc('refresh_due_rainbow_production_batches');
      if (refreshError) {
        this.logger.warn(`Biochar tonne refresh skipped: ${refreshError.message}`);
      }
    }
    return this.getSession(user, sessionId);
  }

  async deleteRainbowBatch(
    user: AuthenticatedUser,
    sessionId: string,
    batchId: string,
  ): Promise<{ session: PyrolysisSessionRecord | null }> {
    await this.assertCanChangeSession(user, sessionId);
    const session = await this.getSession(user, sessionId);
    const batch = (session.rainbow_batches ?? []).find((row) => row.id === batchId);
    if (!batch) throw new NotFoundException('Rainbow batch not found in this session.');
    if (batch.submission_status === 'submitted') {
      throw new BadRequestException(
        'This kiln run has been submitted. Project records are kept for 10 years after the final monitoring period and cannot be deleted.',
      );
    }

    const { error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .delete()
      .eq('id', batchId)
      .eq('session_id', sessionId);
    if (error) throw new BadRequestException(error.message);
    await this.forgetFingerprints('rainbow', batchId);

    const remainingCsi = session.batches.length;
    const remainingRainbow = (session.rainbow_batches ?? []).filter((row) => row.id !== batchId);
    if (remainingCsi === 0 && remainingRainbow.length === 0) {
      await this.cancelSession(sessionId);
      return { session: null };
    }

    return { session: await this.getSession(user, sessionId) };
  }

  private applyScannedSampleId(updates: Record<string, unknown>) {
    if (updates.sample_qr_code === undefined) return;
    const code = normalizeSampleQrCode(updates.sample_qr_code as string | null);
    updates.sample_qr_code = code;
    if (code) updates.sample_id = code;
  }

  private async assertSampleQrFree(code: string, exceptBatchId: string): Promise<void> {
    const pattern = escapeIlikeExact(code);
    for (const table of ['csi_pyrolysis_batches', 'rainbow_pyrolysis_batches'] as const) {
      const { data, error } = await this.db
        .from(table)
        .select('id')
        .ilike('sample_qr_code', pattern)
        .neq('id', exceptBatchId)
        .limit(1);
      if (error) throw new BadRequestException(error.message);
      if ((data ?? []).length > 0) {
        throw new BadRequestException('This sample QR is already on another kiln run.');
      }
    }
  }

  private async assertSampleBagFree(code: string, exceptBatchId: string): Promise<void> {
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('id')
      .eq('sample_bag_not_used', false)
      .ilike('sample_bag_code', escapeIlikeExact(code))
      .neq('id', exceptBatchId)
      .limit(1);
    if (error) throw new BadRequestException(error.message);
    if ((data ?? []).length > 0) {
      throw new BadRequestException('This sample bag code is already on another kiln run.');
    }
  }

  private async rememberFingerprints(registry: 'csi' | 'rainbow', batchId: string) {
    try {
      await this.fingerprints.recordRun(registry, batchId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Photo duplicate check failed.';
      this.logger.warn(`Photo duplicate check skipped for ${registry} ${batchId}: ${message}`);
    }
  }

  private async forgetFingerprints(registry: 'csi' | 'rainbow', batchId: string) {
    try {
      await this.fingerprints.clearRun(registry, batchId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Photo duplicate check failed.';
      this.logger.warn(`Photo duplicate check could not drop ${registry} ${batchId}: ${message}`);
    }
  }

  private async lockBatchFeedstock(
    kontikkiId: string,
    payload: Partial<RainbowPyrolysisBatchRecord>,
    header: Record<string, unknown>,
    incompleteRescue = false,
  ): Promise<void> {
    const touchesFeedstock =
      payload.feedstock_id !== undefined ||
      payload.feedstock_name !== undefined ||
      payload.info_completed === true ||
      payload.moisture_completed === true ||
      payload.production_completed === true ||
      payload.sample_completed === true ||
      payload.submission_status === 'submitted';
    if (!touchesFeedstock) return;
    const assigned = await this.productionBatches.feedstockForKiln(kontikkiId);
    if (!assigned) {
      if (incompleteRescue || payload.submission_status !== 'submitted') return;
      throw new BadRequestException(
        'Assign this kiln to a production batch before recording its feedstock.',
      );
    }
    header.feedstock_id = assigned.feedstock_id;
    header.feedstock_name = assigned.feedstock_name;
    if (assigned.feedstock_class) header.feedstock_class = assigned.feedstock_class;
  }

  private async assignGeneratedBatchCode(
    registry: 'csi' | 'rainbow',
    batchId: string,
    submitted = false,
  ) {
    const { error } = await this.db.rpc('assign_generated_batch_code_if_missing', {
      p_registry: registry,
      p_batch_id: batchId,
    });
    if (!error) return;

    // The row is already marked submitted in a previous request. If the
    // code cannot be saved, unlock it so the phone can retry the upload.
    if (submitted) {
      const table =
        registry === 'rainbow' ? 'rainbow_pyrolysis_batches' : 'csi_pyrolysis_batches';
      await this.db
        .from(table)
        .update({
          submission_status: 'draft',
          uploaded_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', batchId);
    }
    throw new BadRequestException(error.message);
  }

  private async getAllowedKontikkiIds(user: AuthenticatedUser): Promise<Set<string>> {
    const overview = await this.mobileNetworkService.getOverview(user);
    return new Set(overview.kontikkis.map((row) => row.id));
  }

  private assertMobileAccess(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to access pyrolysis sessions.');
    }
  }

  /** The person who started the run can keep editing until it is submitted. */
  private async assertCanChangeSession(user: AuthenticatedUser, sessionId: string) {
    assertSupervisorCannotEnter(user, 'pyrolysis');
    const data = await this.readSessionRow(sessionId);
    if (!data) throw new NotFoundException('Pyrolysis session not found.');
    if (data.operator_id !== user.id) {
      if (!ALLOW_EDIT_CLUSTER_KILN_RUNS || !ALLOW_EDIT_SUBMITTED_KILN_RUNS) {
        throw new ForbiddenException(
          'Only the person who started this kiln run can change it.',
        );
      }
      const peers = await clusterPeerIds(this.db, user);
      const operatorId = String(data.operator_id ?? '');
      if (peers !== null && !peers.includes(operatorId)) {
        throw new ForbiddenException(
          'Only the person who started this kiln run can change it.',
        );
      }
    }
    if (data.status === 'cancelled') {
      throw new ConflictException(
        'This kiln run is submitted and can no longer be changed.',
      );
    }
    if (!ALLOW_EDIT_SUBMITTED_KILN_RUNS && data.status === 'completed') {
      throw new ConflictException(
        'This kiln run is submitted and can no longer be changed.',
      );
    }
  }
}
