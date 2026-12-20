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
  canAccessWebPortal,
  clientCreatedAt,
  farmContainingPoint,
  formatSoilSampleCode,
  hasMappedBoundary,
  isDmrvViewer,
  toDmrvViewerField,
  evidenceSha256,
  resolveConsentDates,
  parseSoilSampleSites,
  soilSampleCodeSerial,
  type ConsentPhotoCapture,
  type FarmFieldRecord,
  type FarmFieldUpsertPayload,
  type FarmerConsentRecord,
  type FarmerConsentUpsertPayload,
  type Farmer,
  type SoilTestFormOptions,
  type SoilTestRecord,
  type SoilTestReportPayload,
  type SoilTestUpsertPayload,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import { columnMissingFrom } from '../database/missing-column';
import {
  assignedFieldClusterIds,
  farmVisibilityFilter,
  seesEveryFarm,
} from '../farms/farm-visibility';
import { historyForPatch, writeKeepingEnteredValues } from '../farms/edit-history';
import { fetchAllPages } from '../database/fetch-all-pages';
import {
  fetchAllPagesOmittingMissing,
  selectOmittingMissing,
} from '../database/missing-column';
import type { AuthenticatedUser } from '../auth/auth.types';
import { namesById } from '../common/entry-person';

const FIELD_SELECT = `
  id,
  farm_id,
  field_code,
  ownership_type,
  land_reference,
  lease_start,
  lease_end,
  status,
  latitude,
  longitude,
  boundary_geojson,
  calculated_area,
  water_source,
  photos,
  notes,
  crop_name,
  season,
  sowing_date,
  harvest_date,
  crop_photos,
  created_by,
  created_at,
  updated_at,
  uploaded_at,
  farm:farms (
    id,
    farmer_name,
    total_land_size
  )
`;

const CONSENT_SELECT = `
  id,
  farm_id,
  agreement_type,
  consent_status,
  consent_date,
  valid_from,
  valid_to,
  farm_field_ids,
  agreement_reference,
  photos,
  photo_captures,
  evidence_notes,
  created_by,
  created_at,
  updated_at,
  uploaded_at,
  farm:farms (
    id,
    farmer_name
  )
`;

const SOIL_TEST_SELECT = `
  id,
  sample_code,
  farm_id,
  sample_date,
  last_crop,
  next_crop,
  sample_lat,
  sample_lng,
  sample_photo_url,
  sample_sites,
  info_sheet_photo_url,
  info_sheet_lat,
  info_sheet_lng,
  receive_photo_url,
  submitted_to_supervisor_id,
  collected_by,
  collected_by_role,
  status,
  received_at,
  received_by,
  created_by,
  created_at,
  updated_at,
  uploaded_at,
  farm:farms (
    id,
    farmer_name,
    village
  ),
  submitted_to_supervisor:users!soil_tests_submitted_to_supervisor_id_fkey (
    id,
    full_name
  ),
  collected_by_user:users!soil_tests_collected_by_fkey (
    id,
    full_name
  ),
  received_by_user:users!soil_tests_received_by_fkey (
    id,
    full_name
  ),
  soil_test_fields (
    farm_field_id,
    farm_fields (
      id,
      field_code,
      calculated_area
    )
  ),
  reports:soil_reports (
    id,
    farm_id,
    soil_test_id,
    report_date,
    source,
    results_summary,
    document_url,
    created_by,
    created_at,
    updated_at
  )
`;

@Injectable()
export class FarmersNetworkService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  private assertMobile(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to manage farmers network records');
    }
  }

  private assertAccess(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role) && !canAccessWebPortal(user.role)) {
      throw new ForbiddenException('Not allowed to view farmers network records');
    }
  }

  private canViewAll(user: AuthenticatedUser) {
    return seesEveryFarm(user.role) && !isDmrvViewer(user.role);
  }

  private async visibleFarmIds(user: AuthenticatedUser): Promise<string[] | null> {
    // Viewers see every farmer, but only basic fields (see toDmrvViewerField).
    if (isDmrvViewer(user.role) || this.canViewAll(user)) return null;

    const visibility = farmVisibilityFilter(
      user.id,
      await assignedFieldClusterIds(this.db, user),
    );
    const farms = await fetchAllPages<Farmer>((from, to) =>
      this.db
        .from('farms')
        .select('id')
        .or(visibility)
        .range(from, to),
    );

    return farms.map((farm) => farm.id);
  }

  private async getFarm(user: AuthenticatedUser, farmId: string): Promise<Farmer> {
    const { data, error } = await this.db
      .from('farms')
      .select('*')
      .eq('id', farmId)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('Farmer not found');

    const farm = data as Farmer;
    if (isDmrvViewer(user.role) || this.canViewAll(user)) return farm;
    if (farm.created_by === user.id || farm.assigned_to === user.id) return farm;

    const clusterId = farm.cluster_id ?? null;
    if (clusterId) {
      const clusters = await assignedFieldClusterIds(this.db, user);
      if (clusters.includes(clusterId)) return farm;
    }

    throw new ForbiddenException('Not allowed to use this farmer');
  }

  /** Child rows are loaded in short farm-id groups so a full cluster still fits the request. */
  private chunkIds(ids: string[], size = 80): string[][] {
    const chunks: string[][] = [];
    for (let index = 0; index < ids.length; index += size) {
      chunks.push(ids.slice(index, index + size));
    }
    return chunks;
  }

  private async fetchByFarmIds<T>(
    farmIds: string[] | null,
    run: (
      ids: string[] | null,
      from: number,
      to: number,
    ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  ): Promise<T[]> {
    if (!farmIds) return fetchAllPages((from, to) => run(null, from, to));
    if (farmIds.length === 0) return [];
    const rows: T[] = [];
    for (const chunk of this.chunkIds(farmIds)) {
      rows.push(...(await fetchAllPages((from, to) => run(chunk, from, to))));
    }
    return rows;
  }

  /**
   * Load child rows, and if the database has not been migrated yet, drop the
   * missing column and try again. Later farm-id groups reuse that shorter select.
   */
  private async fetchByFarmIdsOmittingMissing<T>(
    initialSelect: string,
    farmIds: string[] | null,
    run: (
      select: string,
      ids: string[] | null,
      from: number,
      to: number,
    ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  ): Promise<T[]> {
    let select = initialSelect;
    const load = (ids: string[] | null) =>
      fetchAllPagesOmittingMissing(select, (nextSelect, from, to) => {
        select = nextSelect;
        return run(nextSelect, ids, from, to);
      });

    if (!farmIds) return load(null);
    if (farmIds.length === 0) return [];
    const rows: T[] = [];
    for (const chunk of this.chunkIds(farmIds)) {
      rows.push(...(await load(chunk)));
    }
    return rows;
  }

  private asArray<T>(value: T | T[] | null | undefined): T[] {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
  }

  private parseJsonArray(value: unknown): string[] {
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === 'string');
    }
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed)
          ? parsed.filter((item): item is string => typeof item === 'string')
          : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  private async withEnteredBy<T extends { created_by?: string | null }>(
    rows: T[],
  ): Promise<Array<T & { entered_by_name: string | null }>> {
    const names = await namesById(
      this.db,
      rows.map((row) => row.created_by),
    );
    return rows.map((row) => ({
      ...row,
      entered_by_name: (row.created_by && names.get(row.created_by)) || null,
    }));
  }

  private mapField(row: Record<string, unknown>): FarmFieldRecord {
    const farmRaw = row.farm;
    const farm = this.asArray(farmRaw)[0] as FarmFieldRecord['farm'] | undefined;
    return {
      ...(row as unknown as FarmFieldRecord),
      photos: this.parseJsonArray(row.photos),
      crop_photos: this.parseJsonArray(row.crop_photos),
      farm: farm ?? null,
    };
  }

  private parsePhotoCaptures(value: unknown): ConsentPhotoCapture[] {
    const list = Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? (() => {
            try {
              const parsed = JSON.parse(value);
              return Array.isArray(parsed) ? parsed : [];
            } catch {
              return [];
            }
          })()
        : [];
    return list.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const row = item as Record<string, unknown>;
      const latitude = typeof row.latitude === 'number' ? row.latitude : null;
      const longitude = typeof row.longitude === 'number' ? row.longitude : null;
      const capturedAt = typeof row.captured_at === 'string' ? row.captured_at : null;
      if (latitude == null && longitude == null && !capturedAt) return [];
      return [{ latitude, longitude, captured_at: capturedAt, sha256: evidenceSha256(row.sha256) }];
    });
  }

  private mapConsent(row: Record<string, unknown>): FarmerConsentRecord {
    const farmRaw = row.farm;
    const farm = this.asArray(farmRaw)[0] as FarmerConsentRecord['farm'] | undefined;
    return {
      ...(row as unknown as FarmerConsentRecord),
      photos: this.parseJsonArray(row.photos),
      farm_field_ids: this.parseJsonArray(row.farm_field_ids),
      photo_captures: this.parsePhotoCaptures(row.photo_captures),
      farm: farm ?? null,
    };
  }

  private mapSoilTest(row: Record<string, unknown>): SoilTestRecord {
    const farm = this.asArray(row.farm)[0] as SoilTestRecord['farm'] | undefined;
    const supervisor = this.asArray(row.submitted_to_supervisor)[0] as
      | SoilTestRecord['submitted_to_supervisor']
      | undefined;
    const collected = this.asArray(row.collected_by_user)[0] as
      | SoilTestRecord['collected_by_user']
      | undefined;
    const received = this.asArray(row.received_by_user)[0] as
      | SoilTestRecord['received_by_user']
      | undefined;
    const links = this.asArray(row.soil_test_fields) as Array<{
      farm_field_id?: string;
      farm_fields?: { id: string; field_code?: string | null; calculated_area?: number | null };
    }>;
    const fields = links
      .map((link) => {
        const field = this.asArray(link.farm_fields)[0];
        if (field?.id) return field;
        if (link.farm_field_id) {
          return { id: link.farm_field_id, field_code: null, calculated_area: null };
        }
        return null;
      })
      .filter((field): field is NonNullable<typeof field> => Boolean(field));

    return {
      ...(row as unknown as SoilTestRecord),
      field_ids: fields.map((field) => field.id),
      fields,
      sample_sites: parseSoilSampleSites(row.sample_sites),
      farm: farm ?? null,
      submitted_to_supervisor: supervisor ?? null,
      collected_by_user: collected ?? null,
      received_by_user: received ?? null,
      reports: this.asArray(row.reports) as SoilTestRecord['reports'],
    };
  }

  // ---------------------------------------------------------------------------
  // Fields
  // ---------------------------------------------------------------------------

  async listFields(
    user: AuthenticatedUser,
    farmId?: string,
    onlyFarmIds?: string[],
  ): Promise<FarmFieldRecord[]> {
    this.assertAccess(user);
    if (farmId) await this.getFarm(user, farmId);
    let farmIds = farmId ? [farmId] : await this.visibleFarmIds(user);
    if (onlyFarmIds) {
      // A page of farmers asks for just its own farms, still within what the user may see.
      farmIds = farmIds ? farmIds.filter((id) => onlyFarmIds.includes(id)) : onlyFarmIds;
    }
    if (farmIds && farmIds.length === 0) return [];

    const rows = await this.fetchByFarmIdsOmittingMissing<Record<string, unknown>>(
      FIELD_SELECT,
      farmIds,
      (select, ids, from, to) => {
        let query = this.db
          .from('farm_fields')
          .select(select)
          .order('created_at', { ascending: false })
          .range(from, to);
        if (ids) query = query.in('farm_id', ids);
        return query;
      },
    );

    const fields = await this.withEnteredBy(rows.map((row) => this.mapField(row)));
    return isDmrvViewer(user.role) ? fields.map((field) => toDmrvViewerField(field)) : fields;
  }

  async getField(user: AuthenticatedUser, id: string): Promise<FarmFieldRecord> {
    this.assertAccess(user);
    const data = await selectOmittingMissing<Record<string, unknown>>(
      FIELD_SELECT,
      (select) => this.db.from('farm_fields').select(select).eq('id', id).maybeSingle(),
    );
    if (!data) throw new NotFoundException('Field not found');
    const field = this.mapField(data);
    await this.getFarm(user, field.farm_id);
    return isDmrvViewer(user.role) ? toDmrvViewerField(field) : field;
  }

  private async assertFieldAreaCap(
    farm: Farmer,
    nextArea: number,
    excludeFieldId?: string,
  ) {
    const cap = Number(farm.total_land_size ?? 0);
    if (!cap || cap <= 0) {
      throw new BadRequestException(
        'Set the farmer cultivated land before adding fields.',
      );
    }

    const { data, error } = await this.db
      .from('farm_fields')
      .select('id, calculated_area, status')
      .eq('farm_id', farm.id)
      .eq('status', 'active');

    if (error) throw new BadRequestException(error.message);

    const existing = (data ?? []).reduce((sum, row) => {
      if (excludeFieldId && row.id === excludeFieldId) return sum;
      return sum + Number(row.calculated_area ?? 0);
    }, 0);

    if (existing + nextArea > cap + 0.0001) {
      const remaining = Math.max(cap - existing, 0);
      throw new BadRequestException(
        `Field area cannot exceed cultivated land (${cap} acres). ${remaining} acres remaining.`,
      );
    }
  }

  private assertFieldCropDates(
    sowingDate?: string | null,
    harvestDate?: string | null,
  ) {
    const sowing = String(sowingDate || '').trim();
    const harvest = String(harvestDate || '').trim();
    if (!sowing || !harvest) {
      throw new BadRequestException(
        'Sowing date and harvest date are required.',
      );
    }
    if (harvest <= sowing) {
      throw new BadRequestException(
        'Harvest date must be after the sowing date.',
      );
    }
  }

  async createField(
    user: AuthenticatedUser,
    payload: FarmFieldUpsertPayload,
  ): Promise<FarmFieldRecord> {
    this.assertMobile(user);
    const farm = await this.getFarm(user, payload.farm_id);
    const area = Number(payload.calculated_area ?? 0);
    if (!area || area <= 0) {
      throw new BadRequestException('Plot area (acres) is required.');
    }
    this.assertFieldCropDates(payload.sowing_date, payload.harvest_date);
    await this.assertFieldAreaCap(farm, area);

    const insert = {
      id: payload.id,
      farm_id: payload.farm_id,
      field_code: payload.field_code || `FLD-${Date.now().toString(36).toUpperCase()}`,
      ownership_type: payload.ownership_type || 'Owned',
      land_reference: payload.land_reference || null,
      lease_start: payload.lease_start || null,
      lease_end: payload.lease_end || null,
      status: payload.status || 'active',
      latitude: payload.latitude ?? null,
      longitude: payload.longitude ?? null,
      boundary_geojson: payload.boundary_geojson ?? null,
      calculated_area: area,
      water_source: payload.water_source || null,
      photos: payload.photos ?? [],
      notes: payload.notes || null,
      crop_name: payload.crop_name || null,
      season: payload.season || null,
      sowing_date: payload.sowing_date || null,
      harvest_date: payload.harvest_date || null,
      crop_photos: payload.crop_photos ?? [],
      created_by: user.id,
      ...(clientCreatedAt(payload.created_at) ? { created_at: clientCreatedAt(payload.created_at) } : {}),
    };

    const data = await selectOmittingMissing<Record<string, unknown>>(
      FIELD_SELECT,
      (select) => this.db.from('farm_fields').insert(insert).select(select).single(),
    );
    if (!data) throw new BadRequestException('Field could not be saved.');
    return this.mapField(data);
  }

  async updateField(
    user: AuthenticatedUser,
    id: string,
    payload: Partial<FarmFieldUpsertPayload>,
  ): Promise<FarmFieldRecord> {
    this.assertMobile(user);
    const existing = await this.getField(user, id);
    const farm = await this.getFarm(user, existing.farm_id);
    const nextArea = Number(
      payload.calculated_area ?? existing.calculated_area ?? 0,
    );
    if (nextArea > 0) {
      await this.assertFieldAreaCap(farm, nextArea, id);
    }
    this.assertFieldCropDates(
      payload.sowing_date !== undefined ? payload.sowing_date : existing.sowing_date,
      payload.harvest_date !== undefined ? payload.harvest_date : existing.harvest_date,
    );

    const patch: Record<string, unknown> = {};
    const keys: Array<keyof FarmFieldUpsertPayload> = [
      'ownership_type',
      'land_reference',
      'lease_start',
      'lease_end',
      'status',
      'latitude',
      'longitude',
      'boundary_geojson',
      'calculated_area',
      'water_source',
      'photos',
      'notes',
      'crop_name',
      'season',
      'sowing_date',
      'harvest_date',
      'crop_photos',
    ];
    for (const key of keys) {
      if (payload[key] !== undefined) patch[key] = payload[key];
    }

    const { data: current, error: readError } = await this.db
      .from('farm_fields')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw new BadRequestException(readError.message);
    const history = historyForPatch(
      (current as Record<string, unknown> | null) ?? null,
      patch,
      user.id,
    );
    if (history) patch.edit_history = history;

    const data = await selectOmittingMissing<Record<string, unknown>>(
      FIELD_SELECT,
      (select) =>
        writeKeepingEnteredValues(patch, (body) =>
          this.db.from('farm_fields').update(body).eq('id', id).select(select).single(),
        ),
    );
    if (!data) throw new BadRequestException('Field could not be saved.');
    return this.mapField(data);
  }

  // ---------------------------------------------------------------------------
  // Consents
  // ---------------------------------------------------------------------------

  async listConsents(
    user: AuthenticatedUser,
    farmId?: string,
  ): Promise<FarmerConsentRecord[]> {
    this.assertAccess(user);
    // Consent forms are personal documents; dMRV viewers do not see them.
    if (isDmrvViewer(user.role)) return [];
    if (farmId) await this.getFarm(user, farmId);
    const farmIds = farmId ? [farmId] : await this.visibleFarmIds(user);
    if (farmIds && farmIds.length === 0) return [];

    const rows = await this.fetchByFarmIdsOmittingMissing<Record<string, unknown>>(
      CONSENT_SELECT,
      farmIds,
      (select, ids, from, to) => {
        let query = this.db
          .from('farmer_consents')
          .select(select)
          .order('consent_date', { ascending: false })
          .range(from, to);
        if (ids) query = query.in('farm_id', ids);
        return query;
      },
    );

    return this.withEnteredBy(rows.map((row) => this.mapConsent(row)));
  }

  async createConsent(
    user: AuthenticatedUser,
    payload: FarmerConsentUpsertPayload,
  ): Promise<FarmerConsentRecord> {
    this.assertMobile(user);
    await this.getFarm(user, payload.farm_id);
    const dates = resolveConsentDates({
      signedDate: payload.consent_date,
      expiryDate: payload.valid_to,
      expiryYears: payload.expiry_years,
    });
    const fieldIds = (payload.farm_field_ids ?? [])
      .map((id) => String(id).trim())
      .filter(Boolean);

    const insert: Record<string, unknown> = {
      id: payload.id,
      farm_id: payload.farm_id,
      agreement_type: payload.agreement_type || 'Farmer consent',
      consent_status: payload.consent_status || 'active',
      consent_date: dates.consentDate,
      valid_from: payload.valid_from || dates.consentDate,
      valid_to: dates.validTo,
      farm_field_ids: fieldIds,
      agreement_reference: payload.agreement_reference || null,
      photos: payload.photos ?? [],
      photo_captures: payload.photo_captures ?? [],
      evidence_notes: payload.evidence_notes || null,
      created_by: user.id,
      ...(clientCreatedAt(payload.created_at) ? { created_at: clientCreatedAt(payload.created_at) } : {}),
    };

    const data = await this.insertConsent(insert);
    if (!data) throw new BadRequestException('Consent could not be saved.');
    return this.mapConsent(data);
  }

  /** Selected plots are optional. A database that has not added that column still saves the farmer. */
  private async insertConsent(
    insert: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    try {
      return await selectOmittingMissing<Record<string, unknown>>(
        CONSENT_SELECT,
        (select) => this.db.from('farmer_consents').insert(insert).select(select).single(),
      );
    } catch (err) {
      const message =
        err instanceof BadRequestException
          ? JSON.stringify(err.getResponse())
          : err instanceof Error
            ? err.message
            : '';
      if (columnMissingFrom(message) !== 'farm_field_ids') throw err;
      const { farm_field_ids: _dropped, ...withoutFields } = insert;
      return selectOmittingMissing<Record<string, unknown>>(
        CONSENT_SELECT,
        (select) =>
          this.db.from('farmer_consents').insert(withoutFields).select(select).single(),
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Soil tests
  // ---------------------------------------------------------------------------

  async getSoilFormOptions(user: AuthenticatedUser): Promise<SoilTestFormOptions> {
    this.assertAccess(user);
    if (isDmrvViewer(user.role)) {
      throw new ForbiddenException('dMRV viewers cannot record soil samples.');
    }
    const farmIds = await this.visibleFarmIds(user);
    const farms = await this.fetchByFarmIds<{
      id: string;
      farmer_name: string | null;
      village: string | null;
    }>(farmIds, (ids, from, to) => {
      let query = this.db
        .from('farms')
        .select('id, farmer_name, village')
        .order('farmer_name', { ascending: true })
        .range(from, to);
      if (ids) query = query.in('id', ids);
      return query;
    });

    const supervisors = await this.supervisorsForUser(user);

    return {
      farms: (farms ?? []).map((farm) => ({
        id: farm.id as string,
        farmer_name: (farm.farmer_name as string | null)?.trim() || 'Unnamed farmer',
        village: (farm.village as string | null) ?? null,
      })),
      supervisors,
    };
  }

  private async supervisorsForUser(
    user: AuthenticatedUser,
  ): Promise<Array<{ id: string; full_name: string }>> {
    if (user.role === 'supervisor') {
      const { data, error } = await this.db
        .from('users')
        .select('id, full_name')
        .eq('id', user.id)
        .maybeSingle();
      if (error) throw new BadRequestException(error.message);
      return data
        ? [{ id: data.id, full_name: data.full_name?.trim() || 'Supervisor' }]
        : [];
    }

    if (this.canViewAll(user) || user.role === 'admin' || user.role === 'manager') {
      const rows = await fetchAllPages<Record<string, unknown>>((from, to) =>
        this.db
          .from('users')
          .select('id, full_name')
          .eq('role', 'supervisor')
          .order('full_name', { ascending: true })
          .range(from, to),
      );
      return rows.map((row) => ({
        id: row.id as string,
        full_name: ((row.full_name as string | null)?.trim() || 'Unnamed supervisor'),
      }));
    }

    const zoneIds = await this.zoneIdsForClimapreneur(user.id);
    if (zoneIds.length === 0) return [];

    const { data: supervisorLinks, error: sError } = await this.db
      .from('zone_supervisors')
      .select('supervisor_id')
      .in('zone_id', zoneIds);
    if (sError) throw new BadRequestException(sError.message);

    const supervisorIds = [
      ...new Set((supervisorLinks ?? []).map((row) => row.supervisor_id as string)),
    ];
    if (supervisorIds.length === 0) return [];

    const { data: users, error: uError } = await this.db
      .from('users')
      .select('id, full_name')
      .in('id', supervisorIds)
      .order('full_name', { ascending: true });
    if (uError) throw new BadRequestException(uError.message);

    return (users ?? []).map((row) => ({
      id: row.id,
      full_name: row.full_name?.trim() || 'Unnamed supervisor',
    }));
  }

  async listSoilTests(
    user: AuthenticatedUser,
    options?: { farmId?: string; inbox?: boolean; farmIds?: string[] },
  ): Promise<SoilTestRecord[]> {
    if (options?.farmIds && options.farmIds.length === 0) return [];
    this.assertAccess(user);
    if (options?.farmId) await this.getFarm(user, options.farmId);

    // A farmer or farm page asks for one farmer. Return only that farmer's
    // samples. Samples the viewer collected or received for other farmers
    // stay on the network list, not on every farmer page.
    if (options?.farmId) {
      const farmId = options.farmId;
      const rows = await fetchAllPagesOmittingMissing<Record<string, unknown>>(
        SOIL_TEST_SELECT,
        (select, from, to) =>
          this.db
            .from('soil_tests')
            .select(select)
            .eq('farm_id', farmId)
            .order('sample_date', { ascending: false })
            .range(from, to),
      );
      return this.presentSoilTests(user, rows);
    }

    const farmIds = await this.visibleFarmIds(user);
    const collectorIds =
      user.role === 'supervisor' ? await this.supervisedCollectorIds(user.id) : [];

    let soilSelect = SOIL_TEST_SELECT;
    const load = (chunk: string[] | null) =>
      fetchAllPagesOmittingMissing<Record<string, unknown>>(soilSelect, (select, from, to) => {
        soilSelect = select;
        let query = this.db
          .from('soil_tests')
          .select(select)
          .order('sample_date', { ascending: false })
          .range(from, to);

        if (options?.inbox && user.role === 'supervisor') {
          query = query.eq('submitted_to_supervisor_id', user.id);
        } else if (farmIds) {
          const filters = [
            `created_by.eq.${user.id}`,
            `submitted_to_supervisor_id.eq.${user.id}`,
          ];
          if (chunk && chunk.length > 0) {
            filters.push(`farm_id.in.(${chunk.join(',')})`);
          }
          if (collectorIds.length > 0) {
            filters.push(`collected_by.in.(${collectorIds.join(',')})`);
          }
          query = query.or(filters.join(','));
        }
        if (options?.farmIds) query = query.in('farm_id', options.farmIds);

        return query;
      });

    const rows =
      options?.inbox && user.role === 'supervisor'
        ? await load(null)
        : await this.rowsForFarmChunks(farmIds, load);

    return this.presentSoilTests(user, rows);
  }

  /** Reviewers see the sample and its status. Dig-site GPS and field photos stay off. */
  private presentSoilTests(
    user: AuthenticatedUser,
    rows: Record<string, unknown>[],
  ): Promise<SoilTestRecord[]> {
    return this.withEnteredBy(rows.map((row) => this.mapSoilTest(row))).then((tests) =>
      isDmrvViewer(user.role) ? tests.map((test) => this.withoutDigSites(test)) : tests,
    );
  }

  private withoutDigSites(test: SoilTestRecord): SoilTestRecord {
    return {
      ...test,
      sample_lat: null,
      sample_lng: null,
      sample_photo_url: null,
      sample_sites: [],
      info_sheet_photo_url: null,
      info_sheet_lat: null,
      info_sheet_lng: null,
      receive_photo_url: null,
    };
  }

  /** One query when every farm is visible; otherwise one query per farm-id group, without duplicates. */
  private async rowsForFarmChunks<T extends { id?: unknown }>(
    farmIds: string[] | null,
    load: (chunk: string[] | null) => Promise<T[]>,
  ): Promise<T[]> {
    if (!farmIds || farmIds.length === 0) return load(null);
    const seen = new Set<string>();
    const rows: T[] = [];
    for (const chunk of this.chunkIds(farmIds)) {
      for (const row of await load(chunk)) {
        const id = String(row.id ?? '');
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        rows.push(row);
      }
    }
    return rows;
  }

  async getSoilTest(user: AuthenticatedUser, id: string): Promise<SoilTestRecord> {
    this.assertAccess(user);
    const data = await selectOmittingMissing<Record<string, unknown>>(
      SOIL_TEST_SELECT,
      (select) => this.db.from('soil_tests').select(select).eq('id', id).maybeSingle(),
    );
    if (!data) throw new NotFoundException('Soil sample not found');
    const test = this.mapSoilTest(data);
    if (!(await this.supervisesSample(user, test))) {
      await this.getFarm(user, test.farm_id);
    }
    return isDmrvViewer(user.role) ? this.withoutDigSites(test) : test;
  }

  /** Zones a climapreneur reaches through a cluster, plus leftover kiln links. */
  private async zoneIdsForClimapreneur(climapreneurId: string): Promise<string[]> {
    const { data: clusterLinks, error: clusterError } = await this.db
      .from('cluster_climapreneurs')
      .select('cluster_id')
      .eq('climapreneur_id', climapreneurId);
    if (clusterError) throw new BadRequestException(clusterError.message);
    const clusterIds = [
      ...new Set(
        (clusterLinks ?? [])
          .map((row) => row.cluster_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const zoneIds = new Set<string>();
    if (clusterIds.length > 0) {
      const { data: zoneLinks, error: zoneError } = await this.db
        .from('zone_clusters')
        .select('zone_id')
        .in('cluster_id', clusterIds);
      if (zoneError) throw new BadRequestException(zoneError.message);
      for (const row of zoneLinks ?? []) {
        if (row.zone_id) zoneIds.add(row.zone_id as string);
      }
    }

    const { data: kontikkiLinks, error: kontikkiError } = await this.db
      .from('kontikki_operators')
      .select('kontikki_id')
      .eq('operator_id', climapreneurId);
    if (kontikkiError) throw new BadRequestException(kontikkiError.message);
    const kontikkiIds = (kontikkiLinks ?? []).map((row) => row.kontikki_id as string);
    if (kontikkiIds.length > 0) {
      const { data: kontikkis, error: kError } = await this.db
        .from('kontikkis')
        .select('zone_id')
        .in('id', kontikkiIds);
      if (kError) throw new BadRequestException(kError.message);
      for (const row of kontikkis ?? []) {
        if (row.zone_id) zoneIds.add(row.zone_id as string);
      }
    }

    return [...zoneIds];
  }

  /** Climapreneurs on clusters in zones this supervisor oversees. */
  private async supervisedCollectorIds(supervisorId: string): Promise<string[]> {
    const { data: zoneLinks, error: pError } = await this.db
      .from('zone_supervisors')
      .select('zone_id')
      .eq('supervisor_id', supervisorId);
    if (pError) throw new BadRequestException(pError.message);
    const zoneIds = (zoneLinks ?? []).map(
      (row) => row.zone_id as string,
    );
    if (zoneIds.length === 0) return [];

    const collectorIds = new Set<string>();

    const { data: clusterLinks, error: clusterError } = await this.db
      .from('zone_clusters')
      .select('cluster_id')
      .in('zone_id', zoneIds);
    if (clusterError) throw new BadRequestException(clusterError.message);
    const clusterIds = [
      ...new Set(
        (clusterLinks ?? [])
          .map((row) => row.cluster_id as string | null)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (clusterIds.length > 0) {
      const { data: climapreneurs, error: climapreneurError } = await this.db
        .from('cluster_climapreneurs')
        .select('climapreneur_id')
        .in('cluster_id', clusterIds);
      if (climapreneurError) throw new BadRequestException(climapreneurError.message);
      for (const row of climapreneurs ?? []) {
        const id = row.climapreneur_id as string | null;
        if (id && id !== supervisorId) collectorIds.add(id);
      }
    }

    const { data: kontikkis, error: kError } = await this.db
      .from('kontikkis')
      .select('id')
      .in('zone_id', zoneIds);
    if (kError) throw new BadRequestException(kError.message);
    const kontikkiIds = (kontikkis ?? []).map((row) => row.id as string);
    if (kontikkiIds.length > 0) {
      const { data: operators, error: oError } = await this.db
        .from('kontikki_operators')
        .select('operator_id')
        .in('kontikki_id', kontikkiIds);
      if (oError) throw new BadRequestException(oError.message);
      for (const row of operators ?? []) {
        const id = row.operator_id as string | null;
        if (id && id !== supervisorId) collectorIds.add(id);
      }
    }

    return [...collectorIds];
  }

  private async supervisesSample(
    user: AuthenticatedUser,
    test: SoilTestRecord,
  ): Promise<boolean> {
    if (user.role !== 'supervisor') return false;
    if (test.submitted_to_supervisor_id === user.id) return true;
    if (!test.collected_by) return false;
    const collectors = await this.supervisedCollectorIds(user.id);
    return collectors.includes(test.collected_by);
  }

  /**
   * Dig-point photos must sit inside a selected farm. The mixed sample photo
   * and the info sheet may be taken outside the farm; their GPS is still required.
   */
  private async assertSampleInsideFarms(payload: SoilTestUpsertPayload) {
    const { data: fields, error } = await this.db
      .from('farm_fields')
      .select('id, farm_id, field_code, status, boundary_geojson')
      .in('id', payload.field_ids);
    if (error) throw new BadRequestException(error.message);

    const rows = fields ?? [];
    if (rows.length !== new Set(payload.field_ids).size) {
      throw new BadRequestException('One of the selected farms was not found.');
    }
    for (const field of rows) {
      if (field.farm_id !== payload.farm_id) {
        throw new BadRequestException('Selected farms must belong to this farmer.');
      }
      if (!hasMappedBoundary(field.boundary_geojson)) {
        throw new BadRequestException(
          `Farm ${field.field_code || field.id} has no mapped boundary. Map it before soil sampling.`,
        );
      }
    }

    const points = parseSoilSampleSites(payload.sample_sites).map((site) => ({
      name: site.name,
      latitude: site.latitude,
      longitude: site.longitude,
    }));
    if (payload.sample_photo_url && (payload.sample_lat == null || payload.sample_lng == null)) {
      throw new BadRequestException('Mixed sample photo has no GPS location.');
    }
    for (const point of points) {
      if (point.latitude == null || point.longitude == null) {
        throw new BadRequestException(`${point.name} has no GPS location.`);
      }
      const inside = farmContainingPoint(
        { latitude: point.latitude, longitude: point.longitude },
        rows,
      );
      if (!inside) {
        throw new BadRequestException(
          `${point.name} is not inside the selected farm of this farmer.`,
        );
      }
    }
  }

  private async nextSoilSampleCode(
    user: AuthenticatedUser,
    farmId: string,
    sampleDate: string,
  ): Promise<string> {
    const [{ data: profile }, { data: farm }] = await Promise.all([
      this.db.from('users').select('collector_code').eq('id', user.id).maybeSingle(),
      this.db.from('farms').select('village').eq('id', farmId).maybeSingle(),
    ]);
    const collectorCode = (profile?.collector_code as string | null) || 'C0';
    const { data: existing, error } = await this.db
      .from('soil_tests')
      .select('sample_code')
      .eq('collected_by', user.id)
      .eq('sample_date', sampleDate)
      .not('sample_code', 'is', null);
    if (error) throw new BadRequestException(error.message);
    const highest = Math.max(
      0,
      ...(existing ?? []).map(
        (row) => soilSampleCodeSerial(row.sample_code, sampleDate, collectorCode) ?? 0,
      ),
    );
    return formatSoilSampleCode({
      village: (farm?.village as string | null) ?? null,
      sampleDate,
      collectorCode,
      serial: highest + 1,
    });
  }

  async createSoilTest(
    user: AuthenticatedUser,
    payload: SoilTestUpsertPayload,
  ): Promise<SoilTestRecord> {
    this.assertMobile(user);
    await this.getFarm(user, payload.farm_id);
    if (!payload.field_ids?.length) {
      throw new BadRequestException('Select at least one field for the soil sample.');
    }

    const sampleCode = payload.sample_code?.trim().toUpperCase() || null;
    if (sampleCode) {
      const { data: duplicate } = await this.db
        .from('soil_tests')
        .select('id, created_by')
        .eq('sample_code', sampleCode)
        .maybeSingle();
      if (duplicate) {
        // A retried upload of a sample that already reached the server.
        if (duplicate.created_by === user.id) {
          return this.getSoilTest(user, duplicate.id as string);
        }
        throw new BadRequestException(`Sample number ${sampleCode} is already in use.`);
      }
    }

    await this.assertSampleInsideFarms(payload);

    const isSupervisor = user.role === 'supervisor' || this.canViewAll(user);
    const requestedStatus = payload.status?.trim();
    // Only a supervisor can skip pickup; a climapreneur's sample always waits.
    const status = isSupervisor
      ? requestedStatus || 'accepted'
      : requestedStatus === 'submitted'
        ? 'submitted'
        : 'collected';
    const sampleDate =
      payload.sample_date || new Date().toISOString().slice(0, 10);
    const supervisorId = isSupervisor
      ? payload.submitted_to_supervisor_id || user.id
      : payload.submitted_to_supervisor_id || null;

    if (status === 'submitted' && !supervisorId) {
      throw new BadRequestException('Select the supervisor to submit this sample to.');
    }

    const insert = {
      id: payload.id,
      sample_code:
        sampleCode || (await this.nextSoilSampleCode(user, payload.farm_id, sampleDate)),
      farm_id: payload.farm_id,
      sample_date: sampleDate,
      sample_lat: payload.sample_lat ?? null,
      sample_lng: payload.sample_lng ?? null,
      sample_photo_url: payload.sample_photo_url || null,
      sample_sites: parseSoilSampleSites(payload.sample_sites),
      info_sheet_photo_url: payload.info_sheet_photo_url || null,
      info_sheet_lat: payload.info_sheet_lat ?? null,
      info_sheet_lng: payload.info_sheet_lng ?? null,
      last_crop: payload.last_crop?.trim() || null,
      next_crop: payload.next_crop?.trim() || null,
      submitted_to_supervisor_id: supervisorId,
      collected_by: user.id,
      collected_by_role: user.role,
      status,
      received_at:
        status === 'accepted' || status === 'received' || status === 'stored'
          ? new Date().toISOString()
          : null,
      received_by:
        status === 'accepted' || status === 'received' || status === 'stored'
          ? user.id
          : null,
      created_by: user.id,
      ...(clientCreatedAt(payload.created_at) ? { created_at: clientCreatedAt(payload.created_at) } : {}),
    };

    const { data, error } = await this.db
      .from('soil_tests')
      .insert(insert)
      .select('id')
      .single();

    if (error) throw new BadRequestException(error.message);

    const links = payload.field_ids.map((fieldId) => ({
      soil_test_id: data.id,
      farm_field_id: fieldId,
    }));
    const { error: linkError } = await this.db
      .from('soil_test_fields')
      .insert(links);
    if (linkError) throw new BadRequestException(linkError.message);

    return this.getSoilTest(user, data.id);
  }

  async updateSoilTest(
    user: AuthenticatedUser,
    id: string,
    payload: Partial<SoilTestUpsertPayload>,
  ): Promise<SoilTestRecord> {
    this.assertMobile(user);
    const existing = await this.getSoilTest(user, id);
    if (payload.farm_id && payload.farm_id !== existing.farm_id) {
      await this.getFarm(user, payload.farm_id);
    }

    const patch: Record<string, unknown> = {};
    if (payload.sample_date !== undefined) patch.sample_date = payload.sample_date;
    if (payload.sample_lat !== undefined) patch.sample_lat = payload.sample_lat;
    if (payload.sample_lng !== undefined) patch.sample_lng = payload.sample_lng;
    if (payload.sample_photo_url !== undefined) {
      patch.sample_photo_url = payload.sample_photo_url || null;
    }
    if (payload.sample_sites !== undefined) {
      patch.sample_sites = parseSoilSampleSites(payload.sample_sites);
    }
    if (payload.info_sheet_photo_url !== undefined) {
      patch.info_sheet_photo_url = payload.info_sheet_photo_url || null;
    }
    if (payload.info_sheet_lat !== undefined) patch.info_sheet_lat = payload.info_sheet_lat;
    if (payload.info_sheet_lng !== undefined) patch.info_sheet_lng = payload.info_sheet_lng;
    if (payload.last_crop !== undefined) patch.last_crop = payload.last_crop?.trim() || null;
    if (payload.next_crop !== undefined) patch.next_crop = payload.next_crop?.trim() || null;
    if (payload.farm_id !== undefined) patch.farm_id = payload.farm_id;

    let extraPrevious: Record<string, unknown> | undefined;
    if (payload.field_ids) {
      const { data: links, error: linkReadError } = await this.db
        .from('soil_test_fields')
        .select('farm_field_id')
        .eq('soil_test_id', id);
      if (linkReadError) throw new BadRequestException(linkReadError.message);
      const before = (links ?? [])
        .map((row) => String(row.farm_field_id))
        .sort();
      const after = [...payload.field_ids].sort();
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        extraPrevious = { field_ids: before };
      }
    }

    if (Object.keys(patch).length > 0 || extraPrevious) {
      patch.updated_at = new Date().toISOString();
      await this.applySoilPatch(id, patch, user.id, extraPrevious);
    }

    if (extraPrevious && payload.field_ids) {
      const { error: deleteError } = await this.db
        .from('soil_test_fields')
        .delete()
        .eq('soil_test_id', id);
      if (deleteError) throw new BadRequestException(deleteError.message);
      if (payload.field_ids.length > 0) {
        const { error: insertError } = await this.db.from('soil_test_fields').insert(
          payload.field_ids.map((fieldId) => ({
            soil_test_id: id,
            farm_field_id: fieldId,
          })),
        );
        if (insertError) throw new BadRequestException(insertError.message);
      }
    }

    return this.getSoilTest(user, id);
  }

  async submitSoilTest(
    user: AuthenticatedUser,
    id: string,
    supervisorId: string,
  ): Promise<SoilTestRecord> {
    this.assertMobile(user);
    if (!supervisorId) {
      throw new BadRequestException('Select the supervisor to submit this sample to.');
    }

    const existing = await this.getSoilTest(user, id);
    if (existing.created_by && existing.created_by !== user.id && !this.canViewAll(user)) {
      throw new ForbiddenException('Only the collector can submit this sample.');
    }

    await this.applySoilPatch(
      id,
      {
        submitted_to_supervisor_id: supervisorId,
        status: 'submitted',
      },
      user.id,
    );
    return this.getSoilTest(user, id);
  }

  async reviewSoilTest(
    user: AuthenticatedUser,
    id: string,
    decision: 'accept' | 'reject' | 'store',
    receivePhotoUrl?: string | null,
  ): Promise<SoilTestRecord> {
    this.assertAccess(user);
    if (user.role !== 'supervisor' && !this.canViewAll(user)) {
      throw new ForbiddenException('Only supervisors can review samples.');
    }

    const existing = await this.getSoilTest(user, id);
    if (
      existing.submitted_to_supervisor_id &&
      existing.submitted_to_supervisor_id !== user.id &&
      !this.canViewAll(user)
    ) {
      throw new ForbiddenException('This sample was submitted to another supervisor.');
    }

    const status =
      decision === 'accept' ? 'accepted' : decision === 'reject' ? 'rejected' : 'stored';

    await this.applySoilPatch(
      id,
      {
        status: existing.status === 'reported' ? existing.status : status,
        submitted_to_supervisor_id: existing.submitted_to_supervisor_id || user.id,
        received_at: new Date().toISOString(),
        received_by: user.id,
        receive_photo_url: receivePhotoUrl || existing.receive_photo_url || null,
      },
      user.id,
    );
    return this.getSoilTest(user, id);
  }

  async receiveSoilTest(
    user: AuthenticatedUser,
    id: string,
  ): Promise<SoilTestRecord> {
    this.assertAccess(user);
    if (user.role !== 'supervisor' && !this.canViewAll(user)) {
      throw new ForbiddenException('Only supervisors can mark samples received.');
    }

    const existing = await this.getSoilTest(user, id);
    if (
      existing.submitted_to_supervisor_id &&
      existing.submitted_to_supervisor_id !== user.id &&
      !this.canViewAll(user)
    ) {
      throw new ForbiddenException('This sample was submitted to another supervisor.');
    }

    await this.applySoilPatch(
      id,
      {
        status: existing.status === 'reported' ? existing.status : 'accepted',
        received_at: new Date().toISOString(),
        received_by: user.id,
      },
      user.id,
    );
    return this.getSoilTest(user, id);
  }

  async attachSoilReport(
    user: AuthenticatedUser,
    id: string,
    payload: SoilTestReportPayload,
  ): Promise<SoilTestRecord> {
    this.assertAccess(user);
    if (!canAccessWebPortal(user.role) || isDmrvViewer(user.role)) {
      throw new ForbiddenException('Soil reports are uploaded in the admin portal.');
    }
    if (!payload.document_url) {
      throw new BadRequestException('Upload a soil report PDF.');
    }

    const test = await this.getSoilTest(user, id);

    const { error: reportError } = await this.db.from('soil_reports').insert({
      farm_id: test.farm_id,
      soil_test_id: test.id,
      report_date: payload.report_date || new Date().toISOString().slice(0, 10),
      source: payload.source || 'Lab report',
      results_summary: payload.results_summary || null,
      document_url: payload.document_url,
      created_by: user.id,
    });
    if (reportError) throw new BadRequestException(reportError.message);

    await this.applySoilPatch(
      id,
      {
        status: 'reported',
        received_at: test.received_at || new Date().toISOString(),
        received_by: test.received_by || user.id,
      },
      user.id,
    );

    return this.getSoilTest(user, id);
  }

  private async applySoilPatch(
    id: string,
    patch: Record<string, unknown>,
    userId: string,
    extraPrevious?: Record<string, unknown>,
  ) {
    const { data: current, error: readError } = await this.db
      .from('soil_tests')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw new BadRequestException(readError.message);
    const next = { ...patch };
    const history = historyForPatch(
      (current as Record<string, unknown> | null) ?? null,
      next,
      userId,
      extraPrevious,
    );
    if (history) next.edit_history = history;
    const { error } = await writeKeepingEnteredValues(next, (body) =>
      this.db.from('soil_tests').update(body).eq('id', id),
    );
    if (error) throw new BadRequestException(error.message);
  }
}
