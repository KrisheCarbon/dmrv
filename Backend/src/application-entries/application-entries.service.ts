import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  APPLICATION_MEDIA_TYPES,
  applicationAreaAcres,
  applicationBoundaryGeojson,
  applicationBoundaryPoints,
  applicationPolygonInsideFarm,
  canAccessMobileApp,
  entryPersonName,
  canReviewApplicationEntries,
  isDmrvViewer,
  checkApplicationPhoto,
  isApplicationEntryMediaKey,
  escapeIlikeExact,
  normalizeBagQrCode,
  qrLookupValues,
  type ApplicationEntryMediaFlag,
  type ApplicationEntryRecord,
  type ApplicationEntryReviewStatus,
  type ApplicationEntryStatusRecord,
  type ApplicationFarmerOption,
  type ApplicationMediaType,
  type ApplicationBagLinkRecord,
  type ApplicationPyrolysisLinkRecord,
  type AvailableApplicationPyrolysisBatch,
  type CreateApplicationEntryPayload,
  type GeoPoint,
  type SubmitApplicationEntryStatusPayload,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import { selectOmittingMissing } from '../database/missing-column';
import type { AuthenticatedUser } from '../auth/auth.types';
import { MobileNetworkService } from '../mobile-network/mobile-network.service';
import {
  assertSupervisorCannotEnter,
  clusterPeerIds,
} from '../farms/farm-visibility';

const ENTRY_PORTAL_SELECT = `
  id,
  operator_id,
  applied_at,
  farm_id,
  farm_name,
  farm_field_id,
  field_code,
  application_boundary_geojson,
  location_lat,
  location_lng,
  location_address,
  comment,
  buyer_name,
  buyer_contact,
  delivered_kg,
  production_batch_id,
  production_batch_code,
  mixing_entry_id,
  mixing_registry,
  media_type,
  media_url,
  media_metadata,
  status,
  created_at,
  updated_at,
  uploaded_at,
  users:operator_id (
    id,
    full_name,
    first_name,
    last_name
  ),
  application_pyrolysis_links (
    pyrolysis_batch_id,
    kontikki_code,
    batch_number,
    cluster_name
  ),
  application_bag_links (
    packed_bag_id,
    qr_code,
    weight_kg,
    production_batch_label,
    pyrolysis_batch_id,
    kontikki_code,
    batch_number
  ),
  application_entry_status (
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
    application_entry_media_flags (
      media_key,
      flagged
    )
  )
`;

export interface ApplicationEntryPortalRecord extends ApplicationEntryRecord {
  operator_name: string;
  review_status: ApplicationEntryReviewStatus;
  reviewed_at?: string | null;
}

const ENTRY_SELECT = `
  id,
  operator_id,
  applied_at,
  farm_id,
  farm_name,
  farm_field_id,
  field_code,
  application_boundary_geojson,
  location_lat,
  location_lng,
  location_address,
  comment,
  buyer_name,
  buyer_contact,
  delivered_kg,
  production_batch_id,
  production_batch_code,
  mixing_entry_id,
  mixing_registry,
  media_type,
  media_url,
  media_metadata,
  status,
  created_at,
  updated_at,
  application_pyrolysis_links (
    pyrolysis_batch_id,
    kontikki_code,
    batch_number,
    cluster_name
  ),
  application_bag_links (
    packed_bag_id,
    qr_code,
    weight_kg,
    production_batch_label,
    pyrolysis_batch_id,
    kontikki_code,
    batch_number
  ),
  application_entry_status (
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
    application_entry_media_flags (
      media_key,
      flagged
    )
  )
`;

const AVAILABLE_BATCH_SELECT = `
  id,
  batch_number,
  generated_batch_code,
  sample_qr_code,
  kontikki_id,
  kontikki_code,
  yield_percent,
  csi_pyrolysis_sessions!inner (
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

@Injectable()
export class ApplicationEntriesService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly mobileNetworkService: MobileNetworkService,
  ) {}

  async listEntries(
    user: AuthenticatedUser,
  ): Promise<ApplicationEntryRecord[] | ApplicationEntryPortalRecord[]> {
    if (this.seesEveryEntry(user)) {
      const data = await selectOmittingMissing<Record<string, unknown>[]>(
        ENTRY_PORTAL_SELECT,
        (select) =>
          this.db
            .from('application_entries')
            .select(select)
            .order('applied_at', { ascending: false }),
      );
      return this.withApplicationAreas((data ?? []).map((row) => this.mapPortalEntryRow(row)));
    }

    this.assertMobileAccess(user);
    const peers = await clusterPeerIds(this.db, user);

    const data = await selectOmittingMissing<Record<string, unknown>[]>(
      ENTRY_PORTAL_SELECT,
      (select) => {
        let query = this.db
          .from('application_entries')
          .select(select)
          .order('applied_at', { ascending: false });
        if (peers) query = query.in('operator_id', peers);
        return query;
      },
    );
    return this.withApplicationAreas((data ?? []).map((row) => this.mapPortalEntryRow(row)));
  }

  async getEntry(
    user: AuthenticatedUser,
    id: string,
  ): Promise<ApplicationEntryRecord | ApplicationEntryPortalRecord> {
    if (this.seesEveryEntry(user)) {
      const data = await selectOmittingMissing<Record<string, unknown>>(
        ENTRY_PORTAL_SELECT,
        (select) =>
          this.db
            .from('application_entries')
            .select(select)
            .eq('id', id)
            .maybeSingle(),
      );
      if (!data) throw new NotFoundException('Application entry not found.');
      const [record] = await this.withApplicationAreas([this.mapPortalEntryRow(data)]);
      if (!record) throw new NotFoundException('Application entry not found.');
      return record;
    }

    this.assertMobileAccess(user);
    const peers = await clusterPeerIds(this.db, user);

    const data = await selectOmittingMissing<Record<string, unknown>>(
      ENTRY_PORTAL_SELECT,
      (select) => {
        let query = this.db.from('application_entries').select(select).eq('id', id);
        if (peers) query = query.in('operator_id', peers);
        return query.maybeSingle();
      },
    );
    if (!data) throw new NotFoundException('Application entry not found.');
    const [record] = await this.withApplicationAreas([this.mapPortalEntryRow(data)]);
    if (!record) throw new NotFoundException('Application entry not found.');
    return record;
  }

  async listApplicationFarms(user: AuthenticatedUser): Promise<ApplicationFarmerOption[]> {
    this.assertMobileAccess(user);
    return this.mobileNetworkService.listApplicationFarms(user);
  }

  async listAvailablePyrolysisBatches(
    user: AuthenticatedUser,
  ): Promise<AvailableApplicationPyrolysisBatch[]> {
    this.assertMobileAccess(user);

    const allowedKontikkiIds = await this.getAllowedKontikkiIds(user);
    if (allowedKontikkiIds.size === 0) return [];

    const { data, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select(AVAILABLE_BATCH_SELECT)
      .eq('pyrolysis_completed', true)
      .in('kontikki_id', Array.from(allowedKontikkiIds))
      .order('created_at', { ascending: false });

    if (error) throw new BadRequestException(error.message);

    return (data ?? [])
      .filter((row) => {
        const session = row.csi_pyrolysis_sessions as { status?: string } | null;
        return session?.status === 'completed';
      })
      .map((row) => this.mapAvailableBatchRow(row));
  }

  async createEntry(
    user: AuthenticatedUser,
    payload: CreateApplicationEntryPayload,
  ): Promise<ApplicationEntryRecord> {
    this.assertMobileAccess(user);
    assertSupervisorCannotEnter(user, 'application');
    this.validateCreatePayload(payload);
    if (!payload.farm_id) {
      throw new BadRequestException('Select the farmer.');
    }
    let field: { id: string | null; field_code: string | null; applied: GeoPoint[] };
    if (payload.farm_field_id) {
      field = await this.assertAppliedArea(user, payload);
    } else {
      const farmers = await this.mobileNetworkService.listApplicationFarms(user);
      const farmer = farmers.find((item) => item.id === payload.farm_id);
      if (!farmer) throw new BadRequestException('Select the farmer.');
      field = { id: null, field_code: null, applied: [] };
    }

    const allowedKontikkiIds = await this.getAllowedKontikkiIds(user);
    const bagCodes = [
      ...new Set(
        (payload.bag_qr_codes ?? [])
          .map((code) => normalizeBagQrCode(code))
          .filter((code): code is string => Boolean(code)),
      ),
    ];
    const bags = bagCodes.length ? await this.loadPackedBags(bagCodes) : [];
    const fromMix = await this.loadMixForApplication(payload);
    const simpleDelivery = !payload.farm_field_id && !bagCodes.length && !fromMix;
    const mobileApplication = payload.kiln_use === 'mobile' && !bagCodes.length && !fromMix;
    const batchIds =
      bagCodes.length || mobileApplication || fromMix || simpleDelivery
        ? []
        : (payload.pyrolysis_batch_ids ?? []);
    if (!bagCodes.length && !mobileApplication && !fromMix && !simpleDelivery) {
      await this.assertPyrolysisBatchesAllowed(batchIds, allowedKontikkiIds);
    }
    const linkMeta = batchIds.length
      ? await this.fetchLinkMeta(batchIds)
      : new Map<string, { kontikki_code: string | null; batch_number: string | null; cluster_name: string | null }>();

    const geojson = field.applied.length ? applicationBoundaryGeojson(field.applied) : null;
    if (payload.farm_field_id && !geojson) {
      throw new BadRequestException('Draw the applied area inside the selected farm boundary.');
    }

    const deliveredKg = bags.length
      ? bags.reduce((sum, bag) => sum + Number(bag.weight_kg), 0)
      : fromMix?.deliveredKg ?? null;
    const productionBatchId = bags.length
      ? await this.productionBatchFromBags(bags)
      : fromMix?.productionBatchId ?? null;
    if (bags.length) {
      await this.assertAppliedWithinProduced(bags);
    }

    const { data: entry, error: entryError } = await this.db
      .from('application_entries')
      .insert({
        operator_id: user.id,
        applied_at: payload.applied_at,
        farm_id: payload.farm_id ?? null,
        farm_name: payload.farm_name ?? null,
        farm_field_id: field.id,
        field_code: payload.field_code?.trim() || field.field_code,
        application_boundary_geojson: geojson ? JSON.parse(geojson) : null,
        location_lat: payload.location_lat ?? null,
        location_lng: payload.location_lng ?? null,
        location_address: payload.location_address ?? null,
        comment: payload.comment ?? null,
        buyer_name: payload.buyer_name?.trim() || null,
        buyer_contact: payload.buyer_contact?.trim() || null,
        delivered_kg: bags.length || fromMix ? deliveredKg : null,
        production_batch_id: productionBatchId,
        production_batch_code: bags.length
          ? bags.find((bag) => bag.production_batch_label)?.production_batch_label ?? null
          : fromMix?.productionBatchCode ?? null,
        mixing_entry_id: fromMix?.id ?? null,
        mixing_registry: fromMix?.registry ?? null,
        media_type: payload.media_type,
        media_url: payload.media_url ?? null,
        media_metadata: payload.media_metadata ?? null,
        status: 'submitted',
      })
      .select('id')
      .single();

    if (entryError || !entry) {
      if (entryError?.code === '23505' && entryError.message?.includes('application_entries_one_mix')) {
        throw new BadRequestException('This mixed biochar has already been applied.');
      }
      throw new BadRequestException(entryError?.message ?? 'Could not create application entry.');
    }

    if (fromMix?.registry === 'csi' && fromMix.links.length) {
      const { error: mixLinkError } = await this.db.from('application_pyrolysis_links').insert(
        fromMix.links.map((link) => ({
          application_entry_id: entry.id,
          pyrolysis_batch_id: link.pyrolysis_batch_id,
          kontikki_code: link.kontikki_code,
          batch_number: link.batch_number,
          cluster_name: null,
        })),
      );
      if (mixLinkError) {
        await this.db.from('application_entries').delete().eq('id', entry.id);
        throw new BadRequestException(mixLinkError.message);
      }
    }

    if (bags.length) {
      const bagRows = bags.map((bag) => ({
        application_entry_id: entry.id,
        packed_bag_id: bag.id,
        qr_code: bag.qr_code,
        weight_kg: bag.weight_kg,
        production_batch_label: bag.production_batch_label,
        pyrolysis_batch_id: bag.pyrolysis_batch_id,
        kontikki_code: bag.kontikki_code,
        batch_number: bag.batch_number,
      }));
      const { error: bagError } = await this.db.from('application_bag_links').insert(bagRows);
      if (bagError) {
        await this.db.from('application_entries').delete().eq('id', entry.id);
        if (bagError.code === '23505') {
          throw new BadRequestException('One of these bags is already applied on another farm.');
        }
        throw new BadRequestException(bagError.message);
      }

      const csiIds = await this.csiBatchIds(
        bags.map((bag) => bag.pyrolysis_batch_id).filter((id): id is string => Boolean(id)),
      );
      if (csiIds.length) {
        const csiMeta = await this.fetchLinkMeta(csiIds);
        const { error: csiError } = await this.db.from('application_pyrolysis_links').insert(
          csiIds.map((batchId) => {
            const meta = csiMeta.get(batchId);
            return {
              application_entry_id: entry.id,
              pyrolysis_batch_id: batchId,
              kontikki_code: meta?.kontikki_code ?? null,
              batch_number: meta?.batch_number ?? null,
              cluster_name: meta?.cluster_name ?? null,
            };
          }),
        );
        if (csiError) {
          await this.db.from('application_entries').delete().eq('id', entry.id);
          throw new BadRequestException(csiError.message);
        }
      }
    }

    const linkRows = batchIds.map((batchId) => {
      const meta = linkMeta.get(batchId);
      return {
        application_entry_id: entry.id,
        pyrolysis_batch_id: batchId,
        kontikki_code: meta?.kontikki_code ?? null,
        batch_number: meta?.batch_number ?? null,
        cluster_name: meta?.cluster_name ?? null,
      };
    });

    if (linkRows.length) {
      const { error: linkError } = await this.db
        .from('application_pyrolysis_links')
        .insert(linkRows);

      if (linkError) {
        await this.db.from('application_entries').delete().eq('id', entry.id);
        throw new BadRequestException(linkError.message);
      }
    }

    const { error: statusError } = await this.db.from('application_entry_status').insert({
      entry_id: entry.id,
      status: 'pending_review',
    });

    if (statusError) {
      await this.db.from('application_entries').delete().eq('id', entry.id);
      throw new BadRequestException(statusError.message);
    }

    return this.getEntry(user, entry.id);
  }

  async submitEntryStatus(
    user: AuthenticatedUser,
    entryId: string,
    payload: SubmitApplicationEntryStatusPayload,
  ): Promise<ApplicationEntryPortalRecord> {
    this.assertCanReview(user);
    await this.getEntry(user, entryId);
    this.validateEntryStatusPayload(payload);

    const now = new Date().toISOString();

    const { data: entryStatus, error: statusError } = await this.db
      .from('application_entry_status')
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

    if (statusError) throw new BadRequestException(statusError.message);

    const entryStatusId = entryStatus.id as string;

    const { error: deleteError } = await this.db
      .from('application_entry_media_flags')
      .delete()
      .eq('entry_status_id', entryStatusId);

    if (deleteError) throw new BadRequestException(deleteError.message);

    const flaggedMedia = (payload.media_flags ?? []).filter((flag) => flag.flagged);

    if (flaggedMedia.length > 0) {
      const flagRows = flaggedMedia.map((flag) => ({
        entry_status_id: entryStatusId,
        media_key: flag.media_key,
        flagged: true,
      }));

      const { error: insertError } = await this.db
        .from('application_entry_media_flags')
        .insert(flagRows);

      if (insertError) throw new BadRequestException(insertError.message);
    }

    const updated = await this.getEntry(user, entryId);
    return updated as ApplicationEntryPortalRecord;
  }

  private validateEntryStatusPayload(payload: SubmitApplicationEntryStatusPayload) {
    if (!payload.status) {
      throw new BadRequestException('Review status is required.');
    }

    for (const flag of payload.media_flags ?? []) {
      if (!isApplicationEntryMediaKey(flag.media_key)) {
        throw new BadRequestException(`Invalid media key: ${flag.media_key}`);
      }
    }
  }

  private assertCanReview(user: AuthenticatedUser) {
    if (!canReviewApplicationEntries(user.role)) {
      throw new ForbiddenException('Not allowed to review application entries.');
    }
  }

  private async assertAppliedArea(
    user: AuthenticatedUser,
    payload: CreateApplicationEntryPayload,
  ): Promise<{ id: string; field_code: string; applied: GeoPoint[] }> {
    const farmers = await this.mobileNetworkService.listApplicationFarms(user);
    const farmer = farmers.find((item) => item.id === payload.farm_id);
    const field = farmer?.fields.find((item) => item.id === payload.farm_field_id);
    const applied = payload.application_boundary ?? [];

    if (!farmer || !field) {
      throw new BadRequestException('Select the farmer and the farm plot.');
    }
    if (!applicationPolygonInsideFarm(applied, field.boundary)) {
      throw new BadRequestException(
        'Draw the applied area inside the selected farm boundary.',
      );
    }

    const check = checkApplicationPhoto({
      farmBoundary: field.boundary,
      appliedBoundary: applied,
      latitude: payload.media_metadata?.latitude ?? payload.location_lat,
      longitude: payload.media_metadata?.longitude ?? payload.location_lng,
    });
    if (!check.ok) throw new BadRequestException(check.message);

    return { id: field.id, field_code: field.field_code, applied };
  }

  private async withApplicationAreas<T extends ApplicationEntryRecord>(records: T[]): Promise<T[]> {
    const fieldIds = [
      ...new Set(records.map((record) => record.farm_field_id).filter((id): id is string => Boolean(id))),
    ];
    const farmRings = new Map<string, GeoPoint[]>();

    for (let offset = 0; offset < fieldIds.length; offset += 80) {
      const chunk = fieldIds.slice(offset, offset + 80);
      const { data, error } = await this.db
        .from('farm_fields')
        .select('id, boundary_geojson')
        .in('id', chunk);
      if (error) throw new BadRequestException(error.message);
      for (const row of data ?? []) {
        farmRings.set(
          String(row.id),
          applicationBoundaryPoints(
            row.boundary_geojson as string | Record<string, unknown> | null,
          ),
        );
      }
    }

    return records.map((record) => {
      const farmRing = record.farm_field_id ? (farmRings.get(record.farm_field_id) ?? []) : [];
      const applied = record.application_boundary ?? [];
      const latitude = record.media_metadata?.latitude ?? record.location_lat;
      const longitude = record.media_metadata?.longitude ?? record.location_lng;
      const hasBoundary = farmRing.length >= 3 && applied.length >= 3;
      const check = hasBoundary
        ? checkApplicationPhoto({
            farmBoundary: farmRing,
            appliedBoundary: applied,
            latitude,
            longitude,
          })
        : null;

      return {
        ...record,
        farm_area_acres: applicationAreaAcres(farmRing),
        application_area_acres: applicationAreaAcres(applied),
        photo_inside_farm: check ? check.insideFarm : null,
        photo_distance_from_applied_m: check?.appliedDistanceM ?? null,
      };
    });
  }

  private async loadMixForApplication(payload: CreateApplicationEntryPayload): Promise<{
    id: string;
    registry: 'csi' | 'rainbow';
    deliveredKg: number | null;
    productionBatchId: string | null;
    productionBatchCode: string | null;
    links: Array<{ pyrolysis_batch_id: string; kontikki_code: string | null; batch_number: string | null }>;
  } | null> {
    const id = payload.mixing_entry_id?.trim();
    if (!id) return null;
    const registry = payload.mixing_registry === 'csi' || payload.mixing_registry === 'rainbow'
      ? payload.mixing_registry
      : null;
    if (!registry) {
      throw new BadRequestException('Choose the mixing entry this application comes from.');
    }
    const entries = registry === 'csi' ? 'csi_mixing_entries' : 'rainbow_mixing_entries';
    const bagTable = registry === 'csi' ? 'csi_mixing_bag_links' : 'rainbow_mixing_bag_links';
    const { data, error } = await this.db
      .from(entries)
      .select('id, farm_id, biochar_kg, production_batch_id, production_batch_code')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new BadRequestException('That mixing entry was not found.');
    const mixFarmId = (data.farm_id as string | null) ?? null;
    if (!mixFarmId || (payload.farm_id && mixFarmId !== payload.farm_id)) {
      throw new BadRequestException('This mix was recorded for a different farmer.');
    }
    const { data: bags, error: bagError } = await this.db
      .from(bagTable)
      .select('weight_kg, production_batch_id, production_batch_label, pyrolysis_batch_id, kontikki_code, batch_number')
      .eq('mixing_entry_id', id);
    if (bagError) throw new BadRequestException(bagError.message);
    const linkTable = registry === 'csi' ? 'csi_mixing_pyrolysis_links' : 'rainbow_mixing_pyrolysis_links';
    const { data: runLinks, error: runError } = await this.db
      .from(linkTable)
      .select('pyrolysis_batch_id, kontikki_code, batch_number, mobile_claim')
      .eq('mixing_entry_id', id)
      .eq('mobile_claim', true);
    if (runError) throw new BadRequestException(runError.message);
    if (!bags?.length && !(runLinks ?? []).length) {
      throw new BadRequestException('This mix has no packed biochar bags.');
    }
    const { data: used, error: usedError } = await this.db
      .from('application_entries')
      .select('id')
      .eq('mixing_entry_id', id)
      .eq('mixing_registry', registry)
      .limit(1);
    if (usedError) throw new BadRequestException(usedError.message);
    if ((used ?? []).length > 0) {
      throw new BadRequestException('This mixed biochar has already been applied.');
    }
    const packedBags = bags ?? [];
    const deliveredKg = packedBags.length
      ? data.biochar_kg == null
        ? packedBags.reduce((sum, bag) => sum + Number(bag.weight_kg), 0)
        : Number(data.biochar_kg)
      : data.biochar_kg == null
        ? null
        : Number(data.biochar_kg);
    const links = new Map<string, { pyrolysis_batch_id: string; kontikki_code: string | null; batch_number: string | null }>();
    const linkSource = packedBags.length ? packedBags : (runLinks ?? []);
    for (const bag of linkSource) {
      const batchId = bag.pyrolysis_batch_id as string | null;
      if (!batchId || links.has(batchId)) continue;
      links.set(batchId, {
        pyrolysis_batch_id: batchId,
        kontikki_code: (bag.kontikki_code as string | null) ?? null,
        batch_number: (bag.batch_number as string | null) ?? null,
      });
    }
    return {
      id,
      registry,
      deliveredKg,
      productionBatchId: (data.production_batch_id as string | null) ?? null,
      productionBatchCode:
        (data.production_batch_code as string | null) ??
        (packedBags.find((bag) => bag.production_batch_label)?.production_batch_label as string | undefined) ??
        null,
      links: [...links.values()],
    };
  }

  private validateCreatePayload(payload: CreateApplicationEntryPayload) {
    if (!payload.applied_at) {
      throw new BadRequestException('applied_at is required.');
    }

    if (!payload.media_type || !APPLICATION_MEDIA_TYPES.includes(payload.media_type)) {
      throw new BadRequestException('Valid media_type is required.');
    }

    if (!payload.media_url?.trim()) {
      throw new BadRequestException('Application media is required.');
    }

    const bagCodes = (payload.bag_qr_codes ?? [])
      .map((code) => normalizeBagQrCode(code))
      .filter(Boolean);
    if (bagCodes.length || payload.kiln_use === 'mobile' || payload.mixing_entry_id || payload.farm_id) {
      return;
    }

    if (!payload.pyrolysis_batch_ids?.length) {
      throw new BadRequestException('Select the farmer.');
    }
  }

  private async productionBatchFromBags(
    bags: Array<{ production_batch_id: string | null; pyrolysis_batch_id: string | null; qr_code: string }>,
  ): Promise<string | null> {
    const ids = new Set<string>();
    for (const bag of bags) {
      if (bag.production_batch_id) {
        ids.add(bag.production_batch_id);
        continue;
      }
      if (!bag.pyrolysis_batch_id) continue;
      const rainbow = await this.db
        .from('rainbow_pyrolysis_batches')
        .select('production_batch_id')
        .eq('id', bag.pyrolysis_batch_id)
        .maybeSingle();
      const productionId = (rainbow.data as { production_batch_id?: string } | null)?.production_batch_id;
      if (productionId) ids.add(productionId);
    }
    if (ids.size > 1) {
      throw new BadRequestException('Scan bags from one production batch on this delivery.');
    }
    return ids.size === 1 ? [...ids][0] : null;
  }

  private async assertAppliedWithinProduced(
    bags: Array<{ pyrolysis_batch_id: string | null; weight_kg: number; qr_code: string }>,
  ) {
    const adding = new Map<string, number>();
    for (const bag of bags) {
      if (!bag.pyrolysis_batch_id) continue;
      adding.set(bag.pyrolysis_batch_id, (adding.get(bag.pyrolysis_batch_id) ?? 0) + bag.weight_kg);
    }
    for (const [runId, kg] of adding) {
      const produced = await this.producedKg(runId);
      if (produced == null) {
        throw new BadRequestException(
          'This kiln run has no measured biochar quantity, so the applied weight cannot be checked against what was produced.',
        );
      }
      const { data, error } = await this.db
        .from('application_bag_links')
        .select('weight_kg')
        .eq('pyrolysis_batch_id', runId);
      if (error) throw new BadRequestException(error.message);
      const already = (data ?? []).reduce((sum, row) => sum + Number(row.weight_kg), 0);
      if (already + kg > produced + 0.05) {
        throw new BadRequestException(
          `These bags weigh more than kiln run ${runId} still has left to apply. Produced ${produced.toFixed(1)} kg, already applied ${already.toFixed(1)} kg.`,
        );
      }
    }
  }

  private async producedKg(runId: string): Promise<number | null> {
    const { data: rainbow, error: rainbowError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('id')
      .eq('id', runId)
      .maybeSingle();
    if (rainbowError) throw new BadRequestException(rainbowError.message);
    if (rainbow) {
      const { data, error } = await this.db.rpc('rainbow_run_biochar_tonnes', {
        p_batch_id: runId,
      });
      if (error) throw new BadRequestException(error.message);
      const tonnes = Number(data);
      return Number.isFinite(tonnes) && tonnes > 0 ? tonnes * 1000 : null;
    }

    const { data, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select('feedstock_quantity, yield_percent')
      .eq('id', runId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const row = data as { feedstock_quantity?: number; yield_percent?: number } | null;
    if (!row) return null;
    const feedstock = Number(row.feedstock_quantity);
    const yieldPercent = Number(row.yield_percent);
    if (feedstock > 0 && yieldPercent > 0) return (feedstock * yieldPercent) / 100;
    return null;
  }

  private async loadPackedBags(codes: string[]) {
    const bags = [];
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
        const extra = await this.db
          .from('packed_biochar_bags')
          .select('*')
          .contains('extra_qr_codes', [candidate])
          .limit(1);
        if (extra.error) throw new BadRequestException(extra.error.message);
        row = extra.data?.[0] as Record<string, unknown> | undefined;
        if (row) break;
      }
      if (!row) {
        throw new BadRequestException(`Pack and sync bag ${code} before this delivery.`);
      }
      const pattern = escapeIlikeExact(String(row.qr_code ?? code));
      const { data: used, error: usedError } = await this.db
        .from('application_bag_links')
        .select('qr_code')
        .ilike('qr_code', pattern)
        .limit(1);
      if (usedError) throw new BadRequestException(usedError.message);
      if (used?.length) {
        throw new BadRequestException(`Bag ${code} is already applied on another farm.`);
      }
      bags.push({
        id: String(row.id),
        qr_code: String(row.qr_code),
        weight_kg: Number(row.weight_kg),
        production_batch_label: (row.production_batch_label as string) ?? null,
        production_batch_id: (row.production_batch_id as string) ?? null,
        pyrolysis_batch_id: (row.pyrolysis_batch_id as string) ?? null,
        kontikki_code: (row.kontikki_code as string) ?? null,
        batch_number: (row.batch_number as string) ?? null,
      });
    }
    return bags;
  }

  private async csiBatchIds(ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const { data, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select('id')
      .in('id', unique);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []).map((row) => String((row as { id: string }).id));
  }

  private async getAllowedKontikkiIds(user: AuthenticatedUser): Promise<Set<string>> {
    const overview = await this.mobileNetworkService.getOverview(user);
    return new Set(overview.kontikkis.map((row) => row.id));
  }

  private async assertPyrolysisBatchesAllowed(
    batchIds: string[],
    allowedKontikkiIds: Set<string>,
  ) {
    const uniqueIds = [...new Set(batchIds)];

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
      .in('id', uniqueIds);

    if (error) throw new BadRequestException(error.message);

    if ((data ?? []).length !== uniqueIds.length) {
      throw new BadRequestException('One or more pyrolysis batches were not found.');
    }

    for (const row of data ?? []) {
      const session = row.csi_pyrolysis_sessions as { status?: string } | null;
      if (!row.pyrolysis_completed || session?.status !== 'completed') {
        throw new BadRequestException(
          'Only completed pyrolysis batches can be linked to application.',
        );
      }

      if (!allowedKontikkiIds.has(String(row.kontikki_id))) {
        throw new ForbiddenException(
          'One or more pyrolysis batches are outside your assigned network.',
        );
      }
    }
  }

  private async fetchLinkMeta(batchIds: string[]) {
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

    if (error) throw new BadRequestException(error.message);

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

  private mapEntryRow(row: Record<string, unknown>): ApplicationEntryRecord {
    const links = (row.application_pyrolysis_links ?? []) as Array<Record<string, unknown>>;
    const bagLinks = (row.application_bag_links ?? []) as Array<Record<string, unknown>>;
    const entryStatus = this.mapEntryStatus(row);

    return {
      id: String(row.id),
      operator_id: String(row.operator_id),
      applied_at: String(row.applied_at),
      farm_id: (row.farm_id as string) ?? null,
      farm_name: (row.farm_name as string) ?? null,
      location_lat: (row.location_lat as number) ?? null,
      location_lng: (row.location_lng as number) ?? null,
      location_address: (row.location_address as string) ?? null,
      farm_field_id: (row.farm_field_id as string) ?? null,
      field_code: (row.field_code as string) ?? null,
      application_boundary: applicationBoundaryPoints(
        row.application_boundary_geojson as string | Record<string, unknown> | null,
      ),
      comment: (row.comment as string) ?? null,
      buyer_name: (row.buyer_name as string) ?? null,
      buyer_contact: (row.buyer_contact as string) ?? null,
      delivered_kg: row.delivered_kg == null ? null : Number(row.delivered_kg),
      production_batch_id: (row.production_batch_id as string) ?? null,
      production_batch_code: (row.production_batch_code as string) ?? null,
      mixing_entry_id: (row.mixing_entry_id as string) ?? null,
      mixing_registry: row.mixing_registry === 'csi' || row.mixing_registry === 'rainbow'
        ? row.mixing_registry
        : null,
      media_type: row.media_type as ApplicationMediaType,
      media_url: (row.media_url as string) ?? null,
      media_metadata:
        (row.media_metadata as ApplicationEntryRecord['media_metadata']) ?? null,
      status: (row.status as ApplicationEntryRecord['status']) ?? 'submitted',
      entry_status: entryStatus,
      pyrolysis_links: links.map(
        (link): ApplicationPyrolysisLinkRecord => ({
          pyrolysis_batch_id: String(link.pyrolysis_batch_id),
          kontikki_code: (link.kontikki_code as string) ?? null,
          batch_number: (link.batch_number as string) ?? null,
          cluster_name: (link.cluster_name as string) ?? null,
        }),
      ),
      bag_links: bagLinks.map(
        (link): ApplicationBagLinkRecord => ({
          packed_bag_id: String(link.packed_bag_id),
          qr_code: String(link.qr_code),
          weight_kg: Number(link.weight_kg),
          production_batch_label: (link.production_batch_label as string) ?? null,
          pyrolysis_batch_id: (link.pyrolysis_batch_id as string) ?? null,
          kontikki_code: (link.kontikki_code as string) ?? null,
          batch_number: (link.batch_number as string) ?? null,
        }),
      ),
      created_at: row.created_at as string | undefined,
      updated_at: row.updated_at as string | undefined,
      uploaded_at: (row.uploaded_at as string) ?? (row.created_at as string) ?? null,
    };
  }

  private mapEntryStatus(row: Record<string, unknown>): ApplicationEntryStatusRecord | null {
    const statusRow = this.unwrap(row.application_entry_status) as Record<
      string,
      unknown
    > | null;
    if (!statusRow) return null;

    const flags = (statusRow.application_entry_media_flags ?? []) as Array<
      Record<string, unknown>
    >;
    const reviewer = this.unwrap(statusRow.reviewer) as {
      id?: string;
      full_name?: string | null;
    } | null;

    return {
      id: String(statusRow.id),
      entry_id: String(statusRow.entry_id),
      status: statusRow.status as ApplicationEntryReviewStatus,
      reviewer_notes: (statusRow.reviewer_notes as string) ?? null,
      reviewed_by: (statusRow.reviewed_by as string) ?? null,
      reviewed_at: (statusRow.reviewed_at as string) ?? null,
      media_flags: flags.map(
        (flag): ApplicationEntryMediaFlag => ({
          media_key: flag.media_key as ApplicationEntryMediaFlag['media_key'],
          flagged: Boolean(flag.flagged),
        }),
      ),
      reviewer: reviewer?.id
        ? { id: reviewer.id, full_name: reviewer.full_name ?? null }
        : null,
      created_at: statusRow.created_at as string | undefined,
      updated_at: statusRow.updated_at as string | undefined,
    };
  }

  private mapAvailableBatchRow(row: Record<string, unknown>): AvailableApplicationPyrolysisBatch {
    const session = row.csi_pyrolysis_sessions as { completed_at?: string | null } | null;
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
      sample_qr_code: (row.sample_qr_code as string) ?? null,
      generated_batch_code: (row.generated_batch_code as string) ?? null,
    };
  }

  private mapPortalEntryRow(row: Record<string, unknown>): ApplicationEntryPortalRecord {
    const operator = this.unwrap(row.users) as {
      first_name?: string | null;
      last_name?: string | null;
      full_name?: string | null;
    } | null;
    const base = this.mapEntryRow(row);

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

  private seesEveryEntry(user: AuthenticatedUser) {
    return user.role === 'admin' || user.role === 'manager' || isDmrvViewer(user.role);
  }

  private assertMobileAccess(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to access application entries.');
    }
  }
}
