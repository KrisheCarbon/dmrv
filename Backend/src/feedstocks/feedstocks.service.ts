import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canManageZones,
  feedstockOptionLabel,
  isDmrvViewer,
  nextFeedstockName,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import { columnMissingFrom, selectOmittingMissing } from '../database/missing-column';
import type { AuthenticatedUser } from '../auth/auth.types';

export type FeedstockLabStatus =
  | 'estimated'
  | 'waiting_for_results'
  | 'analysis_completed'
  | 'superseded';

export type MethaneCompensationStrategy =
  | 'offsetting_from_scp_fraction'
  | 'csi_approved_avoidance_of_ghg';

export interface FeedstockRecord {
  id: string;
  /** Shown wherever this feedstock is chosen, such as cotton - 1. */
  name?: string | null;
  biomass_type: string;
  cluster_id: string;
  feedstock_class?: 'woody' | 'other' | null;
  yield_ratio?: number | null;
  biochar_bulk_density_kg_m3?: number | null;
  carbon_content_percent: number;
  hc_ratio: number;
  lab_status: FeedstockLabStatus;
  lab_submission_date: string;
  lab_analysis_date: string;
  biomass_preparation_instruction?: string | null;
  methane_compensation_strategy: MethaneCompensationStrategy;
  lab_report_doc_url?: string | null;
  lab_report_image_url?: string | null;
  ghg_avoidance_approval_doc_url?: string | null;
  ghg_avoidance_approval_image_url?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
  cluster?:
    | {
        id: string;
        name?: string;
      }
    | {
        id: string;
        name?: string;
      }[]
    | null;
}

export interface CreateFeedstockPayload {
  name?: string | null;
  biomass_type: string;
  cluster_id: string;
  feedstock_class?: 'woody' | 'other' | null;
  yield_ratio?: number | null;
  carbon_content_percent?: number | null;
  hc_ratio?: number | null;
  lab_status?: FeedstockLabStatus;
  lab_submission_date?: string | null;
  lab_analysis_date?: string | null;
  biomass_preparation_instruction?: string | null;
  methane_compensation_strategy?: MethaneCompensationStrategy | null;
  lab_report_doc_url?: string | null;
  lab_report_image_url?: string | null;
  ghg_avoidance_approval_doc_url?: string | null;
  ghg_avoidance_approval_image_url?: string | null;
}

export interface UpdateFeedstockPayload extends Partial<CreateFeedstockPayload> {}

const FEEDSTOCK_LIST_SELECT = `
  id,
  name,
  biomass_type,
  cluster_id,
  feedstock_class,
  yield_ratio,
  carbon_content_percent,
  hc_ratio,
  lab_status,
  lab_submission_date,
  lab_analysis_date,
  methane_compensation_strategy,
  cluster:clusters (
    id,
    name,
    registry
  )
`;

const FEEDSTOCK_DETAIL_SELECT = `
  *,
  cluster:clusters (
    id,
    name,
    registry
  )
`;

@Injectable()
export class FeedstocksService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  private assertCanView(user: AuthenticatedUser): void {
    if (!canManageZones(user.role) && !isDmrvViewer(user.role)) {
      throw new ForbiddenException('Not allowed to view feedstock records');
    }
  }

  private assertCanManage(user: AuthenticatedUser): void {
    if (!canManageZones(user.role)) {
      throw new ForbiddenException('Not allowed to manage feedstock records');
    }
  }

  async findAll(user: AuthenticatedUser): Promise<FeedstockRecord[]> {
    this.assertCanView(user);

    const data = await selectOmittingMissing<FeedstockRecord[]>(
      FEEDSTOCK_LIST_SELECT,
      (select) =>
        this.db
          .from('feedstocks')
          .select(select)
          .is('deleted_at', null)
          .order('created_at', { ascending: false }),
    );

    return data ?? [];
  }

  async findById(user: AuthenticatedUser, id: string): Promise<FeedstockRecord> {
    this.assertCanView(user);

    const { data, error } = await this.db
      .from('feedstocks')
      .select(FEEDSTOCK_DETAIL_SELECT)
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();

    if (error) {
      throw new BadRequestException(error.message);
    }

    if (!data) {
      throw new NotFoundException('Feedstock record not found');
    }

    return data as unknown as FeedstockRecord;
  }

  async create(
    user: AuthenticatedUser,
    payload: CreateFeedstockPayload,
  ): Promise<FeedstockRecord> {
    this.assertCanManage(user);
    const registry = await this.registryFor(payload.cluster_id);
    this.validatePayload(payload, false, registry);
    const name = await this.resolveName(payload.biomass_type, payload.name);

    let { data, error } = await this.db
      .from('feedstocks')
      .insert({
        ...this.withoutDensity(payload),
        name,
        created_by: user.id,
        updated_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (error && columnMissingFrom(error.message) === 'name') {
      const { name: _name, ...withoutName } = this.withoutDensity(payload);
      ({ data, error } = await this.db
        .from('feedstocks')
        .insert({
          ...withoutName,
          created_by: user.id,
          updated_at: new Date().toISOString(),
        })
        .select('id')
        .single());
    }

    if (error) {
      throw new BadRequestException(error.message);
    }

    return this.findById(user, data.id);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    payload: UpdateFeedstockPayload,
  ): Promise<FeedstockRecord> {
    this.assertCanManage(user);
    const existing = await this.findById(user, id);

    if (Object.keys(payload).length > 0) {
      const registry = await this.registryFor(existing.cluster_id);
      const next = this.withoutDensity(payload);
      if (payload.name !== undefined || payload.biomass_type !== undefined) {
        next.name = await this.resolveName(
          payload.biomass_type ?? existing.biomass_type,
          payload.name === undefined ? existing.name : payload.name,
          id,
        );
      }
      this.validatePayload(next, true, registry);
      if (registry !== 'rainbow') this.assertLabReportPresent(existing, next);
      const saved = {
        ...next,
        updated_at: new Date().toISOString(),
      };
      let { error } = await this.db
        .from('feedstocks')
        .update(saved)
        .eq('id', id)
        .is('deleted_at', null);

      if (error && columnMissingFrom(error.message) === 'name') {
        const { name: _name, ...withoutName } = saved;
        ({ error } = await this.db
          .from('feedstocks')
          .update(withoutName)
          .eq('id', id)
          .is('deleted_at', null));
      }

      if (error) {
        throw new BadRequestException(error.message);
      }

      if (payload.name !== undefined || payload.biomass_type !== undefined) {
        await this.propagateFeedstockLabel(id);
      }
      if (payload.feedstock_class !== undefined) {
        await this.propagateFeedstockClass(id);
      }
    }

    return this.findById(user, id);
  }

  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanManage(user);
    await this.ensureFeedstockExists(id);

    const { error } = await this.db
      .from('feedstocks')
      .update({
        deleted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .is('deleted_at', null);

    if (error) {
      throw new BadRequestException(error.message);
    }
  }

  /** Keep production batches and kiln runs on the name saved in the admin portal. */
  private async propagateFeedstockLabel(id: string): Promise<void> {
    const feed = await selectOmittingMissing<{
      id: string;
      name?: string | null;
      biomass_type?: string | null;
    }>('id, name, biomass_type', (select) =>
      this.db.from('feedstocks').select(select).eq('id', id).maybeSingle(),
    );
    const label = feedstockOptionLabel(feed ?? {});
    if (!label || label === 'Feedstock') return;

    const updates = await Promise.all([
      this.db.from('rainbow_production_batches').update({ feedstock_name: label }).eq('feedstock_id', id),
      this.db.from('rainbow_pyrolysis_batches').update({ feedstock_name: label }).eq('feedstock_id', id),
      this.db.from('csi_pyrolysis_batches').update({ feedstock_name: label }).eq('feedstock_id', id),
    ]);
    for (const result of updates) {
      if (result.error) throw new BadRequestException(result.error.message);
    }
  }

  /** Copy woody or other from the feedstock onto every production batch that uses it. */
  private async propagateFeedstockClass(id: string): Promise<void> {
    const feed = await selectOmittingMissing<{
      id: string;
      feedstock_class?: string | null;
    }>('id, feedstock_class', (select) =>
      this.db.from('feedstocks').select(select).eq('id', id).maybeSingle(),
    );
    const feedstockClass =
      feed?.feedstock_class === 'woody' || feed?.feedstock_class === 'other'
        ? feed.feedstock_class
        : null;
    if (!feedstockClass) return;

    const { data: batches, error } = await this.db
      .from('rainbow_production_batches')
      .select('id')
      .eq('feedstock_id', id);
    if (error) throw new BadRequestException(error.message);
    const batchIds = (batches ?? []).map((row) => row.id as string);
    if (!batchIds.length) return;

    const { error: batchError } = await this.db
      .from('rainbow_production_batches')
      .update({ feedstock_class: feedstockClass })
      .in('id', batchIds);
    if (batchError) throw new BadRequestException(batchError.message);

    const { error: runError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .update({ feedstock_class: feedstockClass })
      .in('production_batch_id', batchIds);
    if (runError) throw new BadRequestException(runError.message);
  }

  private withoutDensity<T extends CreateFeedstockPayload | UpdateFeedstockPayload>(
    payload: T,
  ): T {
    const next = { ...payload } as T & Record<string, unknown>;
    delete next.biochar_bulk_density_kg_m3;
    delete next.density_run_1_kg_m3;
    delete next.density_run_2_kg_m3;
    delete next.density_run_3_kg_m3;
    delete next.density_video_url;
    return next;
  }

  private async resolveName(
    type: string,
    requested?: string | null,
    exceptId?: string,
  ): Promise<string> {
    const material = type.trim();
    const wanted = requested?.trim() ?? '';
    const { data, error } = await this.db
      .from('feedstocks')
      .select('id, name, biomass_type')
      .is('deleted_at', null);
    if (error) {
      if (columnMissingFrom(error.message) === 'name') return wanted || material;
      throw new BadRequestException(error.message);
    }
    const rows = (data ?? []).filter((row) => String(row.id) !== exceptId);
    const name =
      wanted ||
      nextFeedstockName(
        material,
        rows.map((row) => String(row.name ?? '')),
      );
    const taken = rows.some(
      (row) => String(row.name ?? '').trim().toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      throw new BadRequestException(
        `That name is already used. The next free name is ${nextFeedstockName(
          material,
          rows.map((row) => String(row.name ?? '')),
        )}.`,
      );
    }
    return name;
  }

  private async registryFor(clusterId?: string | null): Promise<string | null> {
    if (!clusterId) return null;
    const { data, error } = await this.db
      .from('clusters')
      .select('registry')
      .eq('id', clusterId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    return (data?.registry as string | undefined) ?? null;
  }

  private validatePayload(
    payload: CreateFeedstockPayload | UpdateFeedstockPayload,
    partial = false,
    registry: string | null = null,
  ): void {
    const rainbowOnly = registry === 'rainbow';
    if (!partial || payload.biomass_type !== undefined) {
      if (!payload.biomass_type?.trim()) {
        throw new BadRequestException('Biomass type is required.');
      }
    }

    if (payload.name != null && payload.name.trim() && payload.name.trim().length > 80) {
      throw new BadRequestException('Feedstock name must be 80 characters or fewer.');
    }

    if (!partial || payload.cluster_id !== undefined) {
      if (!payload.cluster_id) {
        throw new BadRequestException('Cluster is required.');
      }
    }

    if (payload.feedstock_class !== undefined && payload.feedstock_class != null) {
      if (payload.feedstock_class !== 'woody' && payload.feedstock_class !== 'other') {
        throw new BadRequestException('Choose woody or other for this feedstock.');
      }
    }

    if (
      (registry === 'rainbow' || registry === 'both') &&
      (!partial || payload.feedstock_class !== undefined) &&
      payload.feedstock_class !== 'woody' &&
      payload.feedstock_class !== 'other'
    ) {
      throw new BadRequestException('Choose woody or other for this feedstock.');
    }

    if (payload.yield_ratio !== undefined && payload.yield_ratio != null) {
      const ratio = Number(payload.yield_ratio);
      if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 1) {
        throw new BadRequestException('Yield ratio must be greater than 0 and at most 1.');
      }
    }

    if (
      (registry === 'rainbow' || registry === 'both') &&
      (!partial || payload.yield_ratio !== undefined) &&
      (payload.yield_ratio == null || Number(payload.yield_ratio) <= 0)
    ) {
      throw new BadRequestException('Enter the biochar yield ratio for this feedstock.');
    }

    if (
      payload.carbon_content_percent != null &&
      (payload.carbon_content_percent <= 0 ||
        payload.carbon_content_percent > 100)
    ) {
      throw new BadRequestException(
        'Carbon content must be between 0 and 100%.',
      );
    }

    if (!rainbowOnly && payload.hc_ratio !== undefined && payload.hc_ratio != null && payload.hc_ratio >= 0.4) {
      throw new BadRequestException('CSI catalog H/C must be under 0.4.');
    }

    if (payload.lab_status !== undefined) {
      const allowed: FeedstockLabStatus[] = [
        'estimated',
        'waiting_for_results',
        'analysis_completed',
        'superseded',
      ];
      if (!allowed.includes(payload.lab_status)) {
        throw new BadRequestException('Invalid lab status.');
      }
    }

    if (payload.methane_compensation_strategy != null) {
      const allowed: MethaneCompensationStrategy[] = [
        'offsetting_from_scp_fraction',
        'csi_approved_avoidance_of_ghg',
      ];
      if (!allowed.includes(payload.methane_compensation_strategy)) {
        throw new BadRequestException('Invalid methane compensation strategy.');
      }
    }

    if (!partial && !rainbowOnly) {
      if (payload.carbon_content_percent == null) {
        throw new BadRequestException('Carbon content is required.');
      }
      if (payload.hc_ratio == null) {
        throw new BadRequestException('Catalog H/C is required.');
      }
      if (!payload.lab_submission_date) {
        throw new BadRequestException('Lab submission date is required.');
      }
      if (!payload.lab_analysis_date) {
        throw new BadRequestException('Lab analysis date is required.');
      }
      if (!payload.methane_compensation_strategy) {
        throw new BadRequestException('Methane compensation strategy is required.');
      }
    } else if (!rainbowOnly) {
      if (
        payload.lab_submission_date !== undefined &&
        !payload.lab_submission_date
      ) {
        throw new BadRequestException('Lab submission date is required.');
      }
      if (
        payload.lab_analysis_date !== undefined &&
        !payload.lab_analysis_date
      ) {
        throw new BadRequestException('Lab analysis date is required.');
      }
    }
  }

  private assertLabReportPresent(
    existing: FeedstockRecord,
    payload: UpdateFeedstockPayload,
  ): void {
    const nextDocUrl =
      payload.lab_report_doc_url !== undefined
        ? payload.lab_report_doc_url
        : existing.lab_report_doc_url;
    const nextImageUrl =
      payload.lab_report_image_url !== undefined
        ? payload.lab_report_image_url
        : existing.lab_report_image_url;

    if (!nextDocUrl && !nextImageUrl) {
      throw new BadRequestException('Lab report is required.');
    }
  }

  private async ensureFeedstockExists(id: string): Promise<void> {
    const { data, error } = await this.db
      .from('feedstocks')
      .select('id')
      .eq('id', id)
      .is('deleted_at', null)
      .maybeSingle();

    if (error) {
      throw new BadRequestException(error.message);
    }

    if (!data) {
      throw new NotFoundException('Feedstock record not found');
    }
  }
}
