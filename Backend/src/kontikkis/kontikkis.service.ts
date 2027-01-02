import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canAccessNetwork,
  canViewNetwork,
  conservativeDryBulkDensity,
  isDmrvViewer,
  isKilnUse,
  nextKilnUseHistory,
  normalizeKontikkiCode,
  normalizeKontikkiPortId,
  pyrolysisProtocolForRegistry,
  withoutPeopleForDmrvViewer,
  type KilnUse,
  type KilnUsePeriod,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';

export type KontikkiStatus = 'active' | 'inactive';

export interface KontikkiOperatorAssignment {
  operator_id: string;
  users?: {
    id: string;
    full_name?: string | null;
    role?: string;
  } | null;
}

export interface KontikkiRecord {
  id: string;
  kontikki_code: string;
  kontikki_name?: string | null;
  module_id: string | null;
  port_id?: string | null;
  status: KontikkiStatus;
  cluster_id: string | null;
  cluster_site_id?: string | null;
  cluster_site?:
    | { id: string; site_name?: string | null }
    | { id: string; site_name?: string | null }[]
    | null;
  kp_number: string | null;
  top_diameter_cm: number | null;
  bottom_diameter_cm: number | null;
  depth_cm: number | null;
  capacity: number | null;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_run_1_on?: string | null;
  density_run_2_on?: string | null;
  density_run_3_on?: string | null;
  density_video_url?: string | null;
  density_measured_on?: string | null;
  biochar_bulk_density_kg_m3?: number | null;
  top_photo_url: string | null;
  side_photo_url: string | null;
  top_photo_urls?: string[] | null;
  bottom_photo_urls?: string[] | null;
  plan_pdf_url: string | null;
  use_model?: KilnUse | null;
  use_history?: KilnUsePeriod[];
  created_at?: string;
  updated_at?: string;
  cluster?:
    | { id: string; name?: string }
    | { id: string; name?: string }[]
    | null;
  kontikki_operators?: KontikkiOperatorAssignment[];
}

export interface CreateKontikkiPayload {
  kontikki_code: string;
  kontikki_name?: string | null;
  module_id?: string | null;
  port_id?: string | null;
  cluster_id: string;
  cluster_site_id?: string | null;
  status: KontikkiStatus;
  top_diameter_cm: number;
  bottom_diameter_cm: number;
  depth_cm: number;
  capacity: number;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_run_1_on?: string | null;
  density_run_2_on?: string | null;
  density_run_3_on?: string | null;
  density_video_url?: string | null;
  operator_ids?: string[];
  plan_pdf_url?: string | null;
  top_photo_urls?: string[];
  bottom_photo_urls?: string[];
  use_model: KilnUse;
}

export interface UpdateKontikkiPayload {
  kontikki_code?: string;
  kontikki_name?: string | null;
  module_id?: string | null;
  port_id?: string | null;
  cluster_id?: string;
  cluster_site_id?: string | null;
  status?: KontikkiStatus;
  top_diameter_cm?: number;
  bottom_diameter_cm?: number;
  depth_cm?: number;
  capacity?: number;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_run_1_on?: string | null;
  density_run_2_on?: string | null;
  density_run_3_on?: string | null;
  density_video_url?: string | null;
  operator_ids?: string[];
  plan_pdf_url?: string | null;
  top_photo_urls?: string[];
  bottom_photo_urls?: string[];
  use_model?: KilnUse;
}

const KONTIKKI_OPERATORS_SELECT = `
  kontikki_operators (
    operator_id,
    users (
      id,
      full_name,
      role
    )
  )
`;

const KONTIKKI_LIST_SELECT = `
  id,
  kontikki_code,
  kontikki_name,
  module_id,
  port_id,
  status,
  capacity,
  biochar_bulk_density_kg_m3,
  density_run_1_kg_m3,
  density_run_2_kg_m3,
  density_run_3_kg_m3,
  density_run_1_on,
  density_run_2_on,
  density_run_3_on,
  density_video_url,
  top_diameter_cm,
  bottom_diameter_cm,
  depth_cm,
  cluster_id,
  cluster_site_id,
  use_model,
  cluster:clusters (
    id,
    name,
    cluster_sites ( id, site_name )
  ),
  cluster_site:cluster_sites (
    id,
    site_name
  ),
  ${KONTIKKI_OPERATORS_SELECT}
`;

const KONTIKKI_DETAIL_SELECT = `
  id,
  kontikki_code,
  kontikki_name,
  module_id,
  port_id,
  status,
  cluster_id,
  cluster_site_id,
  cluster:clusters (
    id,
    name,
    registry
  ),
  cluster_site:cluster_sites (
    id,
    site_name
  ),
  ${KONTIKKI_OPERATORS_SELECT},
  top_diameter_cm,
  bottom_diameter_cm,
  depth_cm,
  capacity,
  density_run_1_kg_m3,
  density_run_2_kg_m3,
  density_run_3_kg_m3,
  density_run_1_on,
  density_run_2_on,
  density_run_3_on,
  density_video_url,
  density_measured_on,
  biochar_bulk_density_kg_m3,
  top_photo_urls,
  bottom_photo_urls,
  top_photo_url,
  side_photo_url,
  plan_pdf_url,
  use_model,
  use_history
`;

@Injectable()
export class KontikkisService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  private assertCanView(user: AuthenticatedUser): void {
    if (!canViewNetwork(user.role)) {
      throw new ForbiddenException('Not allowed to view this record');
    }
  }

  private forViewer<T>(user: AuthenticatedUser, value: T): T {
    return isDmrvViewer(user.role) ? withoutPeopleForDmrvViewer(value) : value;
  }

  private assertCanManage(user: AuthenticatedUser): void {
    if (!canAccessNetwork(user.role)) {
      throw new ForbiddenException('Not allowed to manage kontikkis');
    }
  }

  async findAll(
    user: AuthenticatedUser,
    clusterId?: string,
    operatorId?: string,
  ): Promise<KontikkiRecord[]> {
    this.assertCanView(user);

    let query = this.db
      .from('kontikkis')
      .select(KONTIKKI_LIST_SELECT)
      .order('created_at', { ascending: false });

    if (clusterId) {
      query = query.eq('cluster_id', clusterId);
    }

    if (operatorId) {
      const { data: links, error: linkError } = await this.db
        .from('kontikki_operators')
        .select('kontikki_id')
        .eq('operator_id', operatorId);

      if (linkError) {
        throw new BadRequestException(linkError.message);
      }

      const kontikkiIds = (links ?? []).map((link) => link.kontikki_id);
      if (kontikkiIds.length === 0) {
        return [];
      }

      query = query.in('id', kontikkiIds);
    }

    const { data, error } = await query;

    if (error) {
      throw new BadRequestException(error.message);
    }

    return this.forViewer(user, (data ?? []) as unknown as KontikkiRecord[]);
  }

  async findById(user: AuthenticatedUser, id: string): Promise<KontikkiRecord> {
    this.assertCanView(user);

    const { data, error } = await this.db
      .from('kontikkis')
      .select(KONTIKKI_DETAIL_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new BadRequestException(error.message);
    }

    if (!data) {
      throw new NotFoundException('Kontikki not found');
    }

    return this.forViewer(user, data as unknown as KontikkiRecord);
  }

  async create(
    user: AuthenticatedUser,
    payload: CreateKontikkiPayload,
  ): Promise<KontikkiRecord> {
    this.assertCanManage(user);
    this.validateCoreFields(payload);
    const kontikkiCode = normalizeKontikkiCode(payload.kontikki_code);
    await this.assertKilnCodeFree(kontikkiCode);
    await this.assertRainbowModuleId(
      payload.cluster_id,
      payload.module_id,
    );
    const createModuleId = this.boundedLabel(payload.module_id, 'Module ID');
    const createPortId = this.requireNumericPort(payload.port_id);
    this.requirePortWhenModuleSet(createModuleId, createPortId);
    await this.assertModulePortFree(createModuleId, createPortId);

    const {
      operator_ids = [],
      top_photo_urls,
      bottom_photo_urls,
      plan_pdf_url,
      use_model,
      kontikki_name,
      cluster_site_id,
      density_run_1_kg_m3,
      density_run_2_kg_m3,
      density_run_3_kg_m3,
      density_run_1_on,
      density_run_2_on,
      density_run_3_on,
      density_video_url,
      ...row
    } = payload;
    const density = this.readDensity({
      density_run_1_kg_m3,
      density_run_2_kg_m3,
      density_run_3_kg_m3,
      density_run_1_on,
      density_run_2_on,
      density_run_3_on,
      density_video_url,
    });
    const useModel = this.requireUseModel(use_model);
    await this.assertUseAllowed(payload.cluster_id, useModel);
    const siteId = await this.resolveSite(
      payload.cluster_id,
      useModel,
      cluster_site_id ?? null,
      false,
    );
    const kontikkiName = kontikki_name?.trim() || kontikkiCode;
    const openedAt = new Date().toISOString();

    const { data, error } = await this.db
      .from('kontikkis')
      .insert({
        ...row,
        kontikki_code: kontikkiCode,
        kontikki_name: kontikkiName,
        cluster_site_id: siteId,
        module_id: this.boundedLabel(row.module_id, 'Module ID'),
        port_id: createPortId,
        kp_number: null,
        top_photo_url: null,
        side_photo_url: null,
        plan_pdf_url: plan_pdf_url ?? null,
        use_model: useModel,
        use_history: nextKilnUseHistory([], useModel, openedAt),
        ...density,
      })
      .select('id')
      .single();

    if (error) {
      throw new BadRequestException(this.uniqueViolationMessage(error));
    }

    await this.syncOperators(data.id, operator_ids);

    if (top_photo_urls !== undefined || bottom_photo_urls !== undefined) {
      await this.updatePhotoFields(
        data.id,
        top_photo_urls ?? [],
        bottom_photo_urls ?? [],
      );
    }

    if (plan_pdf_url) {
      const { error: planError } = await this.db
        .from('kontikkis')
        .update({ plan_pdf_url })
        .eq('id', data.id);

      if (planError) {
        throw new BadRequestException(planError.message);
      }
    }

    if (density.biochar_bulk_density_kg_m3 != null) await this.refreshBiocharTonnes();
    return this.findById(user, data.id);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    payload: UpdateKontikkiPayload,
  ): Promise<KontikkiRecord> {
    this.assertCanManage(user);
    const existing = await this.ensureKontikkiExists(id);

    const {
      operator_ids,
      top_photo_urls,
      bottom_photo_urls,
      use_model,
      kontikki_name,
      cluster_site_id,
      density_run_1_kg_m3,
      density_run_2_kg_m3,
      density_run_3_kg_m3,
      density_run_1_on,
      density_run_2_on,
      density_run_3_on,
      density_video_url,
      ...row
    } = payload;
    const densityTouched = [
      density_run_1_kg_m3,
      density_run_2_kg_m3,
      density_run_3_kg_m3,
      density_run_1_on,
      density_run_2_on,
      density_run_3_on,
      density_video_url,
    ].some((value) => value !== undefined);
    if (densityTouched) {
      Object.assign(
        row,
        this.readDensity({
          density_run_1_kg_m3,
          density_run_2_kg_m3,
          density_run_3_kg_m3,
          density_run_1_on,
          density_run_2_on,
          density_run_3_on,
          density_video_url,
        }),
      );
    }

    if (row.kontikki_code !== undefined) {
      const nextCode = row.kontikki_code.trim();
      const currentCode = existing.kontikki_code?.trim() ?? '';
      if (
        currentCode &&
        nextCode.toLowerCase() !== currentCode.toLowerCase()
      ) {
        throw new BadRequestException('Kontikki ID cannot be changed.');
      }
      delete row.kontikki_code;
    }

    if (kontikki_name !== undefined) {
      const trimmed = kontikki_name?.trim() ?? '';
      const nextName = trimmed
        ? trimmed
        : existing.kontikki_name?.trim()
          ? existing.kontikki_code?.trim() || null
          : null;
      Object.assign(row, { kontikki_name: nextName });
    }

    const nextClusterId =
      row.cluster_id ?? existing.cluster_id;
    const nextUse =
      use_model !== undefined
        ? this.requireUseModel(use_model)
        : this.requireUseModel(existing.use_model);
    if (use_model !== undefined) {
      if (nextClusterId) await this.assertUseAllowed(nextClusterId, nextUse);
      const current = await this.db
        .from('kontikkis')
        .select('use_model, use_history')
        .eq('id', id)
        .maybeSingle();
      if (current.error) throw new BadRequestException(current.error.message);
      const changedAt = new Date().toISOString();
      Object.assign(row, {
        use_model: nextUse,
        use_history: nextKilnUseHistory(current.data?.use_history, nextUse, changedAt),
      });
    }
    if (
      nextClusterId &&
      (row.cluster_id !== undefined ||
        use_model !== undefined ||
        cluster_site_id !== undefined)
    ) {
      const requestedSite =
        nextUse === 'mobile'
          ? null
          : cluster_site_id !== undefined
            ? cluster_site_id
            : existing.cluster_site_id;
      Object.assign(row, {
        cluster_site_id: await this.resolveSite(
          nextClusterId,
          nextUse,
          requestedSite,
          false,
        ),
      });
    }
    const nextModuleId =
      'module_id' in row ? row.module_id : existing.module_id;
    const nextPortId = 'port_id' in row ? row.port_id : existing.port_id;
    if (nextClusterId) {
      await this.assertRainbowModuleId(nextClusterId, nextModuleId);
    }
    if ('module_id' in row || 'port_id' in row) {
      const moduleId = this.boundedLabel(nextModuleId, 'Module ID');
      const portId = this.requireNumericPort(nextPortId);
      this.requirePortWhenModuleSet(moduleId, portId);
      await this.assertModulePortFree(moduleId, portId, id);
    }

    if (Object.keys(row).length > 0) {
      const updateRow = { ...row };
      if ('module_id' in updateRow) {
        updateRow.module_id = this.boundedLabel(updateRow.module_id, 'Module ID');
      }
      if ('port_id' in updateRow) {
        updateRow.port_id = this.requireNumericPort(updateRow.port_id);
      }

      const { error } = await this.db
        .from('kontikkis')
        .update(updateRow)
        .eq('id', id);

      if (error) {
        throw new BadRequestException(this.uniqueViolationMessage(error));
      }
    }

    if (operator_ids !== undefined) {
      await this.syncOperators(id, operator_ids);
    }

    if (top_photo_urls !== undefined || bottom_photo_urls !== undefined) {
      await this.updatePhotoFields(
        id,
        top_photo_urls ?? [],
        bottom_photo_urls ?? [],
      );
    }

    if (densityTouched) await this.refreshBiocharTonnes();
    return this.findById(user, id);
  }

  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanManage(user);
    await this.ensureKontikkiExists(id);

    const { error: rpcError } = await this.db.rpc('delete_kontikki', {
      kontikki_id: id,
    });

    if (!rpcError) {
      return;
    }

    const { error: operatorDeleteError } = await this.db
      .from('kontikki_operators')
      .delete()
      .eq('kontikki_id', id);

    if (operatorDeleteError) {
      throw new BadRequestException(operatorDeleteError.message);
    }

    const { error: deleteError } = await this.db
      .from('kontikkis')
      .delete()
      .eq('id', id);

    if (deleteError) {
      throw new BadRequestException(deleteError.message);
    }
  }

  private readDensity(input: {
    density_run_1_kg_m3?: number | null;
    density_run_2_kg_m3?: number | null;
    density_run_3_kg_m3?: number | null;
    density_run_1_on?: string | null;
    density_run_2_on?: string | null;
    density_run_3_on?: string | null;
    density_video_url?: string | null;
  }): {
    density_run_1_kg_m3: number | null;
    density_run_2_kg_m3: number | null;
    density_run_3_kg_m3: number | null;
    density_run_1_on: string | null;
    density_run_2_on: string | null;
    density_run_3_on: string | null;
    density_video_url: string | null;
    density_measured_on: string | null;
    biochar_bulk_density_kg_m3: number | null;
  } {
    const runs = [
      input.density_run_1_kg_m3,
      input.density_run_2_kg_m3,
      input.density_run_3_kg_m3,
    ];
    const dates = [
      input.density_run_1_on,
      input.density_run_2_on,
      input.density_run_3_on,
    ];
    const video = input.density_video_url?.trim() ?? '';
    const blank =
      runs.every((value) => value == null) &&
      dates.every((value) => !value?.trim()) &&
      !video;
    if (blank) {
      return {
        density_run_1_kg_m3: null,
        density_run_2_kg_m3: null,
        density_run_3_kg_m3: null,
        density_run_1_on: null,
        density_run_2_on: null,
        density_run_3_on: null,
        density_video_url: null,
        density_measured_on: null,
        biochar_bulk_density_kg_m3: null,
      };
    }

    const numbers = runs.map((value) => Number(value));
    const result = conservativeDryBulkDensity(numbers);
    if (!result) {
      throw new BadRequestException(
        'Enter three dry bulk density readings, each between 100 and 700 kg/m³. Their mean minus one standard deviation must stay above zero.',
      );
    }
    const videoUrl = this.driveLink(video);
    if (!videoUrl) {
      throw new BadRequestException(
        'Paste the Google Drive link to the videos of the three density measurements.',
      );
    }
    const runDates = [
      this.readRunDate(dates[0], 'run 1'),
      this.readRunDate(dates[1], 'run 2'),
      this.readRunDate(dates[2], 'run 3'),
    ];

    return {
      density_run_1_kg_m3: numbers[0],
      density_run_2_kg_m3: numbers[1],
      density_run_3_kg_m3: numbers[2],
      density_run_1_on: runDates[0],
      density_run_2_on: runDates[1],
      density_run_3_on: runDates[2],
      density_video_url: videoUrl,
      density_measured_on: runDates.slice().sort().at(-1) ?? null,
      biochar_bulk_density_kg_m3: result.density,
    };
  }

  private readRunDate(value: string | null | undefined, run: string): string {
    const measured = value?.trim().slice(0, 10) ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(measured) || Number.isNaN(Date.parse(measured))) {
      throw new BadRequestException(`Enter the date for ${run}.`);
    }
    return measured;
  }

  private driveLink(value: string): string | null {
    if (!value) return null;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    const host = url.hostname.replace(/^www\./, '');
    if (url.protocol !== 'https:' || (host !== 'drive.google.com' && host !== 'docs.google.com')) {
      return null;
    }
    return url.toString();
  }

  private async refreshBiocharTonnes(): Promise<void> {
    const { error } = await this.db.rpc('refresh_due_rainbow_production_batches');
    if (error) throw new BadRequestException(error.message);
  }

  private requireUseModel(value: unknown): KilnUse {
    if (!isKilnUse(value)) {
      throw new BadRequestException('Choose whether this kiln is used for a hub or for mobile.');
    }
    return value;
  }

  private async assertUseAllowed(clusterId: string, use: KilnUse) {
    const { data, error } = await this.db
      .from('clusters')
      .select('operation_model')
      .eq('id', clusterId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const model = data?.operation_model;
    if (model === 'hub' && use !== 'hub') {
      throw new BadRequestException('A hub cluster can only register hub kilns.');
    }
    if (model === 'mobile' && use !== 'mobile') {
      throw new BadRequestException('A mobile cluster can only register mobile kilns.');
    }
  }

  private validateCoreFields(payload: CreateKontikkiPayload): void {
    if (!payload.kontikki_code?.trim()) {
      throw new BadRequestException('Kontikki code is required.');
    }
    this.requireUseModel(payload.use_model);
    this.boundedLabel(payload.module_id, 'Module ID');
    this.requireNumericPort(payload.port_id);
    if (!payload.cluster_id) {
      throw new BadRequestException('Cluster is required.');
    }
    if (!payload.top_diameter_cm || !payload.bottom_diameter_cm || !payload.depth_cm) {
      throw new BadRequestException('Dimensions are required.');
    }
  }

  private normalizeModuleId(value: string | null | undefined): string | null {
    if (value == null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private boundedLabel(value: string | null | undefined, label: string): string | null {
    const normalized = this.normalizeModuleId(value);
    if (normalized && normalized.length > 128) {
      throw new BadRequestException(`${label} must be 128 characters or fewer.`);
    }
    return normalized;
  }

  private async ensureKontikkiExists(id: string): Promise<{
    cluster_id: string | null;
    module_id: string | null;
    port_id: string | null;
    kontikki_code: string | null;
    kontikki_name: string | null;
    cluster_site_id: string | null;
    use_model: string | null;
  }> {
    const { data, error } = await this.db
      .from('kontikkis')
      .select(
        'id, cluster_id, module_id, port_id, kontikki_code, kontikki_name, cluster_site_id, use_model',
      )
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new BadRequestException(error.message);
    }

    if (!data) {
      throw new NotFoundException('Kontikki not found');
    }

    return {
      cluster_id: (data.cluster_id as string | null) ?? null,
      module_id: (data.module_id as string | null) ?? null,
      port_id: (data.port_id as string | null) ?? null,
      kontikki_code: (data.kontikki_code as string | null) ?? null,
      kontikki_name: (data.kontikki_name as string | null) ?? null,
      cluster_site_id: (data.cluster_site_id as string | null) ?? null,
      use_model: (data.use_model as string | null) ?? null,
    };
  }

  private async resolveSite(
    clusterId: string,
    use: KilnUse,
    siteId: string | null,
    required: boolean,
  ): Promise<string | null> {
    if (use === 'mobile') {
      if (siteId) {
        throw new BadRequestException(
          'A mobile kontikki is not assigned to a hub site.',
        );
      }
      return null;
    }

    const trimmed = siteId?.trim() || null;
    if (!trimmed) {
      if (required) {
        throw new BadRequestException('Choose the hub site for this kontikki.');
      }
      return null;
    }

    const { data, error } = await this.db
      .from('cluster_sites')
      .select('id, cluster_id')
      .eq('id', trimmed)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data || data.cluster_id !== clusterId) {
      throw new BadRequestException('That site is not on this cluster.');
    }
    return trimmed;
  }

  private uniqueViolationMessage(error: {
    code?: string;
    message?: string;
  }): string {
    const message = error.message ?? '';
    if (error.code === '23505' && message.includes('kontikkis_code')) {
      return 'This kiln code is already registered.';
    }
    if (
      error.code === '23505' &&
      (message.includes('kontikkis_module_port') ||
        message.includes('kontikkis_module_id'))
    ) {
      return 'This hardware module and port are already used by another kiln.';
    }
    return message || 'The kontikki could not be saved.';
  }

  private requirePortWhenModuleSet(
    moduleId: string | null,
    portId: string | null,
  ): void {
    if (moduleId && !portId) {
      throw new BadRequestException(
        'Enter the port on this hardware module. Several kilns can share a module, but each port can be used only once.',
      );
    }
  }

  private requireNumericPort(value: string | null | undefined): string | null {
    if (value == null || !String(value).trim()) return null;
    const portId = normalizeKontikkiPortId(value);
    if (!portId) {
      throw new BadRequestException(
        'Port ID must be a number such as 1, 2, 3, or 4.',
      );
    }
    return portId;
  }

  private pairKey(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
  }

  private async assertModulePortFree(
    moduleId: string | null | undefined,
    portId: string | null | undefined,
    exceptId?: string,
  ): Promise<void> {
    const moduleKey = this.pairKey(moduleId);
    if (!moduleKey) return;
    const portKey = this.pairKey(portId);

    const { data, error } = await this.db
      .from('kontikkis')
      .select('id, kontikki_code, module_id, port_id');
    if (error) throw new BadRequestException(error.message);

    const taken = (data ?? []).find((row) => {
      if (exceptId && String(row.id) === exceptId) return false;
      return (
        this.pairKey(row.module_id as string | null) === moduleKey &&
        this.pairKey(row.port_id as string | null) === portKey
      );
    });
    if (!taken) return;

    const code = String(taken.kontikki_code ?? '').trim() || 'another kontikki';
    throw new BadRequestException(
      `This hardware module and port are already used by ${code}.`,
    );
  }

  private async assertKilnCodeFree(code: string, exceptId?: string): Promise<void> {
    const normalized = code.trim();
    if (!normalized || /[%_]/.test(normalized)) {
      const { data, error } = await this.db
        .from('kontikkis')
        .select('id, kontikki_code');
      if (error) throw new BadRequestException(error.message);
      const taken = (data ?? []).some((row) => {
        if (exceptId && String(row.id) === exceptId) return false;
        return String(row.kontikki_code).trim().toLowerCase() === normalized.toLowerCase();
      });
      if (taken) {
        throw new BadRequestException('This kiln code is already registered.');
      }
      return;
    }

    let query = this.db
      .from('kontikkis')
      .select('id')
      .ilike('kontikki_code', normalized)
      .limit(1);
    if (exceptId) query = query.neq('id', exceptId);
    const { data, error } = await query;
    if (error) throw new BadRequestException(error.message);
    if ((data ?? []).length > 0) {
      throw new BadRequestException('This kiln code is already registered.');
    }
  }

  private async assertRainbowModuleId(
    clusterId: string,
    moduleId: string | null | undefined,
  ): Promise<void> {
    const { data, error } = await this.db
      .from('clusters')
      .select('registry')
      .eq('id', clusterId)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (pyrolysisProtocolForRegistry(data?.registry as string | null) !== 'rainbow') {
      return;
    }
    if (!this.normalizeModuleId(moduleId)) {
      throw new BadRequestException(
        'Hardware module ID is required when this kontikki is assigned to a Rainbow cluster.',
      );
    }
  }

  private async syncOperators(
    kontikkiId: string,
    operatorIds: string[],
  ): Promise<void> {
    await this.assertOperatorsStayOnOneModel(kontikkiId, operatorIds);
    const { error: deleteError } = await this.db
      .from('kontikki_operators')
      .delete()
      .eq('kontikki_id', kontikkiId);

    if (deleteError) {
      throw new BadRequestException(deleteError.message);
    }

    if (operatorIds.length === 0) {
      return;
    }

    const { error: insertError } = await this.db
      .from('kontikki_operators')
      .insert(
        operatorIds.map((operator_id) => ({
          kontikki_id: kontikkiId,
          operator_id,
        })),
      );

    if (insertError) {
      throw new BadRequestException(insertError.message);
    }
  }

  private async assertOperatorsStayOnOneModel(
    kontikkiId: string,
    operatorIds: string[],
  ): Promise<void> {
    const uniqueIds = [...new Set(operatorIds.filter(Boolean))];
    if (!uniqueIds.length) return;

    const kiln = await this.db
      .from('kontikkis')
      .select('use_model')
      .eq('id', kontikkiId)
      .maybeSingle();
    if (kiln.error) throw new BadRequestException(kiln.error.message);
    const use = kiln.data?.use_model;
    if (use !== 'hub' && use !== 'mobile') return;
    const other = use === 'hub' ? 'mobile' : 'hub';

    const links = await this.db
      .from('kontikki_operators')
      .select('kontikki_id, operator_id')
      .in('operator_id', uniqueIds);
    if (links.error) throw new BadRequestException(links.error.message);

    const otherKilnIds = [
      ...new Set(
        (links.data ?? [])
          .map((row) => row.kontikki_id as string)
          .filter((id) => id && id !== kontikkiId),
      ),
    ];
    if (!otherKilnIds.length) return;

    const kilns = await this.db
      .from('kontikkis')
      .select('id, use_model, kontikki_code')
      .in('id', otherKilnIds);
    if (kilns.error) throw new BadRequestException(kilns.error.message);

    const conflict = (kilns.data ?? []).find((row) => row.use_model === other);
    if (!conflict) return;
    const code = String(conflict.kontikki_code ?? '').trim() || 'another kontikki';
    throw new BadRequestException(
      `An operator on a ${other} kontikki cannot also be on a ${use} kontikki. ${code} is already ${other}.`,
    );
  }

  private async updatePhotoFields(
    kontikkiId: string,
    topPhotoUrls: string[],
    bottomPhotoUrls: string[],
  ): Promise<void> {
    const legacyPayload = {
      top_photo_url: topPhotoUrls[0] ?? null,
      side_photo_url: bottomPhotoUrls[0] ?? null,
    };

    const fullPayload = {
      ...legacyPayload,
      top_photo_urls: topPhotoUrls,
      bottom_photo_urls: bottomPhotoUrls,
    };

    const { error } = await this.db
      .from('kontikkis')
      .update(fullPayload)
      .eq('id', kontikkiId);

    if (!error) {
      return;
    }

    const message = error.message ?? '';
    if (
      message.includes('top_photo_urls') ||
      message.includes('bottom_photo_urls') ||
      message.includes('schema cache')
    ) {
      const { error: legacyError } = await this.db
        .from('kontikkis')
        .update(legacyPayload)
        .eq('id', kontikkiId);

      if (legacyError) {
        throw new BadRequestException(legacyError.message);
      }
      return;
    }

    throw new BadRequestException(error.message);
  }
}
