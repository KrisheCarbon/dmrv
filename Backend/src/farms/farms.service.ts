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
  canAccessNetwork,
  canAccessWebPortal,
  clientCreatedAt,
  consentMarkTone,
  isDmrvViewer,
  toDmrvViewerFarm,
  normalizeIndianMobile,
  pyrolysisProtocolForRegistry,
  type FarmUpsertPayload,
  type Farmer,
  type PagedResult,
} from '@krishecarbon/shared';
import { namesById } from '../common/entry-person';
import { DATABASE_CLIENT } from '../database/database.module';
import { columnMissingFrom, omitListedColumn } from '../database/missing-column';
import { fetchAllPages } from '../database/fetch-all-pages';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  assignedFieldClusterIds,
  farmVisibilityFilter,
  seesEveryFarm,
} from './farm-visibility';
import { historyForPatch, writeKeepingEnteredValues } from './edit-history';

const FARM_SELECT = '*, cluster:clusters(id, name)';

/** Portal list. Reads farmer_list_rows, not every plot and sample. */
const FARM_LIST_SELECT = `
  id,
  farmer_name,
  mobile_number,
  address,
  village,
  mandal,
  district,
  state,
  total_land_size,
  farmer_photo_url,
  created_at,
  created_by,
  cluster_id,
  cluster_name,
  profile_complete,
  farm_count,
  active_farm_count,
  farm_onboarded_at,
  farm_acres,
  sample_tone,
  latest_sample_status,
  has_report,
  has_biomass
`;

const PAGE_SIZES = [10, 25, 50, 100];

/** Portal column → farms column it sorts on. */
const FARM_SORT_COLUMNS: Record<string, string> = {
  name: 'farmer_name',
  mobile: 'mobile_number',
  village: 'village',
  state: 'state',
  farmerOnboarded: 'created_at',
  totalAcres: 'total_land_size',
};

export type FarmFilterKey = 'name' | 'mobile' | 'location' | 'state';

/**
 * Which records a farmer must have. `farmer` means the person only, with no farm.
 * `biomass_pending` means they have a farm and no biomass collection yet.
 */
const RECORD_FILTERS = ['farmer', 'farms', 'samples', 'reports', 'biomass_pending'] as const;
export type FarmerRecordFilter = (typeof RECORD_FILTERS)[number];

export function parseFarmerRecordFilter(raw: string | undefined): FarmerRecordFilter[] {
  const selected = new Set<FarmerRecordFilter>();
  for (const part of (raw ?? '').split(',')) {
    const key = part.trim();
    if ((RECORD_FILTERS as readonly string[]).includes(key)) {
      selected.add(key as FarmerRecordFilter);
    }
  }
  // "Farmers only" cannot be combined with having a farm, sample, or report.
  if (selected.has('farmer')) return ['farmer'];
  return [...selected];
}

type FarmerListRow = Farmer & {
  cluster_id?: string | null;
  cluster_name?: string | null;
  profile_complete?: boolean;
  farm_count?: number;
  active_farm_count?: number;
  farm_onboarded_at?: string | null;
  farm_acres?: number | string | null;
  sample_tone?: string;
  latest_sample_status?: string | null;
  has_report?: boolean;
  has_biomass?: boolean;
  consent_tone?: string;
};

const FARM_FILTER_COLUMNS: Record<FarmFilterKey, string> = {
  name: 'farmer_name',
  mobile: 'mobile_number',
  location: 'village',
  state: 'state',
};

@Injectable()
export class FarmsService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  async findAll(user: AuthenticatedUser): Promise<Farmer[]> {
    if (isDmrvViewer(user.role)) {
      const rows = await fetchAllPages<Farmer>((from, to) =>
        this.db
          .from('farms')
          .select(FARM_SELECT)
          .order('created_at', { ascending: false })
          .range(from, to),
      );
      return this.withEntryDetails(
        rows.map((row) => toDmrvViewerFarm(this.withCluster(row))),
      );
    }

    const seeAll = seesEveryFarm(user.role);
    const visibility = seeAll
      ? ''
      : farmVisibilityFilter(
          user.id,
          await assignedFieldClusterIds(this.db, user),
        );

    const rows = await fetchAllPages<Farmer>((from, to) => {
      let query = this.db
        .from('farms')
        .select(FARM_SELECT)
        .order('created_at', { ascending: false })
        .range(from, to);

      if (!seeAll) {
        query = query.or(visibility);
      }

      return query;
    });

    return this.withEntryDetails(rows.map((row) => this.withCluster(row)));
  }

  /**
   * One page of farmers, searched and sorted on the server, so the portal
   * never loads every farmer at once.
   */
  async findPage(
    user: AuthenticatedUser,
    query: {
      page: number;
      pageSize: number;
      sort?: string;
      dir?: string;
      filters: Partial<Record<FarmFilterKey, string>>;
      selected?: Partial<Record<FarmFilterKey, string[]>>;
      record?: string;
    },
  ): Promise<PagedResult<Farmer>> {
    try {
      return await this.readFarmerPage(user, query, true);
    } catch (err) {
      const message =
        err instanceof BadRequestException
          ? JSON.stringify(err.getResponse())
          : err instanceof Error
            ? err.message
            : '';
      if (columnMissingFrom(message) !== 'has_biomass') throw err;
      return this.readFarmerPage(user, query, false);
    }
  }

  private async readFarmerPage(
    user: AuthenticatedUser,
    query: {
      page: number;
      pageSize: number;
      sort?: string;
      dir?: string;
      filters: Partial<Record<FarmFilterKey, string>>;
      selected?: Partial<Record<FarmFilterKey, string[]>>;
      record?: string;
    },
    biomassColumn: boolean,
  ): Promise<PagedResult<Farmer>> {
    const pageSize = PAGE_SIZES.includes(query.pageSize) ? query.pageSize : 10;
    const page = Math.max(1, Math.floor(query.page) || 1);
    const viewer = isDmrvViewer(user.role);
    const selected = query.selected ?? {};
    const hasSelected = (Object.keys(selected) as FarmFilterKey[]).some(
      (key) => Array.isArray(selected[key]),
    );
    if (hasSelected) {
      return this.readFarmerPageByValues(user, query, biomassColumn, page, pageSize, viewer);
    }
    // Viewers never see mobile numbers, so they cannot sort or search by them either.
    const sortKey = viewer && query.sort === 'mobile' ? '' : (query.sort ?? '');
    const sortColumn = FARM_SORT_COLUMNS[sortKey] ?? 'created_at';
    const ascending = query.dir === 'asc';
    const pendingBiomass = parseFarmerRecordFilter(query.record).includes('biomass_pending');
    const collectedFarmIds =
      !biomassColumn && pendingBiomass ? await this.collectedFarmIds() : undefined;

    let request = this.db
      .from('farmer_list_rows')
      .select(
        biomassColumn ? FARM_LIST_SELECT : omitListedColumn(FARM_LIST_SELECT, 'has_biomass'),
        { count: 'exact' },
      )
      .order(sortColumn, { ascending, nullsFirst: false })
      .order('id', { ascending: true })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (!viewer && !seesEveryFarm(user.role)) {
      request = request.or(
        farmVisibilityFilter(
          user.id,
          await assignedFieldClusterIds(this.db, user),
        ),
      );
    }

    request = this.applyRecordFilter(request, query.record, collectedFarmIds);

    for (const [key, raw] of Object.entries(query.filters)) {
      // Keep only characters that are safe inside a PostgREST filter.
      const term = String(raw ?? '').replace(/[^\p{L}\p{N} .@+-]/gu, '').trim();
      if (!term) continue;
      if (viewer && key === 'mobile') continue;
      if (key === 'location') {
        request = request.or(
          ['village', 'mandal', 'district', 'address']
            .map((column) => `${column}.ilike."*${term}*"`)
            .join(','),
        );
      } else {
        request = request.ilike(FARM_FILTER_COLUMNS[key as FarmFilterKey], `%${term}%`);
      }
    }

    const { data, error, count } = await request;
    if (error) throw new BadRequestException(error.message);
    const listed = await this.withConsentTones(
      await this.withBiomassMarks((data ?? []) as FarmerListRow[], collectedFarmIds),
    );
    const enriched = await this.withEntryDetails(listed);
    return {
      rows: enriched.map((row) => this.toListRow(row, viewer)),
      total: count ?? 0,
      page,
      pageSize,
    };
  }

  async filterValues(
    user: AuthenticatedUser,
    record?: string,
  ): Promise<Record<FarmFilterKey, string[]>> {
    const viewer = isDmrvViewer(user.role);
    const pendingBiomass = parseFarmerRecordFilter(record).includes('biomass_pending');
    const collectedFarmIds = pendingBiomass ? await this.collectedFarmIds() : undefined;
    const clusterIds =
      !viewer && !seesEveryFarm(user.role)
        ? await assignedFieldClusterIds(this.db, user)
        : [];
    const rows = await fetchAllPages<{
      farmer_name?: string | null;
      mobile_number?: string | null;
      village?: string | null;
      mandal?: string | null;
      district?: string | null;
      address?: string | null;
      state?: string | null;
    }>((from, to) => {
      let request = this.db
        .from('farmer_list_rows')
        .select('farmer_name, mobile_number, village, mandal, district, address, state')
        .order('id', { ascending: true })
        .range(from, to);
      if (!viewer && !seesEveryFarm(user.role)) {
        request = request.or(farmVisibilityFilter(user.id, clusterIds));
      }
      request = this.applyRecordFilter(request, record, collectedFarmIds);
      return request;
    });
    const unique = (values: string[]) =>
      [...new Set(values)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return {
      name: unique(rows.map((row) => row.farmer_name?.trim() || '—')),
      mobile: viewer ? [] : unique(rows.map((row) => row.mobile_number?.trim() || '—')),
      location: unique(rows.map((row) => locationLabel(row))),
      state: unique(rows.map((row) => row.state?.trim() || '—')),
    };
  }

  private async readFarmerPageByValues(
    user: AuthenticatedUser,
    query: {
      page: number;
      pageSize: number;
      sort?: string;
      dir?: string;
      filters: Partial<Record<FarmFilterKey, string>>;
      selected?: Partial<Record<FarmFilterKey, string[]>>;
      record?: string;
    },
    biomassColumn: boolean,
    page: number,
    pageSize: number,
    viewer: boolean,
  ): Promise<PagedResult<Farmer>> {
    const sortKey = viewer && query.sort === 'mobile' ? '' : (query.sort ?? '');
    const sortColumn = FARM_SORT_COLUMNS[sortKey] ?? 'created_at';
    const ascending = query.dir === 'asc';
    const pendingBiomass = parseFarmerRecordFilter(query.record).includes('biomass_pending');
    const collectedFarmIds =
      !biomassColumn && pendingBiomass ? await this.collectedFarmIds() : undefined;
    const clusterIds =
      !viewer && !seesEveryFarm(user.role)
        ? await assignedFieldClusterIds(this.db, user)
        : [];
    const data = await fetchAllPages<FarmerListRow>((from, to) => {
      let request = this.db
        .from('farmer_list_rows')
        .select(biomassColumn ? FARM_LIST_SELECT : omitListedColumn(FARM_LIST_SELECT, 'has_biomass'))
        .order(sortColumn, { ascending, nullsFirst: false })
        .order('id', { ascending: true })
        .range(from, to);
      if (!viewer && !seesEveryFarm(user.role)) {
        request = request.or(farmVisibilityFilter(user.id, clusterIds));
      }
      request = this.applyRecordFilter(request, query.record, collectedFarmIds);
      for (const [key, raw] of Object.entries(query.filters)) {
        const term = String(raw ?? '').replace(/[^\p{L}\p{N} .@+-]/gu, '').trim();
        if (!term) continue;
        if (viewer && key === 'mobile') continue;
        if (key === 'location') {
          request = request.or(
            ['village', 'mandal', 'district', 'address']
              .map((column) => `${column}.ilike."*${term}*"`)
              .join(','),
          );
        } else {
          request = request.ilike(FARM_FILTER_COLUMNS[key as FarmFilterKey], `%${term}%`);
        }
      }
      return request;
    });
    const selected = query.selected ?? {};
    const matched = data
      .map((row) => this.toListRow(row, viewer))
      .filter((row) => matchesSelected(row, selected, viewer));
    const start = (page - 1) * pageSize;
    const pageRows = matched.slice(start, start + pageSize);
    // Enrich only the current page. Loading consent for every farmer builds a
    // PostgREST `in` URL long enough to overflow HTTP headers.
    const listed = await this.withConsentTones(
      await this.withBiomassMarks(pageRows, collectedFarmIds),
    );
    const enriched = await this.withEntryDetails(listed);
    return {
      rows: enriched.map((row) => this.toListRow(row, viewer)),
      total: matched.length,
      page,
      pageSize,
    };
  }

  /**
   * `farmer` keeps people with no farm. The others combine: farms and samples
   * means the farmer has both.
   */
  private applyRecordFilter<
    T extends {
      eq: (column: string, value: unknown) => T;
      gt: (column: string, value: unknown) => T;
      neq: (column: string, value: unknown) => T;
      not: (column: string, operator: string, value: unknown) => T;
    },
  >(request: T, raw: string | undefined, collectedFarmIds?: string[]): T {
    const selected = parseFarmerRecordFilter(raw);
    if (selected.includes('farmer')) return request.eq('farm_count', 0);
    let next = request;
    if (selected.includes('farms')) next = next.gt('farm_count', 0);
    if (selected.includes('samples')) next = next.neq('sample_tone', 'none');
    if (selected.includes('reports')) next = next.eq('has_report', true);
    if (selected.includes('biomass_pending')) {
      next = next.gt('farm_count', 0);
      if (collectedFarmIds) {
        if (collectedFarmIds.length > 0) {
          next = next.not('id', 'in', `(${collectedFarmIds.join(',')})`);
        }
      } else {
        next = next.eq('has_biomass', false);
      }
    }
    return next;
  }

  /** Farm ids already named on a biomass trip. */
  private async collectedFarmIds(only?: string[]): Promise<string[]> {
    const ids = new Set<string>();
    const take = async (table: 'biomass_collection_sources' | 'biomass_collections') => {
      const rows = only
        ? await (async () => {
            const { data, error } = await this.db
              .from(table)
              .select('farm_id')
              .in('farm_id', only);
            if (error) throw new BadRequestException(error.message);
            return (data ?? []) as { farm_id?: string | null }[];
          })()
        : await fetchAllPages<{ farm_id?: string | null }>((from, to) =>
            this.db.from(table).select('farm_id').range(from, to),
          );
      for (const row of rows) {
        if (row.farm_id) ids.add(String(row.farm_id));
      }
    };
    if (only && only.length === 0) return [];
    await Promise.all([take('biomass_collection_sources'), take('biomass_collections')]);
    return [...ids];
  }

  /** Consent colour for the farmer list. A missing consent table does not hide the farmers. */
  private async withConsentTones(rows: FarmerListRow[]): Promise<FarmerListRow[]> {
    const ids = rows.map((row) => row.id).filter(Boolean);
    if (ids.length === 0) return rows;
    const consentRows: Array<{
      farm_id?: string | null;
      consent_date?: string | null;
      valid_to?: string | null;
      created_at?: string | null;
    }> = [];
    for (let index = 0; index < ids.length; index += 80) {
      const { data, error } = await this.db
        .from('farmer_consents')
        .select('farm_id, consent_date, valid_to, created_at')
        .in('farm_id', ids.slice(index, index + 80));
      if (error) {
        return rows.map((row) => ({ ...row, consent_tone: 'none' }));
      }
      consentRows.push(...((data ?? []) as typeof consentRows));
    }
    const byFarm = new Map<
      string,
      Array<{ consentDate?: string | null; validTo?: string | null; recordedOn?: string | null }>
    >();
    for (const row of consentRows) {
      const farmId = String(row.farm_id ?? '');
      if (!farmId) continue;
      const list = byFarm.get(farmId) ?? [];
      const created = String(row.created_at ?? '');
      list.push({
        consentDate: (row.consent_date as string | null) ?? null,
        validTo: (row.valid_to as string | null) ?? null,
        recordedOn: created ? created.slice(0, 10) : null,
      });
      byFarm.set(farmId, list);
    }
    return rows.map((row) => ({
      ...row,
      consent_tone: consentMarkTone(byFarm.get(row.id) ?? []),
    }));
  }

  /** Fills has_biomass when the list view has not been migrated yet. */
  private async withBiomassMarks(
    rows: FarmerListRow[],
    alreadyCollected?: string[],
  ): Promise<FarmerListRow[]> {
    if (rows.length === 0 || rows.every((row) => typeof row.has_biomass === 'boolean')) {
      return rows;
    }
    const collected = new Set(
      alreadyCollected ?? (await this.collectedFarmIds(rows.map((row) => row.id))),
    );
    return rows.map((row) => ({ ...row, has_biomass: collected.has(row.id) }));
  }

  async findById(user: AuthenticatedUser, id: string): Promise<Farmer> {
    const { data, error } = await this.db
      .from('farms')
      .select(FARM_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new BadRequestException(error.message);
    }

    if (!data) {
      throw new NotFoundException('Farm not found');
    }

    const farm = this.withCluster(data as Farmer);
    if (isDmrvViewer(user.role)) {
      return {
        ...toDmrvViewerFarm(farm),
        has_biomass: await this.farmerHasBiomass(id),
      };
    }
    if (!(await this.canViewFarm(user, farm))) {
      throw new ForbiddenException('Not allowed to view this farm');
    }

    return { ...farm, has_biomass: await this.farmerHasBiomass(id) };
  }

  async create(
    user: AuthenticatedUser,
    payload: FarmUpsertPayload,
  ): Promise<Farmer> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to create farms');
    }

    const location = await this.resolveVillageAssignment(user, payload, true);
    await this.assertRainbowFarmer(payload, location.cluster_id);
    const mobile = await this.uniqueMobile(payload.mobile_number);

    const started = clientCreatedAt(payload.created_at);
    const { created_at: _started, uploaded_at: _received, entered_by_name: _name, ...fields } =
      payload as FarmUpsertPayload & {
        uploaded_at?: unknown;
        entered_by_name?: unknown;
      };
    const { data, error } = await this.db
      .from('farms')
      .insert({
        ...fields,
        ...(started ? { created_at: started } : {}),
        ...(mobile ? { mobile_number: mobile } : {}),
        created_by: user.id,
        assigned_to: user.id,
        farmer_code: payload.farmer_code ?? null,
        father_spouse_name: payload.father_spouse_name ?? null,
        agri_id: payload.agri_id ?? null,
        owned_land_size: payload.owned_land_size ?? null,
        leased_land_size: payload.leased_land_size ?? null,
        farmer_photo_url: payload.farmer_photo_url ?? null,
        ...location,
      })
      .select(FARM_SELECT)
      .single();

    if (error) {
      throw new BadRequestException(error.message);
    }

    return this.withCluster(data as Farmer);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    payload: FarmUpsertPayload,
  ): Promise<Farmer> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to update farms');
    }

    await this.findById(user, id);
    const location = await this.resolveVillageAssignment(user, payload, false);
    await this.assertRainbowFarmer(payload, location.cluster_id);
    const mobile =
      payload.mobile_number === undefined
        ? null
        : await this.uniqueMobile(payload.mobile_number, id);

    const { data: current, error: readError } = await this.db
      .from('farms')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (readError) throw new BadRequestException(readError.message);

    const patch: Record<string, unknown> = {
      ...payload,
      ...(mobile ? { mobile_number: mobile } : {}),
      ...location,
    };
    delete patch.edit_history;
    delete patch.created_at;
    delete patch.uploaded_at;
    delete patch.entered_by_name;
    delete patch.created_by;
    const history = historyForPatch(
      (current as Record<string, unknown> | null) ?? null,
      patch,
      user.id,
    );
    if (history) patch.edit_history = history;

    const { data, error } = await writeKeepingEnteredValues(patch, (body) =>
      this.db.from('farms').update(body).eq('id', id).select(FARM_SELECT).single(),
    );

    if (error) {
      throw new BadRequestException(error.message);
    }

    if (!data) {
      throw new NotFoundException('Farm not found');
    }

    return this.withCluster(data as Farmer);
  }

  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to delete farms');
    }

    await this.findById(user, id);
    const { error } = await this.db.from('farms').delete().eq('id', id);

    if (error) {
      throw new BadRequestException(error.message);
    }
  }

  /** Farmers already registered with this mobile number, in any format. */
  private async farmsWithMobile(mobile: string, excludeId?: string) {
    const head = mobile.slice(0, 5);
    const tail = mobile.slice(5);
    // Older rows may hold "+91…", "0…" or a spaced number; match the last
    // ten digits loosely, then compare exactly after normalizing.
    const { data, error } = await this.db
      .from('farms')
      .select('id, farmer_name, farmer_code, village, mobile_number')
      .or(
        [
          `mobile_number.ilike.*${mobile}`,
          `mobile_number.ilike."*${head} ${tail}"`,
          `mobile_number.ilike.*${head}-${tail}`,
        ].join(','),
      )
      .limit(50);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []).filter(
      (row) =>
        row.id !== excludeId &&
        normalizeIndianMobile(row.mobile_number as string | null) === mobile,
    );
  }

  /** The 10-digit number to store, after checking no other farmer has it. */
  private async uniqueMobile(
    raw: string | null | undefined,
    excludeId?: string,
  ): Promise<string | null> {
    if (!String(raw ?? '').trim()) return null;
    const mobile = normalizeIndianMobile(raw);
    if (!mobile) {
      throw new BadRequestException(
        'Enter a valid 10-digit mobile number (optionally with +91).',
      );
    }
    const taken = await this.farmsWithMobile(mobile, excludeId);
    if (taken.length > 0) {
      const other = taken[0];
      throw new BadRequestException(
        `Mobile number ${mobile} is already registered to ${other.farmer_name || 'another farmer'}${other.village ? ` (${other.village})` : ''}.`,
      );
    }
    return mobile;
  }

  /** Lets the app warn before saving; the create/update check is the real guard. */
  async mobileAvailability(
    user: AuthenticatedUser,
    raw: string,
    excludeId?: string,
  ): Promise<{ valid: boolean; taken: boolean; farmer_name?: string | null; village?: string | null }> {
    if (
      isDmrvViewer(user.role) ||
      (!canAccessMobileApp(user.role) && !canAccessWebPortal(user.role))
    ) {
      throw new ForbiddenException('Not allowed to check farmers');
    }
    const mobile = normalizeIndianMobile(raw);
    if (!mobile) return { valid: false, taken: false };
    const taken = await this.farmsWithMobile(mobile, excludeId);
    return taken.length
      ? {
          valid: true,
          taken: true,
          farmer_name: (taken[0].farmer_name as string | null) ?? null,
          village: (taken[0].village as string | null) ?? null,
        }
      : { valid: true, taken: false };
  }

  private async canViewFarm(user: AuthenticatedUser, farm: Farmer): Promise<boolean> {
    if (seesEveryFarm(user.role)) return true;
    if (farm.created_by === user.id || farm.assigned_to === user.id) return true;
    const clusterId = farm.cluster_id ?? farm.cluster?.id ?? null;
    if (!clusterId) return false;
    const clusters = await assignedFieldClusterIds(this.db, user);
    return clusters.includes(clusterId);
  }

  /** Attach who created the farmer and when the server received the row. */
  private async withEntryDetails<T extends Farmer>(rows: T[]): Promise<T[]> {
    if (rows.length === 0) return rows;
    const needsUpload = rows.some((row) => row.uploaded_at === undefined);
    const uploads = new Map<string, { uploaded_at?: string | null; created_by?: string | null }>();
    if (needsUpload) {
      const ids = rows.map((row) => row.id);
      let result = await this.db
        .from('farms')
        .select('id, uploaded_at, created_by')
        .in('id', ids);
      if (result.error && columnMissingFrom(result.error.message) === 'uploaded_at') {
        result = await this.db.from('farms').select('id, created_by').in('id', ids);
      }
      if (result.error) throw new BadRequestException(result.error.message);
      const { data } = result;
      for (const row of data ?? []) {
        uploads.set(String(row.id), {
          uploaded_at: (row.uploaded_at as string | null) ?? null,
          created_by: (row.created_by as string | null) ?? null,
        });
      }
    }
    const names = await namesById(
      this.db,
      rows.map((row) => uploads.get(row.id)?.created_by ?? row.created_by),
    );
    return rows.map((row) => {
      const extra = uploads.get(row.id);
      const createdBy = extra?.created_by ?? row.created_by ?? null;
      return {
        ...row,
        created_by: createdBy ?? undefined,
        uploaded_at: row.uploaded_at ?? extra?.uploaded_at ?? null,
        entered_by_name: (createdBy && names.get(createdBy)) || null,
      };
    });
  }

  /** True when a biomass trip names this farmer or one of their farms. */
  private async farmerHasBiomass(farmId: string): Promise<boolean> {
    const [sources, collections] = await Promise.all([
      this.db
        .from('biomass_collection_sources')
        .select('farm_id')
        .eq('farm_id', farmId)
        .limit(1),
      this.db
        .from('biomass_collections')
        .select('farm_id')
        .eq('farm_id', farmId)
        .limit(1),
    ]);
    if (sources.error) throw new BadRequestException(sources.error.message);
    if (collections.error) throw new BadRequestException(collections.error.message);
    return (sources.data?.length ?? 0) > 0 || (collections.data?.length ?? 0) > 0;
  }

  /** List row: cluster name from the view, and no mobile or photo for viewers. */
  private toListRow(row: FarmerListRow, viewer: boolean): Farmer {
    const clusterName = row.cluster_name?.trim();
    const listed: FarmerListRow = {
      ...row,
      cluster: row.cluster_id
        ? { id: row.cluster_id, name: clusterName || 'Unnamed cluster' }
        : null,
    };
    delete listed.cluster_name;
    if (viewer) {
      delete listed.mobile_number;
      delete listed.farmer_photo_url;
    }
    return listed;
  }

  private withCluster(row: Farmer): Farmer {
    const clusterRaw = (row as Farmer & {
      cluster?: { id?: string; name?: string | null } | Array<{
        id?: string;
        name?: string | null;
      }> | null;
    }).cluster;
    const cluster = Array.isArray(clusterRaw) ? clusterRaw[0] : clusterRaw;
    return {
      ...row,
      cluster: cluster?.id
        ? { id: cluster.id, name: cluster.name?.trim() || 'Unnamed cluster' }
        : null,
    };
  }

  private async resolveVillageAssignment(
    user: AuthenticatedUser,
    payload: FarmUpsertPayload,
    required: boolean,
  ): Promise<{
    cluster_id: string | null;
    cluster_village_id: string | null;
    village: string | null;
    mandal: string | null;
    district: string | null;
    state: string | null;
  }> {
    const villageId = payload.cluster_village_id?.trim() || '';
    if (!villageId) {
      if (required) {
        throw new BadRequestException(
          'Select a village from your assigned cluster.',
        );
      }
      return {
        cluster_id: payload.cluster_id ?? null,
        cluster_village_id: payload.cluster_village_id ?? null,
        village: payload.village ?? null,
        mandal: payload.mandal ?? null,
        district: payload.district ?? null,
        state: payload.state ?? null,
      };
    }

    const { data, error } = await this.db
      .from('cluster_villages')
      .select('id, cluster_id, village_name, mandal, district, state')
      .eq('id', villageId)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data) {
      throw new BadRequestException('Selected village was not found.');
    }

    await this.assertCanUseCluster(user, data.cluster_id as string);

    return {
      cluster_id: data.cluster_id as string,
      cluster_village_id: data.id as string,
      village: data.village_name as string,
      mandal: (data.mandal as string | null) ?? null,
      district: (data.district as string | null) ?? null,
      state: (data.state as string | null) ?? null,
    };
  }

  private async assertRainbowFarmer(
    payload: FarmUpsertPayload,
    clusterId: string | null,
  ) {
    if (!clusterId) return;
    const { data, error } = await this.db
      .from('zone_clusters')
      .select('zones(registry)')
      .eq('cluster_id', clusterId);
    if (error) throw new BadRequestException(error.message);

    const rainbow = (data ?? []).some((row) => {
      const zoneRaw = row.zones as
        | { registry?: string | null }
        | { registry?: string | null }[]
        | null;
      const zone = Array.isArray(zoneRaw) ? zoneRaw[0] : zoneRaw;
      return pyrolysisProtocolForRegistry(zone?.registry) === 'rainbow';
    });
    if (!rainbow) return;

    if (!payload.farmer_photo_url) {
      throw new BadRequestException('A Rainbow farmer record needs a photo.');
    }
  }

  private async assertCanUseCluster(
    user: AuthenticatedUser,
    clusterId: string,
  ): Promise<void> {
    if (canAccessNetwork(user.role)) return;

    const isSupervisor = user.role === 'supervisor';
    const isClimapreneur = user.role === 'climapreneur';
    if (!isSupervisor && !isClimapreneur) {
      throw new ForbiddenException(
        'You can only onboard farmers in clusters assigned to you.',
      );
    }

    const table = isSupervisor ? 'cluster_supervisors' : 'cluster_climapreneurs';
    const column = isSupervisor ? 'supervisor_id' : 'climapreneur_id';
    const { data, error } = await this.db
      .from(table)
      .select('cluster_id')
      .eq('cluster_id', clusterId)
      .eq(column, user.id)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data) {
      throw new ForbiddenException(
        'You can only onboard farmers in clusters assigned to you.',
      );
    }
  }
}

function locationLabel(row: {
  village?: string | null;
  mandal?: string | null;
  district?: string | null;
  address?: string | null;
}): string {
  const joined = [row.village, row.mandal, row.district]
    .map((value) => value?.trim())
    .filter(Boolean)
    .join(', ');
  return joined || row.address?.trim() || '—';
}

function matchesSelected(
  row: Farmer,
  selected: Partial<Record<FarmFilterKey, string[]>>,
  viewer: boolean,
): boolean {
  for (const key of ['name', 'mobile', 'location', 'state'] as FarmFilterKey[]) {
    const values = selected[key];
    if (!values) continue;
    const shown =
      key === 'name'
        ? row.farmer_name?.trim() || '—'
        : key === 'mobile'
          ? viewer
            ? '—'
            : row.mobile_number?.trim() || '—'
          : key === 'location'
            ? locationLabel(row)
            : row.state?.trim() || '—';
    if (!values.includes(shown)) return false;
  }
  return true;
}
