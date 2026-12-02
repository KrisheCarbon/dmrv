import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import { canManageZones, isDmrvViewer } from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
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
  biomass_type: string;
  zone_id: string;
  biochar_bulk_density_kg_m3: number;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_video_url?: string | null;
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
  zone?:
    | {
        id: string;
        name?: string;
        zone_code?: string | null;
      }
    | {
        id: string;
        name?: string;
        zone_code?: string | null;
      }[]
    | null;
}

export interface CreateFeedstockPayload {
  biomass_type: string;
  zone_id: string;
  biochar_bulk_density_kg_m3: number;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_video_url?: string | null;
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
  biomass_type,
  zone_id,
  biochar_bulk_density_kg_m3,
  carbon_content_percent,
  hc_ratio,
  lab_status,
  lab_submission_date,
  lab_analysis_date,
  methane_compensation_strategy,
  zone:zones (
    id,
    name,
    zone_code,
    registry
  )
`;

const FEEDSTOCK_DETAIL_SELECT = `
  *,
  zone:zones (
    id,
    name,
    zone_code,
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

    const { data, error } = await this.db
      .from('feedstocks')
      .select(FEEDSTOCK_LIST_SELECT)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });

    if (error) {
      throw new BadRequestException(error.message);
    }

    return (data ?? []) as unknown as FeedstockRecord[];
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
    const registry = await this.registryFor(payload.zone_id);
    const prepared = this.withDensityReadings(payload, registry);
    this.validatePayload(prepared, false, registry);

    const { data, error } = await this.db
      .from('feedstocks')
      .insert({
        ...prepared,
        created_by: user.id,
        updated_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (error) {
      throw new BadRequestException(error.message);
    }

    const created = await this.findById(user, data.id);
    await this.copyDensityToOpenBatches(created);
    return created;
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    payload: UpdateFeedstockPayload,
  ): Promise<FeedstockRecord> {
    this.assertCanManage(user);
    const existing = await this.findById(user, id);

    if (Object.keys(payload).length > 0) {
      const registry = await this.registryFor(existing.zone_id);
      const prepared = this.withDensityReadings({ ...existing, ...payload }, registry);
      const next = {
        ...payload,
        biochar_bulk_density_kg_m3: prepared.biochar_bulk_density_kg_m3,
        density_run_1_kg_m3: prepared.density_run_1_kg_m3,
        density_run_2_kg_m3: prepared.density_run_2_kg_m3,
        density_run_3_kg_m3: prepared.density_run_3_kg_m3,
        density_video_url: prepared.density_video_url,
      };
      this.validatePayload(next, true, registry);
      if (registry !== 'rainbow') this.assertLabReportPresent(existing, next);
      const { error } = await this.db
        .from('feedstocks')
        .update({
          ...next,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .is('deleted_at', null);

      if (error) {
        throw new BadRequestException(error.message);
      }
    }

    const saved = await this.findById(user, id);
    await this.copyDensityToOpenBatches(saved);
    return saved;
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

  private withDensityReadings<T extends CreateFeedstockPayload | UpdateFeedstockPayload>(
    payload: T,
    registry: string | null,
  ): T {
    const runs = [
      payload.density_run_1_kg_m3,
      payload.density_run_2_kg_m3,
      payload.density_run_3_kg_m3,
    ];
    if (runs.every((value) => value == null)) return payload;
    if (runs.some((value) => value == null || value < 100 || value > 700)) {
      throw new BadRequestException(
        'Enter three dry bulk density readings, each between 100 and 700 kg/m³.',
      );
    }
    const average =
      Math.round((((runs[0] as number) + (runs[1] as number) + (runs[2] as number)) / 3) * 100) /
      100;
    return {
      ...payload,
      biochar_bulk_density_kg_m3: average,
      density_video_url: this.driveLink(payload.density_video_url, registry === 'rainbow'),
    };
  }

  private driveLink(value: string | null | undefined, required: boolean): string | null {
    const trimmed = value?.trim() ?? '';
    if (!trimmed) {
      if (required) {
        throw new BadRequestException(
          'Paste the Google Drive link to the density measurement video.',
        );
      }
      return null;
    }
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new BadRequestException('The measurement video link must be a Google Drive link.');
    }
    const host = url.hostname.replace(/^www\./, '');
    if (url.protocol !== 'https:' || (host !== 'drive.google.com' && host !== 'docs.google.com')) {
      throw new BadRequestException('The measurement video link must be a Google Drive link.');
    }
    return url.toString();
  }

  private async copyDensityToOpenBatches(feedstock: FeedstockRecord): Promise<void> {
    if (
      feedstock.density_run_1_kg_m3 == null ||
      feedstock.density_run_2_kg_m3 == null ||
      feedstock.density_run_3_kg_m3 == null
    ) {
      return;
    }
    const { data, error } = await this.db
      .from('rainbow_production_batches')
      .select('id, feedstock_name')
      .is('ended_on', null);
    if (error) throw new BadRequestException(error.message);
    const name = feedstock.biomass_type.trim().toLowerCase();
    const ids = (data ?? [])
      .filter((row) => String(row.feedstock_name ?? '').trim().toLowerCase() === name)
      .map((row) => String(row.id));
    if (!ids.length) return;
    const { error: updateError } = await this.db
      .from('rainbow_production_batches')
      .update({
        density_run_1_kg_m3: feedstock.density_run_1_kg_m3,
        density_run_2_kg_m3: feedstock.density_run_2_kg_m3,
        density_run_3_kg_m3: feedstock.density_run_3_kg_m3,
        density_average_kg_m3: feedstock.biochar_bulk_density_kg_m3,
        density_video_url: feedstock.density_video_url ?? null,
      })
      .in('id', ids);
    if (updateError) throw new BadRequestException(updateError.message);
  }

  private async registryFor(zoneId?: string | null): Promise<string | null> {
    if (!zoneId) return null;
    const { data, error } = await this.db
      .from('zones')
      .select('registry')
      .eq('id', zoneId)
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

    if (!partial || payload.zone_id !== undefined) {
      if (!payload.zone_id) {
        throw new BadRequestException('Zone is required.');
      }
    }

    if (
      payload.biochar_bulk_density_kg_m3 !== undefined &&
      (payload.biochar_bulk_density_kg_m3 < 100 ||
        payload.biochar_bulk_density_kg_m3 > 700)
    ) {
      throw new BadRequestException(
        'Biochar bulk density must be between 100 and 700 kg/m³.',
      );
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
