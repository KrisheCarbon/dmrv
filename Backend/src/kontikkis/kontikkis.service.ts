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
  isDmrvViewer,
  isKilnUse,
  nextKilnUseHistory,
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
  module_id: string | null;
  status: KontikkiStatus;
  biochar_producer_id: string | null;
  kp_number: string | null;
  top_diameter_cm: number | null;
  bottom_diameter_cm: number | null;
  depth_cm: number | null;
  capacity: number | null;
  top_photo_url: string | null;
  side_photo_url: string | null;
  top_photo_urls?: string[] | null;
  bottom_photo_urls?: string[] | null;
  plan_pdf_url: string | null;
  use_model?: KilnUse | null;
  use_history?: KilnUsePeriod[];
  created_at?: string;
  updated_at?: string;
  biochar_producer?:
    | { id: string; name?: string; producer_code?: string | null }
    | { id: string; name?: string; producer_code?: string | null }[]
    | null;
  kontikki_operators?: KontikkiOperatorAssignment[];
}

export interface CreateKontikkiPayload {
  kontikki_code: string;
  module_id?: string | null;
  biochar_producer_id: string;
  status: KontikkiStatus;
  top_diameter_cm: number;
  bottom_diameter_cm: number;
  depth_cm: number;
  capacity: number;
  operator_ids?: string[];
  plan_pdf_url?: string | null;
  top_photo_urls?: string[];
  bottom_photo_urls?: string[];
  use_model: KilnUse;
}

export interface UpdateKontikkiPayload {
  kontikki_code?: string;
  module_id?: string | null;
  biochar_producer_id?: string;
  status?: KontikkiStatus;
  top_diameter_cm?: number;
  bottom_diameter_cm?: number;
  depth_cm?: number;
  capacity?: number;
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
  module_id,
  status,
  capacity,
  top_diameter_cm,
  bottom_diameter_cm,
  depth_cm,
  biochar_producer_id,
  use_model,
  biochar_producer:biochar_producers (
    id,
    name
  ),
  ${KONTIKKI_OPERATORS_SELECT}
`;

const KONTIKKI_DETAIL_SELECT = `
  id,
  kontikki_code,
  module_id,
  status,
  kp_number,
  biochar_producer_id,
  biochar_producer:biochar_producers (
    id,
    name,
    producer_code,
    registry
  ),
  ${KONTIKKI_OPERATORS_SELECT},
  top_diameter_cm,
  bottom_diameter_cm,
  depth_cm,
  capacity,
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
    biocharProducerId?: string,
    operatorId?: string,
  ): Promise<KontikkiRecord[]> {
    this.assertCanView(user);

    let query = this.db
      .from('kontikkis')
      .select(KONTIKKI_LIST_SELECT)
      .order('created_at', { ascending: false });

    if (biocharProducerId) {
      query = query.eq('biochar_producer_id', biocharProducerId);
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
    await this.assertKilnCodeFree(payload.kontikki_code);
    await this.assertRainbowModuleId(
      payload.biochar_producer_id,
      payload.module_id,
    );

    const {
      operator_ids = [],
      top_photo_urls,
      bottom_photo_urls,
      plan_pdf_url,
      use_model,
      ...row
    } = payload;
    const useModel = this.requireUseModel(use_model);
    await this.assertUseAllowed(payload.biochar_producer_id, useModel);
    const openedAt = new Date().toISOString();

    const { data, error } = await this.db
      .from('kontikkis')
      .insert({
        ...row,
        module_id: this.normalizeModuleId(row.module_id),
        kp_number: null,
        top_photo_url: null,
        side_photo_url: null,
        plan_pdf_url: plan_pdf_url ?? null,
        use_model: useModel,
        use_history: nextKilnUseHistory([], useModel, openedAt),
      })
      .select('id')
      .single();

    if (error) {
      if (error.code === '23505' && error.message.includes('kontikkis_code')) {
        throw new BadRequestException('This kiln code is already registered.');
      }
      throw new BadRequestException(error.message);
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
      ...row
    } = payload;

    const nextProducerId =
      row.biochar_producer_id ?? existing.biochar_producer_id;
    if (use_model !== undefined) {
      const useModel = this.requireUseModel(use_model);
      if (nextProducerId) await this.assertUseAllowed(nextProducerId, useModel);
      const current = await this.db
        .from('kontikkis')
        .select('use_model, use_history')
        .eq('id', id)
        .maybeSingle();
      if (current.error) throw new BadRequestException(current.error.message);
      const changedAt = new Date().toISOString();
      Object.assign(row, {
        use_model: useModel,
        use_history: nextKilnUseHistory(current.data?.use_history, useModel, changedAt),
      });
    }
    const nextModuleId =
      'module_id' in row ? row.module_id : existing.module_id;
    if (nextProducerId) {
      await this.assertRainbowModuleId(nextProducerId, nextModuleId);
    }
    if (row.kontikki_code?.trim()) {
      await this.assertKilnCodeFree(row.kontikki_code, id);
    }

    if (Object.keys(row).length > 0) {
      const updateRow = { ...row };
      if ('module_id' in updateRow) {
        updateRow.module_id = this.normalizeModuleId(updateRow.module_id);
      }

      const { error } = await this.db
        .from('kontikkis')
        .update(updateRow)
        .eq('id', id);

      if (error) {
        if (error.code === '23505' && error.message.includes('kontikkis_code')) {
          throw new BadRequestException('This kiln code is already registered.');
        }
        throw new BadRequestException(error.message);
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

  private requireUseModel(value: unknown): KilnUse {
    if (!isKilnUse(value)) {
      throw new BadRequestException('Choose whether this kiln is used for a hub or for mobile.');
    }
    return value;
  }

  private async assertUseAllowed(producerId: string, use: KilnUse) {
    const { data, error } = await this.db
      .from('biochar_producers')
      .select('operation_model')
      .eq('id', producerId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const model = data?.operation_model;
    if (model === 'hub' && use !== 'hub') {
      throw new BadRequestException('A hub zone can only register hub kilns.');
    }
    if (model === 'mobile' && use !== 'mobile') {
      throw new BadRequestException('A mobile zone can only register mobile kilns.');
    }
  }

  private validateCoreFields(payload: CreateKontikkiPayload): void {
    if (!payload.kontikki_code?.trim()) {
      throw new BadRequestException('Kontikki code is required.');
    }
    this.requireUseModel(payload.use_model);
    if (payload.module_id !== undefined && payload.module_id !== null) {
      const normalized = this.normalizeModuleId(payload.module_id);
      if (normalized && normalized.length > 128) {
        throw new BadRequestException('Module ID must be 128 characters or fewer.');
      }
    }
    if (!payload.biochar_producer_id) {
      throw new BadRequestException('Producer is required.');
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

  private async ensureKontikkiExists(id: string): Promise<{
    biochar_producer_id: string | null;
    module_id: string | null;
  }> {
    const { data, error } = await this.db
      .from('kontikkis')
      .select('id, biochar_producer_id, module_id')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      throw new BadRequestException(error.message);
    }

    if (!data) {
      throw new NotFoundException('Kontikki not found');
    }

    return {
      biochar_producer_id: (data.biochar_producer_id as string | null) ?? null,
      module_id: (data.module_id as string | null) ?? null,
    };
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
    producerId: string,
    moduleId: string | null | undefined,
  ): Promise<void> {
    const { data, error } = await this.db
      .from('biochar_producers')
      .select('registry')
      .eq('id', producerId)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (pyrolysisProtocolForRegistry(data?.registry as string | null) !== 'rainbow') {
      return;
    }
    if (!this.normalizeModuleId(moduleId)) {
      throw new BadRequestException(
        'Hardware module ID is required when this kontikki is assigned to a Rainbow producer.',
      );
    }
  }

  private async syncOperators(
    kontikkiId: string,
    operatorIds: string[],
  ): Promise<void> {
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
