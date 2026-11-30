import { Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  collectEvidenceSlots,
  findPhotoDuplicates,
  type EvidenceFingerprint,
  type EvidencePhotoSlot,
  type EvidenceRegistry,
  type PhotoDuplicateMatch,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';

type RunContext = {
  session_id: string | null;
  kontikki_id: string | null;
  kontikki_code: string | null;
};

@Injectable()
export class EvidenceFingerprintsService {
  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  async matchesFor(
    registry: EvidenceRegistry,
    batchId: string,
  ): Promise<PhotoDuplicateMatch[]> {
    const { data, error } = await this.db
      .from('evidence_photo_matches')
      .select(
        'photo_key, match_kind, distance, other_registry, other_batch_id, other_photo_key, other_kontikki_code, sha256',
      )
      .eq('registry', registry)
      .eq('batch_id', batchId);

    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
      photo_key: String(row.photo_key),
      match_kind: row.match_kind === 'near' ? 'near' : 'exact',
      distance: row.distance == null ? null : Number(row.distance),
      other_registry: row.other_registry === 'rainbow' ? 'rainbow' : 'csi',
      other_batch_id: String(row.other_batch_id),
      other_photo_key: String(row.other_photo_key),
      other_kontikki_code: (row.other_kontikki_code as string | null) ?? null,
      sha256: (row.sha256 as string | null) ?? null,
    }));
  }

  async clearRun(registry: EvidenceRegistry, batchId: string): Promise<void> {
    const { error: fingerprintError } = await this.db
      .from('evidence_fingerprints')
      .delete()
      .eq('registry', registry)
      .eq('batch_id', batchId);
    if (fingerprintError) throw new Error(fingerprintError.message);

    const { error: ownError } = await this.db
      .from('evidence_photo_matches')
      .delete()
      .eq('registry', registry)
      .eq('batch_id', batchId);
    if (ownError) throw new Error(ownError.message);

    const { error: otherError } = await this.db
      .from('evidence_photo_matches')
      .delete()
      .eq('other_registry', registry)
      .eq('other_batch_id', batchId);
    if (otherError) throw new Error(otherError.message);
  }

  /** Replaces this run's fingerprints and records same-file and same-timestamp matches. */
  async recordRun(registry: EvidenceRegistry, batchId: string): Promise<void> {
    const loaded = await this.loadRun(registry, batchId);
    if (!loaded) return;

    const { error: deleteError } = await this.db
      .from('evidence_fingerprints')
      .delete()
      .eq('registry', registry)
      .eq('batch_id', batchId);
    if (deleteError) throw new Error(deleteError.message);

    if (loaded.slots.length > 0) {
      const rows = loaded.slots.map((slot) => ({
        registry,
        batch_id: batchId,
        session_id: loaded.context.session_id,
        kontikki_id: loaded.context.kontikki_id,
        kontikki_code: loaded.context.kontikki_code,
        photo_key: slot.photo_key,
        sha256: slot.sha256,
        dhash: slot.dhash,
        captured_at: timestampOrNull(slot.captured_at),
        latitude: slot.latitude,
        longitude: slot.longitude,
      }));
      const { error: insertError } = await this.db.from('evidence_fingerprints').insert(rows);
      if (insertError) throw new Error(insertError.message);
    }

    await this.replaceMatches(registry, batchId, loaded.context, loaded.slots);
  }

  private async replaceMatches(
    registry: EvidenceRegistry,
    batchId: string,
    context: RunContext,
    slots: EvidencePhotoSlot[],
  ): Promise<void> {
    const { error: ownError } = await this.db
      .from('evidence_photo_matches')
      .delete()
      .eq('registry', registry)
      .eq('batch_id', batchId);
    if (ownError) throw new Error(ownError.message);

    const { error: otherError } = await this.db
      .from('evidence_photo_matches')
      .delete()
      .eq('other_registry', registry)
      .eq('other_batch_id', batchId);
    if (otherError) throw new Error(otherError.message);

    const others = await this.loadOtherFingerprints(registry, batchId);
    const found = findPhotoDuplicates({
      registry,
      batchId,
      kontikkiCode: context.kontikki_code,
      slots,
      others,
    });
    const rows = new Map<string, Record<string, unknown>>();
    for (const match of found) {
      putMatch(rows, {
        registry,
        batch_id: batchId,
        photo_key: match.photo_key,
        match_kind: match.match_kind,
        distance: match.distance,
        other_registry: match.other_registry,
        other_batch_id: match.other_batch_id,
        other_photo_key: match.other_photo_key,
        other_kontikki_id: kontikkiIdFor(others, match),
        other_kontikki_code: match.other_kontikki_code,
        sha256: match.sha256,
      });
      if (match.other_registry === registry && match.other_batch_id === batchId) continue;
      putMatch(rows, {
        registry: match.other_registry,
        batch_id: match.other_batch_id,
        photo_key: match.other_photo_key,
        match_kind: match.match_kind,
        distance: match.distance,
        other_registry: registry,
        other_batch_id: batchId,
        other_photo_key: match.photo_key,
        other_kontikki_id: context.kontikki_id,
        other_kontikki_code: context.kontikki_code,
        sha256: match.sha256,
      });
    }

    const payload = [...rows.values()];
    if (payload.length === 0) return;
    const { error } = await this.db.from('evidence_photo_matches').insert(payload);
    if (error) throw new Error(error.message);
  }

  private async loadOtherFingerprints(
    registry: EvidenceRegistry,
    batchId: string,
  ): Promise<EvidenceFingerprint[]> {
    const pageSize = 1000;
    const rows: EvidenceFingerprint[] = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await this.db
        .from('evidence_fingerprints')
        .select(
          'registry, batch_id, photo_key, kontikki_id, kontikki_code, sha256, dhash, captured_at, latitude, longitude',
        )
        .or(`registry.neq.${registry},batch_id.neq.${batchId}`)
        .range(from, from + pageSize - 1);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        rows.push({
          registry: row.registry === 'rainbow' ? 'rainbow' : 'csi',
          batch_id: String(row.batch_id),
          photo_key: String(row.photo_key),
          kontikki_id: (row.kontikki_id as string | null) ?? null,
          kontikki_code: (row.kontikki_code as string | null) ?? null,
          sha256: (row.sha256 as string | null) ?? null,
          dhash: (row.dhash as string | null) ?? null,
          captured_at: (row.captured_at as string | null) ?? null,
          latitude: dbCoordinate(row.latitude),
          longitude: dbCoordinate(row.longitude),
        });
      }
      if ((data ?? []).length < pageSize) break;
    }
    return rows;
  }

  private async loadRun(
    registry: EvidenceRegistry,
    batchId: string,
  ): Promise<{ context: RunContext; slots: EvidencePhotoSlot[] } | null> {
    if (registry === 'csi') {
      const { data, error } = await this.db
        .from('csi_pyrolysis_batches')
        .select(CSI_PHOTO_COLUMNS)
        .eq('id', batchId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const row = data as unknown as Record<string, unknown>;
      return {
        context: contextOf(row),
        slots: collectEvidenceSlots(row),
      };
    }

    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('*')
      .eq('id', batchId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;

    const { data: moisture, error: moistureError } = await this.db
      .from('rainbow_pyrolysis_moisture')
      .select('slot, photo_metadata')
      .eq('batch_id', batchId);
    if (moistureError) throw new Error(moistureError.message);

    const { data: loads, error: loadsError } = await this.db
      .from('rainbow_pyrolysis_biomass_loads')
      .select('sequence, photo_metadata')
      .eq('batch_id', batchId);
    if (loadsError) throw new Error(loadsError.message);

    return {
      context: contextOf(data),
      slots: collectEvidenceSlots({
        ...(data as Record<string, unknown>),
        moisture: moisture ?? [],
        biomass_loads: loads ?? [],
      }),
    };
  }
}

const CSI_PHOTO_COLUMNS = [
  'session_id',
  'kontikki_id',
  'kontikki_code',
  'kiln_photo_metadata',
  'feedstock_photo_metadata',
  'feedstock_size_photo_metadata',
  'moisture_photo_metadata_1',
  'moisture_photo_metadata_2',
  'moisture_photo_metadata_3',
  'moisture_photo_metadata_4',
  'moisture_photo_metadata_5',
  'stage_initial_photo_metadata',
  'stage_middle_photo_metadata',
  'stage_final_photo_metadata',
  'stage_quenching_photo_metadata',
  'sample_photo_metadata',
  'sample_qr_photo_metadata',
  'sample_packet_photo_metadata',
  'sample_drum_photo_metadata',
].join(', ');

function contextOf(row: Record<string, unknown>): RunContext {
  return {
    session_id: (row.session_id as string | null) ?? null,
    kontikki_id: (row.kontikki_id as string | null) ?? null,
    kontikki_code: (row.kontikki_code as string | null) ?? null,
  };
}

function dbCoordinate(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function timestampOrNull(value: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function kontikkiIdFor(
  others: EvidenceFingerprint[],
  match: PhotoDuplicateMatch,
): string | null {
  return (
    others.find(
      (row) =>
        row.registry === match.other_registry &&
        row.batch_id === match.other_batch_id &&
        row.photo_key === match.other_photo_key,
    )?.kontikki_id ?? null
  );
}

function putMatch(rows: Map<string, Record<string, unknown>>, row: Record<string, unknown>) {
  const key = [
    row.registry,
    row.batch_id,
    row.photo_key,
    row.match_kind,
    row.other_registry,
    row.other_batch_id,
    row.other_photo_key,
  ].join('|');
  if (!rows.has(key)) rows.set(key, row);
}
