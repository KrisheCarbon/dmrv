import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canAccessMobileApp,
  entryPersonName,
  canAccessNetwork,
  isDmrvViewer,
  canReviewMixingEntries,
  isMixingEntryPhotoKey,
  canonicalCode,
  escapeIlikeExact,
  isRainbowMixVolumeAllowed,
  normalizeBagQrCode,
  qrLookupValues,
  MIXING_MATERIAL_TYPES,
  rainbowDeliveryProblems,
  type AvailableMixingPyrolysisBatch,
  type CreateMixingEntryPayload,
  type MixingEntryPhotoFlag,
  type MixingEntryRecord,
  type MixingEntryReviewStatus,
  type MixingEntryStatusRecord,
  type MixingMaterialType,
  type MixingPyrolysisLinkRecord,
  type SubmitMixingEntryStatusPayload,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import { selectOmittingMissing } from '../database/missing-column';
import type { AuthenticatedUser } from '../auth/auth.types';
import { MobileNetworkService } from '../mobile-network/mobile-network.service';
import {
  assertSupervisorCannotEnter,
  clusterPeerIds,
} from '../farms/farm-visibility';

type MixRegistry = 'csi' | 'rainbow';

interface RainbowDeliveryBag {
  packed_bag_id: string;
  qr_code: string;
  weight_kg: number;
  production_batch_id: string | null;
  production_batch_label: string | null;
  pyrolysis_batch_id: string | null;
  kontikki_code: string | null;
  batch_number: string | null;
}

interface MixTables {
  registry: MixRegistry;
  entries: string;
  links: string;
  status: string;
  flags: string;
  sessions: string;
  batches: string;
}

const CSI_MIX: MixTables = {
  registry: 'csi',
  entries: 'csi_mixing_entries',
  links: 'csi_mixing_pyrolysis_links',
  status: 'csi_mixing_entry_status',
  flags: 'csi_mixing_entry_photo_flags',
  sessions: 'csi_pyrolysis_sessions',
  batches: 'csi_pyrolysis_batches',
};

const RAINBOW_MIX: MixTables = {
  registry: 'rainbow',
  entries: 'rainbow_mixing_entries',
  links: 'rainbow_mixing_pyrolysis_links',
  status: 'rainbow_mixing_entry_status',
  flags: 'rainbow_mixing_entry_photo_flags',
  sessions: 'rainbow_pyrolysis_sessions',
  batches: 'rainbow_pyrolysis_batches',
};

const MIX_TABLES = [CSI_MIX, RAINBOW_MIX];

function entrySelect(tables: MixTables, portal: boolean): string {
  const operator = portal
    ? `users:operator_id (id, full_name, first_name, last_name),`
    : '';
  return `
    id,
    operator_id,
    started_at,
    farm_id,
    farm_name,
    location_lat,
    location_lng,
    location_address,
    material_type,
    material_to_biochar_ratio,
    comment,
    biochar_photo_url,
    biochar_photo_metadata,
    substrate_photo_url,
    substrate_photo_metadata,
    mixing_photo_url,
    mixing_photo_metadata,
    biochar_kg,
    ${tables.registry === 'rainbow' ? `bag_code, buyer_name, buyer_contact, production_batch_id, production_batch_code,` : ''}
    status,
    created_at,
    updated_at,
    uploaded_at,
    ${operator}
    ${tables.links} (
      pyrolysis_batch_id,
      kontikki_code,
      batch_number,
      cluster_name
    ),
    ${tables.status} (
      id,
      entry_id,
      status,
      reviewer_notes,
      reviewed_by,
      reviewed_at,
      created_at,
      updated_at,
      reviewer:reviewed_by (
        id,
        full_name
      ),
      ${tables.flags} (
        photo_key,
        flagged
      )
    )
  `;
}

function availableBatchSelect(sessions: string): string {
  return `
    id,
    batch_number,
    generated_batch_code,
    sample_qr_code,
    kontikki_id,
    kontikki_code,
    yield_percent,
    ${sessions}!inner (
      status,
      completed_at
    ),
    kontikkis (
      id,
      cluster_id,
      cluster:clusters (
        id,
        name
      )
    )
  `;
}

export interface MixingEntryPortalRecord extends MixingEntryRecord {
  operator_name: string;
  review_status: MixingEntryReviewStatus;
  reviewed_at?: string | null;
}

@Injectable()
export class MixingEntriesService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly mobileNetworkService: MobileNetworkService,
  ) {}

  async listEntries(
    user: AuthenticatedUser,
  ): Promise<MixingEntryRecord[] | MixingEntryPortalRecord[]> {
    if (canAccessNetwork(user.role) || isDmrvViewer(user.role)) {
      return this.loadEntries(true, {});
    }

    this.assertMobileAccess(user);
    const peers = await clusterPeerIds(this.db, user);
    return this.loadEntries(true, { operatorIds: peers ?? undefined });
  }

  async getEntry(
    user: AuthenticatedUser,
    id: string,
  ): Promise<MixingEntryRecord | MixingEntryPortalRecord> {
    if (canAccessNetwork(user.role) || isDmrvViewer(user.role)) {
      const entry = await this.findEntry(id, true);
      if (!entry) throw new NotFoundException('Mixing entry not found.');
      return entry;
    }

    this.assertMobileAccess(user);
    const peers = await clusterPeerIds(this.db, user);
    const entry = await this.findEntry(id, true, peers ?? undefined);
    if (!entry) throw new NotFoundException('Mixing entry not found.');
    return entry;
  }

  async listAvailablePyrolysisBatches(
    user: AuthenticatedUser,
  ): Promise<AvailableMixingPyrolysisBatch[]> {
    this.assertMobileAccess(user);

    const allowedKontikkiIds = await this.getAllowedKontikkiIds(user);
    if (allowedKontikkiIds.size === 0) {
      return [];
    }

    const alreadyMixedBatchIds = await this.getAlreadyMixedBatchIds();

    let query = this.db
      .from(CSI_MIX.batches)
      .select(availableBatchSelect(CSI_MIX.sessions))
      .eq('pyrolysis_completed', true)
      .in('kontikki_id', Array.from(allowedKontikkiIds));

    if (alreadyMixedBatchIds.length > 0) {
      query = query.not('id', 'in', `(${alreadyMixedBatchIds.join(',')})`);
    }

    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw new BadRequestException(error.message);

    const csiRows = (data ?? []) as unknown as Record<string, unknown>[];
    const csiBatches = csiRows
      .filter((row) => this.sessionStatus(row, CSI_MIX.sessions) === 'completed')
      .map((row) => this.mapAvailableBatchRow(row, 'csi'));

    const rainbowBatches = await this.listAvailableRainbowBatches(allowedKontikkiIds);

    return [...csiBatches, ...rainbowBatches];
  }

  private async listAvailableRainbowBatches(
    allowedKontikkiIds: Set<string>,
  ): Promise<AvailableMixingPyrolysisBatch[]> {
    const { data, error } = await this.db
      .from(RAINBOW_MIX.batches)
      .select(
        `${availableBatchSelect(RAINBOW_MIX.sessions)}, production_batch_id`,
      )
      .eq('submission_status', 'submitted')
      .in('kontikki_id', Array.from(allowedKontikkiIds))
      .order('created_at', { ascending: false });
    if (error) throw new BadRequestException(error.message);

    const rainbowRows = (data ?? []) as unknown as Record<string, unknown>[];
    return rainbowRows
      .filter((row) => this.sessionStatus(row, RAINBOW_MIX.sessions) === 'completed')
      .map((row) => this.mapAvailableBatchRow(row, 'rainbow'));
  }

  private async getAlreadyMixedBatchIds(): Promise<string[]> {
    const { data, error } = await this.db
      .from(CSI_MIX.links)
      .select('pyrolysis_batch_id');
    if (error) throw new BadRequestException(error.message);
    return [...new Set((data ?? []).map((row) => String(row.pyrolysis_batch_id)))];
  }

  async createEntry(
    user: AuthenticatedUser,
    payload: CreateMixingEntryPayload,
  ): Promise<MixingEntryRecord> {
    this.assertMobileAccess(user);
    assertSupervisorCannotEnter(user, 'mixing');
    this.validateCreatePayload(payload);

    const batchIdsIn = payload.pyrolysis_batch_ids ?? [];
    const mobileMix = payload.kiln_use === 'mobile' && batchIdsIn.length > 0;

    const allowedKontikkiIds = await this.getAllowedKontikkiIds(user);
    const split = batchIdsIn.length
      ? await this.assertPyrolysisBatchesAllowed(batchIdsIn, allowedKontikkiIds)
      : { csiIds: [] as string[], rainbowIds: [] as string[] };
    if (split.csiIds.length > 0 && split.rainbowIds.length > 0) {
      throw new BadRequestException(
        'CSI and Rainbow batches are stored separately. Mix them in two entries.',
      );
    }

    const tables = split.rainbowIds.length > 0 ? RAINBOW_MIX : CSI_MIX;
    const batchIds = tables.registry === 'rainbow' ? split.rainbowIds : split.csiIds;
    if (mobileMix) {
      await this.assertMobileKilnRuns(tables, payload.farm_id, batchIds);
    }
    if (tables.registry === 'rainbow') {
      if (!isRainbowMixVolumeAllowed(payload.material_to_biochar_ratio)) {
        throw new BadRequestException(
          'Rainbow soil mixes must be under half biochar by volume. Use 2:1 or 3:1 material to biochar.',
        );
      }
      if (payload.location_lat == null || payload.location_lng == null) {
        throw new BadRequestException(
          'Rainbow mixing needs a GPS location for the mix.',
        );
      }
      if (!payload.mixing_photo_url) {
        throw new BadRequestException(
          'Rainbow mixing needs a time-stamped photo of the mix.',
        );
      }
    }

    const linkMeta =
      tables.registry === 'rainbow'
        ? await this.fetchRainbowLinkMeta(batchIds)
        : await this.fetchLinkMeta(batchIds);
    const mobileMassKg =
      mobileMix && tables.registry === 'rainbow' ? await this.rainbowVolumeMassKg(batchIds) : null;
    const delivery = mobileMix
      ? {
          columns: { biochar_kg: mobileMassKg } as Record<string, unknown>,
          bags: [] as RainbowDeliveryBag[],
          bagTable: null as string | null,
        }
      : tables.registry === 'rainbow'
        ? {
            ...(await this.rainbowDeliveryColumns(payload, batchIds)),
            bagTable: 'rainbow_mixing_bag_links',
          }
        : {
            ...(await this.csiBagColumns(payload)),
            bagTable: (payload.bag_qr_codes ?? []).some((code) => canonicalCode(code))
              ? 'csi_mixing_bag_links'
              : null,
          };

    const { data: entry, error: entryError } = await this.db
      .from(tables.entries)
      .insert({
        operator_id: user.id,
        started_at: payload.started_at,
        farm_id: payload.farm_id ?? null,
        farm_name: payload.farm_name ?? null,
        location_lat: payload.location_lat ?? null,
        location_lng: payload.location_lng ?? null,
        location_address: payload.location_address ?? null,
        material_type: payload.material_type,
        material_to_biochar_ratio: payload.material_to_biochar_ratio ?? null,
        comment: payload.comment ?? null,
        biochar_photo_url: payload.biochar_photo_url ?? null,
        biochar_photo_metadata: payload.biochar_photo_metadata ?? null,
        substrate_photo_url: payload.substrate_photo_url ?? null,
        substrate_photo_metadata: payload.substrate_photo_metadata ?? null,
        mixing_photo_url: payload.mixing_photo_url ?? null,
        mixing_photo_metadata: payload.mixing_photo_metadata ?? null,
        status: 'submitted',
        ...delivery.columns,
      })
      .select('id')
      .single();

    if (entryError || !entry) {
      if (entryError?.code === '23505' && entryError.message.includes('bag_code')) {
        throw new BadRequestException(
          'This bag code has already been delivered and cannot be used again.',
        );
      }
      throw new BadRequestException(entryError?.message ?? 'Could not create mixing entry.');
    }

    const linkedBatchIds = delivery.bags.length
      ? [
          ...new Set(
            delivery.bags
              .map((bag) => bag.pyrolysis_batch_id)
              .filter((id): id is string => Boolean(id)),
          ),
        ]
      : batchIds;
    if (!mobileMix && linkedBatchIds.length > 0) {
      const { data: claimed, error: claimedError } = await this.db
        .from(tables.links)
        .select('pyrolysis_batch_id')
        .in('pyrolysis_batch_id', linkedBatchIds)
        .eq('mobile_claim', true);
      if (claimedError || (claimed ?? []).length > 0) {
        await this.db.from(tables.entries).delete().eq('id', entry.id);
        throw new BadRequestException(
          claimedError?.message ?? 'One or more of these kiln runs were already mixed on the farm.',
        );
      }
    }
    const linkRows = linkedBatchIds.map((batchId) => {
      const meta = linkMeta.get(batchId);
      return {
        mixing_entry_id: entry.id,
        pyrolysis_batch_id: batchId,
        kontikki_code: meta?.kontikki_code ?? null,
        batch_number: meta?.batch_number ?? null,
        cluster_name: meta?.cluster_name ?? null,
        mobile_claim: mobileMix,
      };
    });
    if (linkRows.length > 0) {
      const { error: linkError } = await this.db.from(tables.links).insert(linkRows);
      if (linkError) {
        await this.db.from(tables.entries).delete().eq('id', entry.id);
        if (linkError.code === '23505') {
          throw new BadRequestException('One or more of these kiln runs have already been mixed.');
        }
        throw new BadRequestException(linkError.message);
      }
    }

    if (delivery.bags.length > 0 && delivery.bagTable) {
      const { error: bagError } = await this.db.from(delivery.bagTable).insert(
        delivery.bags.map((bag) => ({
          mixing_entry_id: entry.id,
          ...bag,
        })),
      );
      if (bagError) {
        await this.db.from(tables.entries).delete().eq('id', entry.id);
        if (bagError.code === '23505') {
          throw new BadRequestException('One of these bags has already been delivered.');
        }
        throw new BadRequestException(bagError.message);
      }
    }

    const { error: statusError } = await this.db.from(tables.status).insert({
      entry_id: entry.id,
      status: 'pending_review',
    });
    if (statusError) {
      await this.db.from(tables.entries).delete().eq('id', entry.id);
      throw new BadRequestException(statusError.message);
    }

    return this.getEntry(user, entry.id as string);
  }

  async submitEntryStatus(
    user: AuthenticatedUser,
    entryId: string,
    payload: SubmitMixingEntryStatusPayload,
  ): Promise<MixingEntryPortalRecord> {
    this.assertCanReview(user);
    const tables = await this.registryForEntry(entryId);
    await this.getEntry(user, entryId);
    this.validateEntryStatusPayload(payload);

    const now = new Date().toISOString();

    const { data: entryStatus, error: statusError } = await this.db
      .from(tables.status)
      .upsert(
        {
          entry_id: entryId,
          status: payload.status,
          reviewer_notes: payload.reviewer_notes ?? null,
          reviewed_by: user.id,
          reviewed_at: now,
          updated_at: now,
        },
        { onConflict: 'entry_id' },
      )
      .select('id')
      .single();

    if (statusError) {
      throw new BadRequestException(statusError.message);
    }

    const entryStatusId = entryStatus.id as string;

    const { error: deleteError } = await this.db
      .from(tables.flags)
      .delete()
      .eq('entry_status_id', entryStatusId);

    if (deleteError) {
      throw new BadRequestException(deleteError.message);
    }

    const flaggedPhotos = (payload.photo_flags ?? []).filter((flag) => flag.flagged);

    if (flaggedPhotos.length > 0) {
      const flagRows = flaggedPhotos.map((flag) => ({
        entry_status_id: entryStatusId,
        photo_key: flag.photo_key,
        flagged: true,
      }));

      const { error: insertError } = await this.db
        .from(tables.flags)
        .insert(flagRows);

      if (insertError) {
        throw new BadRequestException(insertError.message);
      }
    }

    const updated = await this.getEntry(user, entryId);
    return updated as MixingEntryPortalRecord;
  }

  private validateEntryStatusPayload(payload: SubmitMixingEntryStatusPayload) {
    if (!payload.status) {
      throw new BadRequestException('Review status is required.');
    }

    for (const flag of payload.photo_flags ?? []) {
      if (!isMixingEntryPhotoKey(flag.photo_key)) {
        throw new BadRequestException(`Invalid photo key: ${flag.photo_key}`);
      }
    }
  }

  private assertCanReview(user: AuthenticatedUser) {
    if (!canReviewMixingEntries(user.role)) {
      throw new ForbiddenException('Not allowed to review mixing entries.');
    }
  }

  private validateCreatePayload(payload: CreateMixingEntryPayload) {
    if (!payload.started_at) {
      throw new BadRequestException('started_at is required.');
    }

    if (!payload.material_type || !MIXING_MATERIAL_TYPES.includes(payload.material_type)) {
      throw new BadRequestException('Valid material_type is required.');
    }

    if (!payload.biochar_photo_url || !payload.substrate_photo_url || !payload.mixing_photo_url) {
      throw new BadRequestException('Photograph the biochar, the material, and the mix.');
    }
  }

  /** Mobile mixes take the whole kiln run, and only runs for the chosen farmer. */
  private async assertMobileKilnRuns(
    tables: MixTables,
    farmId: string | null | undefined,
    batchIds: string[],
  ) {
    if (!farmId) {
      throw new BadRequestException('Choose the farmer these kiln runs belong to.');
    }
    const session =
      tables.registry === 'rainbow'
        ? 'rainbow_pyrolysis_sessions!inner (status)'
        : 'csi_pyrolysis_sessions!inner (status)';
    const { data, error } = await this.db
      .from(tables.batches)
      .select(`id, source_farm_id, kontikki_id, ${session}`)
      .in('id', batchIds);
    if (error) throw new BadRequestException(error.message);
    if ((data ?? []).length !== batchIds.length) {
      throw new BadRequestException('One or more kiln runs were not found.');
    }

    const kilnIds = [...new Set((data ?? []).map((row) => String(row.kontikki_id)))];
    const { data: kilns, error: kilnError } = await this.db
      .from('kontikkis')
      .select('id, use_model')
      .in('id', kilnIds);
    if (kilnError) throw new BadRequestException(kilnError.message);
    const useById = new Map((kilns ?? []).map((kiln) => [String(kiln.id), kiln.use_model]));

    for (const row of data ?? []) {
      if (String(row.source_farm_id ?? '') !== farmId) {
        throw new BadRequestException('Every kiln run in this mix must be for the selected farmer.');
      }
      if (useById.get(String(row.kontikki_id)) !== 'mobile') {
        throw new BadRequestException('This mix can only include mobile kiln runs.');
      }
    }

    const { data: used, error: usedError } = await this.db
      .from(tables.links)
      .select('pyrolysis_batch_id')
      .in('pyrolysis_batch_id', batchIds);
    if (usedError) throw new BadRequestException(usedError.message);
    if ((used ?? []).length > 0) {
      throw new BadRequestException('One or more of these kiln runs have already been mixed.');
    }
  }

  /**
   * Volume method: kiln capacity × volume % × that kiln's dry bulk density.
   * Null when any claimed run is missing one of those, so a partial sum
   * is not stored as the amount applied.
   */
  private async rainbowVolumeMassKg(batchIds: string[]): Promise<number | null> {
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('id, volume_percent, kontikki_id')
      .in('id', batchIds);
    if (error) throw new BadRequestException(error.message);
    const runs = data ?? [];
    if (runs.length !== batchIds.length) return null;

    const kilnIds = [...new Set(runs.map((run) => String(run.kontikki_id)))];
    const { data: kilns, error: kilnError } = await this.db
      .from('kontikkis')
      .select('id, capacity, biochar_bulk_density_kg_m3')
      .in('id', kilnIds);
    if (kilnError) throw new BadRequestException(kilnError.message);
    const kilnById = new Map(
      (kilns ?? []).map((kiln) => [
        String(kiln.id),
        {
          capacity: kiln.capacity as number | null,
          density: kiln.biochar_bulk_density_kg_m3 as number | null,
        },
      ]),
    );

    let sum = 0;
    for (const run of runs) {
      const volumePercent = run.volume_percent != null ? Number(run.volume_percent) : null;
      const kiln = kilnById.get(String(run.kontikki_id));
      const capacityLiters =
        kiln?.capacity != null && Number.isFinite(Number(kiln.capacity)) ? Number(kiln.capacity) : null;
      const density =
        kiln?.density != null && Number.isFinite(Number(kiln.density)) ? Number(kiln.density) : null;
      if (
        volumePercent == null ||
        !Number.isFinite(volumePercent) ||
        capacityLiters == null ||
        density == null ||
        !Number.isFinite(density)
      ) {
        return null;
      }
      const volumeLiters = (capacityLiters * volumePercent) / 100;
      sum += volumeLiters * (density / 1000);
    }
    return Math.round(sum * 1000) / 1000;
  }

  private async getAllowedKontikkiIds(user: AuthenticatedUser): Promise<Set<string>> {
    const overview = await this.mobileNetworkService.getOverview(user);
    return new Set(overview.kontikkis.map((row) => row.id));
  }

  private async assertPyrolysisBatchesAllowed(
    batchIds: string[],
    allowedKontikkiIds: Set<string>,
  ): Promise<{ csiIds: string[]; rainbowIds: string[] }> {
    const uniqueIds = [...new Set(batchIds)];

    const alreadyMixedBatchIds = await this.getAlreadyMixedBatchIds();
    const conflicting = uniqueIds.filter((id) => alreadyMixedBatchIds.includes(id));
    if (conflicting.length > 0) {
      throw new BadRequestException(
        'One or more pyrolysis batches have already been mixed and cannot be reused.',
      );
    }

    const { data: rainbowRows, error: rainbowError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select(
        `
        id,
        kontikki_id,
        submission_status,
        rainbow_pyrolysis_sessions!inner (status)
      `,
      )
      .in('id', uniqueIds);

    if (rainbowError) throw new BadRequestException(rainbowError.message);

    const rainbowIds = (rainbowRows ?? []).map((row) => String(row.id));
    const csiIds = uniqueIds.filter((id) => !rainbowIds.includes(id));

    for (const row of rainbowRows ?? []) {
      const session = row.rainbow_pyrolysis_sessions as { status?: string } | null;
      if (row.submission_status !== 'submitted' || session?.status !== 'completed') {
        throw new BadRequestException(
          'Only completed Rainbow kiln runs can be linked to mixing.',
        );
      }
      if (!allowedKontikkiIds.has(String(row.kontikki_id))) {
        throw new ForbiddenException(
          'One or more pyrolysis batches are outside your assigned network.',
        );
      }
    }

    if (csiIds.length > 0) {
      const { data, error } = await this.db
        .from('csi_pyrolysis_batches')
        .select(
          `
          id,
          kontikki_id,
          pyrolysis_completed,
          csi_pyrolysis_sessions!inner (status)
        `,
        )
        .in('id', csiIds);

      if (error) throw new BadRequestException(error.message);
      if ((data ?? []).length !== csiIds.length) {
        throw new BadRequestException('One or more pyrolysis batches were not found.');
      }

      for (const row of data ?? []) {
        const session = row.csi_pyrolysis_sessions as { status?: string } | null;
        if (!row.pyrolysis_completed || session?.status !== 'completed') {
          throw new BadRequestException(
            'Only completed pyrolysis batches can be linked to mixing.',
          );
        }
        if (!allowedKontikkiIds.has(String(row.kontikki_id))) {
          throw new ForbiddenException(
            'One or more pyrolysis batches are outside your assigned network.',
          );
        }
      }
    }

    return { csiIds, rainbowIds };
  }

  private async csiBagColumns(payload: CreateMixingEntryPayload): Promise<{
    columns: Record<string, unknown>;
    bags: RainbowDeliveryBag[];
  }> {
    const codes = (payload.bag_qr_codes ?? []).map((code) => canonicalCode(code)).filter(Boolean);
    if (codes.length === 0) return { columns: {}, bags: [] };
    const scanned = await this.loadDeliveryBags(payload.bag_qr_codes ?? []);
    const runIds = [
      ...new Set(
        scanned.map((bag) => bag.pyrolysis_batch_id).filter((id): id is string => Boolean(id)),
      ),
    ];
    if (runIds.length === 0) {
      throw new BadRequestException('These bags are not tied to a kiln run.');
    }
    const { data, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select('id, feedstock_quantity, yield_percent, batch_number')
      .in('id', runIds);
    if (error) throw new BadRequestException(error.message);
    const runs = (data ?? []).map((row) => ({
      ...row,
      generated_batch_code: row.batch_number,
    }));
    await this.assertBagsWithinProduced(scanned, runs);
    const labels = new Set(
      scanned.map((bag) => bag.production_batch_label).filter((label): label is string => Boolean(label)),
    );
    if (labels.size > 1) {
      throw new BadRequestException('A delivery can include kiln runs from only one production batch.');
    }
    const deliveredKg = scanned.reduce((sum, bag) => sum + bag.weight_kg, 0);
    const productionBatchId = scanned.find((bag) => bag.production_batch_id)?.production_batch_id ?? null;
    return {
      columns: {
        biochar_kg: deliveredKg,
        buyer_name: payload.buyer_name?.trim() || null,
        buyer_contact: payload.buyer_contact?.trim() || null,
        production_batch_id: productionBatchId,
        production_batch_code: [...labels][0] ?? null,
      },
      bags: scanned,
    };
  }

  private async rainbowDeliveryColumns(
    payload: CreateMixingEntryPayload,
    batchIds: string[],
  ): Promise<{
    columns: {
      bag_code: string | null;
      biochar_kg: number;
      buyer_name: string | null;
      buyer_contact: string | null;
      production_batch_id: string;
      production_batch_code: string | null;
    };
    bags: RainbowDeliveryBag[];
  }> {
    const scanned = await this.loadDeliveryBags(payload.bag_qr_codes ?? []);
    const runIds = scanned.length
      ? [...new Set(scanned.map((bag) => bag.pyrolysis_batch_id).filter((id): id is string => Boolean(id)))]
      : batchIds;
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('id, production_batch_id, generated_batch_code, feedstock_quantity, yield_percent')
      .in('id', runIds);
    if (error) throw new BadRequestException(error.message);

    const runs = data ?? [];
    const productionBatchIds = (scanned.length ? runIds : batchIds).map((id) => {
      const run = runs.find((row) => String(row.id) === id);
      return (run?.production_batch_id as string | null) ?? null;
    });
    const deliveredKg = scanned.length
      ? scanned.reduce((sum, bag) => sum + bag.weight_kg, 0)
      : payload.biochar_kg;
    const problems = rainbowDeliveryProblems({
      bagCode: payload.bag_code,
      bagQrCodes: payload.bag_qr_codes,
      biocharKg: deliveredKg,
      buyerName: payload.buyer_name,
      buyerContact: payload.buyer_contact,
      address: payload.location_address,
      productionBatchIds,
    });
    if (problems.length > 0) {
      throw new BadRequestException(problems[0]);
    }

    if (scanned.length) {
      await this.assertBagsWithinProduced(scanned, runs, "volume");
    }

    const bagCode = normalizeBagQrCode(payload.bag_code) ?? canonicalCode(payload.bag_code);
    if (bagCode && !scanned.length) {
      const { data: used, error: usedError } = await this.db
        .from('rainbow_mixing_entries')
        .select('id')
        .ilike('bag_code', escapeIlikeExact(bagCode))
        .limit(1);
      if (usedError) throw new BadRequestException(usedError.message);
      if ((used ?? []).length > 0) {
        throw new BadRequestException(
          'This bag code has already been delivered and cannot be used again.',
        );
      }
    }

    const productionBatchId = String(productionBatchIds[0]);
    const production = await this.db
      .from('rainbow_production_batches')
      .select('batch_code')
      .eq('id', productionBatchId)
      .maybeSingle();
    return {
      columns: {
        bag_code: scanned.length ? null : bagCode,
        biochar_kg: Number(deliveredKg),
        buyer_name: payload.buyer_name?.trim() || null,
        buyer_contact: payload.buyer_contact?.trim() || null,
        production_batch_id: productionBatchId,
        production_batch_code:
          (production.data as { batch_code?: string } | null)?.batch_code ??
          (runs[0]?.generated_batch_code as string | null) ??
          null,
      },
      bags: scanned,
    };
  }

  private async loadDeliveryBags(codes: string[]): Promise<RainbowDeliveryBag[]> {
    const bags: RainbowDeliveryBag[] = [];
    for (const raw of codes) {
      const code = normalizeBagQrCode(raw);
      if (!code) {
        throw new BadRequestException('This bag QR cannot be looked up.');
      }
      let row: Record<string, unknown> | undefined;
      for (const candidate of qrLookupValues(raw)) {
        const { data, error } = await this.db
          .from('packed_biochar_bags')
          .select('*')
          .ilike('qr_code', escapeIlikeExact(candidate))
          .limit(1);
        if (error) throw new BadRequestException(error.message);
        row = data?.[0] as Record<string, unknown> | undefined;
        if (row) break;
      }
      if (!row) throw new BadRequestException(`Pack and sync bag ${code} before this delivery.`);
      const pattern = escapeIlikeExact(String(row.qr_code ?? code));
      const { data: usedOnRainbow, error: usedError } = await this.db
        .from('rainbow_mixing_bag_links')
        .select('qr_code')
        .ilike('qr_code', pattern)
        .limit(1);
      if (usedError) throw new BadRequestException(usedError.message);
      const { data: usedOnCsi, error: csiUsedError } = await this.db
        .from('csi_mixing_bag_links')
        .select('qr_code')
        .ilike('qr_code', pattern)
        .limit(1);
      if (csiUsedError) throw new BadRequestException(csiUsedError.message);
      if (usedOnRainbow?.length || usedOnCsi?.length) {
        throw new BadRequestException(`Bag ${code} has already been delivered.`);
      }
      bags.push({
        packed_bag_id: String(row.id),
        qr_code: String(row.qr_code),
        weight_kg: Number(row.weight_kg),
        production_batch_id: (row.production_batch_id as string) ?? null,
        production_batch_label: (row.production_batch_label as string) ?? null,
        pyrolysis_batch_id: (row.pyrolysis_batch_id as string) ?? null,
        kontikki_code: (row.kontikki_code as string) ?? null,
        batch_number: (row.batch_number as string) ?? null,
      });
    }
    return bags;
  }

  private async rainbowProducedKg(runId: string): Promise<number | null> {
    const { data, error } = await this.db.rpc('rainbow_run_biochar_tonnes', {
      p_batch_id: runId,
    });
    if (error) throw new BadRequestException(error.message);
    const tonnes = Number(data);
    return Number.isFinite(tonnes) && tonnes > 0 ? tonnes * 1000 : null;
  }

  private async assertBagsWithinProduced(
    bags: RainbowDeliveryBag[],
    runs: Array<Record<string, unknown>>,
    measure: "yield" | "volume" = "yield",
  ) {
    const adding = new Map<string, number>();
    for (const bag of bags) {
      if (!bag.pyrolysis_batch_id) {
        throw new BadRequestException(`Bag ${bag.qr_code} is not tied to a kiln run.`);
      }
      adding.set(
        bag.pyrolysis_batch_id,
        (adding.get(bag.pyrolysis_batch_id) ?? 0) + bag.weight_kg,
      );
    }
    for (const [runId, kg] of adding) {
      const run = runs.find((row) => String(row.id) === runId);
      const feedstock = Number(run?.feedstock_quantity);
      const yieldPercent = Number(run?.yield_percent);
      const produced =
        measure === "volume"
          ? await this.rainbowProducedKg(runId)
          : feedstock > 0 && yieldPercent > 0
            ? (feedstock * yieldPercent) / 100
            : null;
      if (!run || produced == null) {
        throw new BadRequestException(
          measure === "volume"
            ? "This kiln run has no measured biochar volume, so the delivered weight cannot be checked against what was produced."
            : "This kiln run has no yield, so the delivered weight cannot be checked against what was produced.",
        );
      }
      const { data: rainbowUsed, error } = await this.db
        .from('rainbow_mixing_bag_links')
        .select('weight_kg')
        .eq('pyrolysis_batch_id', runId);
      if (error) throw new BadRequestException(error.message);
      const { data: csiUsed, error: csiError } = await this.db
        .from('csi_mixing_bag_links')
        .select('weight_kg')
        .eq('pyrolysis_batch_id', runId);
      if (csiError) throw new BadRequestException(csiError.message);
      const already = [...(rainbowUsed ?? []), ...(csiUsed ?? [])].reduce(
        (sum, row) => sum + Number(row.weight_kg),
        0,
      );
      if (already + kg > produced + 0.05) {
        throw new BadRequestException(
          `These bags weigh more than kiln run ${String(run.generated_batch_code || runId)} still has left. Produced ${produced.toFixed(1)} kg, already delivered ${already.toFixed(1)} kg.`,
        );
      }
    }
  }

  private async fetchLinkMeta(batchIds: string[]) {
    if (batchIds.length === 0) return new Map();
    const { data, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select(
        `
        id,
        batch_number,
        kontikki_code,
        kontikkis (
          cluster:clusters (name)
        )
      `,
      )
      .in('id', batchIds);

    if (error) {
      throw new BadRequestException(error.message);
    }

    const map = new Map<
      string,
      { kontikki_code?: string | null; batch_number?: string | null; cluster_name?: string | null }
    >();

    for (const row of data ?? []) {
      const kontikki = row.kontikkis as {
        cluster?: { name?: string | null } | null;
      } | null;

      map.set(String(row.id), {
        kontikki_code: (row.kontikki_code as string) ?? null,
        batch_number: (row.batch_number as string) ?? null,
        cluster_name: kontikki?.cluster?.name ?? null,
      });
    }

    return map;
  }

  private async fetchRainbowLinkMeta(batchIds: string[]) {
    if (batchIds.length === 0) return new Map();
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select(
        `
        id,
        batch_number,
        kontikki_code,
        cluster_name
      `,
      )
      .in('id', batchIds);

    if (error) throw new BadRequestException(error.message);

    const map = new Map<
      string,
      { kontikki_code?: string | null; batch_number?: string | null; cluster_name?: string | null }
    >();
    for (const row of data ?? []) {
      map.set(String(row.id), {
        kontikki_code: (row.kontikki_code as string) ?? null,
        batch_number: (row.batch_number as string) ?? null,
        cluster_name: (row.cluster_name as string) ?? null,
      });
    }
    return map;
  }

  private async loadEntries(
    portal: boolean,
    options: { operatorIds?: string[]; ids?: string[] },
  ): Promise<MixingEntryRecord[] | MixingEntryPortalRecord[]> {
    const lists = await Promise.all(
      MIX_TABLES.map((tables) => this.fetchRegistryEntries(tables, portal, options)),
    );
    return lists
      .flat()
      .sort((left, right) => right.started_at.localeCompare(left.started_at));
  }

  private async findEntry(
    id: string,
    portal: boolean,
    operatorIds?: string[],
  ): Promise<MixingEntryRecord | MixingEntryPortalRecord | null> {
    const rows = await this.loadEntries(portal, {
      operatorIds,
      ids: [id],
    });
    return rows.find((row) => row.id === id) ?? null;
  }

  private async fetchRegistryEntries(
    tables: MixTables,
    portal: boolean,
    options: { operatorIds?: string[]; ids?: string[] },
  ): Promise<Array<MixingEntryRecord | MixingEntryPortalRecord>> {
    const data = await selectOmittingMissing<Record<string, unknown>[]>(
      entrySelect(tables, portal),
      (select) => {
        let query = this.db
          .from(tables.entries)
          .select(select)
          .order('started_at', { ascending: false });
        if (options.operatorIds && options.operatorIds.length > 0) {
          query = query.in('operator_id', options.operatorIds);
        }
        if (options.ids) query = query.in('id', options.ids);
        return query;
      },
    );
    const rows = (data ?? []) as unknown as Record<string, unknown>[];
    return rows.map((row) => {
      const shaped = this.shapeEntry(row, tables);
      return portal
        ? this.mapPortalEntryRow(shaped, tables.registry)
        : this.mapEntryRow(shaped, tables.registry);
    });
  }

  private shapeEntry(row: Record<string, unknown>, tables: MixTables): Record<string, unknown> {
    const statusRaw = row[tables.status];
    const status = Array.isArray(statusRaw) ? statusRaw[0] : statusRaw;
    if (status && typeof status === 'object') {
      const record = status as Record<string, unknown>;
      record.mixing_entry_photo_flags = record[tables.flags] ?? [];
    }
    return {
      ...row,
      mixing_pyrolysis_links: row[tables.links] ?? [],
      mixing_entry_status: status ?? null,
    };
  }

  private async registryForEntry(entryId: string): Promise<MixTables> {
    for (const tables of MIX_TABLES) {
      const { data, error } = await this.db
        .from(tables.entries)
        .select('id')
        .eq('id', entryId)
        .maybeSingle();
      if (error) throw new BadRequestException(error.message);
      if (data) return tables;
    }
    throw new NotFoundException('Mixing entry not found.');
  }

  private sessionStatus(row: Record<string, unknown>, sessionKey: string): string | undefined {
    const session = row[sessionKey] as { status?: string } | { status?: string }[] | null;
    if (Array.isArray(session)) return session[0]?.status;
    return session?.status;
  }

  private mapEntryRow(
    row: Record<string, unknown>,
    protocol: MixRegistry = 'csi',
  ): MixingEntryRecord {
    const links = (row.mixing_pyrolysis_links ?? []) as Array<Record<string, unknown>>;
    const entryStatus = this.mapEntryStatus(row);

    return {
      id: String(row.id),
      operator_id: String(row.operator_id),
      started_at: String(row.started_at),
      farm_id: (row.farm_id as string) ?? null,
      farm_name: (row.farm_name as string) ?? null,
      location_lat: row.location_lat != null ? Number(row.location_lat) : null,
      location_lng: row.location_lng != null ? Number(row.location_lng) : null,
      location_address: (row.location_address as string) ?? null,
      material_type: (row.material_type as MixingMaterialType) ?? null,
      material_to_biochar_ratio:
        row.material_to_biochar_ratio != null
          ? Number(row.material_to_biochar_ratio)
          : null,
      comment: (row.comment as string) ?? null,
      biochar_photo_url: (row.biochar_photo_url as string) ?? null,
      biochar_photo_metadata:
        (row.biochar_photo_metadata as MixingEntryRecord['biochar_photo_metadata']) ?? null,
      substrate_photo_url: (row.substrate_photo_url as string) ?? null,
      substrate_photo_metadata:
        (row.substrate_photo_metadata as MixingEntryRecord['substrate_photo_metadata']) ?? null,
      mixing_photo_url: (row.mixing_photo_url as string) ?? null,
      mixing_photo_metadata:
        (row.mixing_photo_metadata as MixingEntryRecord['mixing_photo_metadata']) ?? null,
      bag_code: (row.bag_code as string) ?? null,
      biochar_kg: row.biochar_kg != null ? Number(row.biochar_kg) : null,
      buyer_name: (row.buyer_name as string) ?? null,
      buyer_contact: (row.buyer_contact as string) ?? null,
      production_batch_id: (row.production_batch_id as string) ?? null,
      production_batch_code: (row.production_batch_code as string) ?? null,
      status: (row.status as MixingEntryRecord['status']) ?? 'submitted',
      entry_status: entryStatus,
      pyrolysis_links: links.map(
        (link): MixingPyrolysisLinkRecord => ({
          pyrolysis_batch_id: String(link.pyrolysis_batch_id),
          protocol,
          kontikki_code: (link.kontikki_code as string) ?? null,
          batch_number: (link.batch_number as string) ?? null,
          cluster_name: (link.cluster_name as string) ?? null,
        }),
      ),
      created_at: row.created_at as string | undefined,
      updated_at: row.updated_at as string | undefined,
      uploaded_at: (row.uploaded_at as string) ?? (row.created_at as string) ?? null,
    };
  }

  private mapEntryStatus(row: Record<string, unknown>): MixingEntryStatusRecord | null {
    const statusRow = this.unwrap(row.mixing_entry_status) as Record<string, unknown> | null;
    if (!statusRow) return null;

    const flags = (statusRow.mixing_entry_photo_flags ?? []) as Array<
      Record<string, unknown>
    >;
    const reviewer = this.unwrap(statusRow.reviewer) as {
      id?: string;
      full_name?: string | null;
    } | null;

    return {
      id: String(statusRow.id),
      entry_id: String(statusRow.entry_id),
      status: statusRow.status as MixingEntryReviewStatus,
      reviewer_notes: (statusRow.reviewer_notes as string) ?? null,
      reviewed_by: (statusRow.reviewed_by as string) ?? null,
      reviewed_at: (statusRow.reviewed_at as string) ?? null,
      photo_flags: flags.map(
        (flag): MixingEntryPhotoFlag => ({
          photo_key: flag.photo_key as MixingEntryPhotoFlag['photo_key'],
          flagged: Boolean(flag.flagged),
        }),
      ),
      reviewer: reviewer?.id
        ? {
            id: reviewer.id,
            full_name: reviewer.full_name ?? null,
          }
        : null,
      created_at: statusRow.created_at as string | undefined,
      updated_at: statusRow.updated_at as string | undefined,
    };
  }

  private mapAvailableBatchRow(
    row: Record<string, unknown>,
    protocol: 'csi' | 'rainbow',
  ): AvailableMixingPyrolysisBatch {
    const session = (row[protocol === 'rainbow' ? 'rainbow_pyrolysis_sessions' : 'csi_pyrolysis_sessions'] ??
      row.pyrolysis_sessions) as {
      completed_at?: string | null;
    } | null;
    const kontikki = row.kontikkis as {
      cluster_id?: string | null;
      cluster?: { id?: string; name?: string | null } | null;
    } | null;

    return {
      id: String(row.id),
      batch_number: (row.batch_number as string) ?? null,
      kontikki_id: String(row.kontikki_id),
      kontikki_code: String(row.kontikki_code),
      cluster_id: kontikki?.cluster_id ?? kontikki?.cluster?.id ?? null,
      cluster_name: kontikki?.cluster?.name ?? null,
      session_completed_at: session?.completed_at ?? null,
      yield_percent: row.yield_percent != null ? Number(row.yield_percent) : null,
      production_batch_id: (row.production_batch_id as string) ?? null,
      production_batch_code: (row.generated_batch_code as string) ?? null,
      sample_qr_code: (row.sample_qr_code as string) ?? null,
      generated_batch_code: (row.generated_batch_code as string) ?? null,
      protocol,
    };
  }

  private mapPortalEntryRow(
    row: Record<string, unknown>,
    protocol: MixRegistry = 'csi',
  ): MixingEntryPortalRecord {
    const operator = this.unwrap(row.users) as {
      first_name?: string | null;
      last_name?: string | null;
      full_name?: string | null;
    } | null;
    const base = this.mapEntryRow(row, protocol);

    return {
      ...base,
      operator_name: entryPersonName(operator) || 'Unknown',
      review_status: base.entry_status?.status ?? 'pending_review',
      reviewed_at: base.entry_status?.reviewed_at ?? null,
    };
  }

  private unwrap<T>(value: T | T[] | null | undefined): T | null {
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  }

  private assertMobileAccess(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to access mixing entries.');
    }
  }
}
