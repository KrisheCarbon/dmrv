import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canAccessMobileApp,
  canAccessWebPortal,
  escapeIlikeExact,
  isPackedBagComplete,
  normalizeBagQrCode,
  packableKilnRunId,
  packedBagExtraQrCodes,
  qrLookupValues,
  packedBagWeightKg,
  type CreatePackedBagPayload,
  type PackableKilnRun,
  type PackedBagRecord,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';
import { assertSupervisorCannotEnter } from '../farms/farm-visibility';
import { MobileNetworkService } from '../mobile-network/mobile-network.service';

@Injectable()
export class PackedBagsService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly mobileNetworkService: MobileNetworkService,
  ) {}

  async listBags(user: AuthenticatedUser): Promise<PackedBagRecord[]> {
    if (canAccessWebPortal(user.role)) {
      const { data, error } = await this.db
        .from('packed_biochar_bags')
        .select('*, users:operator_id(full_name)')
        .order('packed_at', { ascending: false });
      if (error) throw new BadRequestException(error.message);
      return (data ?? []).map((row) => this.mapBag(row as Record<string, unknown>));
    }

    this.assertMobileAccess(user);
    const { data, error } = await this.db
      .from('packed_biochar_bags')
      .select('*')
      .eq('operator_id', user.id)
      .order('packed_at', { ascending: false });
    if (error) throw new BadRequestException(error.message);
    return (data ?? []).map((row) => this.mapBag(row as Record<string, unknown>));
  }

  async findByQr(user: AuthenticatedUser, code: string): Promise<PackedBagRecord | null> {
    this.assertMobileAccess(user);
    for (const candidate of qrLookupValues(code)) {
      const { data, error } = await this.db
        .from('packed_biochar_bags')
        .select('*')
        .ilike('qr_code', escapeIlikeExact(candidate))
        .limit(1);
      if (error) throw new BadRequestException(error.message);
      const row = data?.[0] as Record<string, unknown> | undefined;
      if (row) return this.mapBag(row);
      const extra = await this.db
        .from('packed_biochar_bags')
        .select('*')
        .contains('extra_qr_codes', [candidate])
        .limit(1);
      if (extra.error) throw new BadRequestException(extra.error.message);
      const extraRow = extra.data?.[0] as Record<string, unknown> | undefined;
      if (extraRow) return this.mapBag(extraRow);
    }
    return null;
  }

  async createBag(user: AuthenticatedUser, payload: CreatePackedBagPayload): Promise<PackedBagRecord> {
    this.assertMobileAccess(user);
    assertSupervisorCannotEnter(user, 'packing');
    const qr = normalizeBagQrCode(payload.qr_code);
    const extraQrCodes = packedBagExtraQrCodes(payload.extra_qr_codes);
    const weight = packedBagWeightKg(payload.weight_kg);
    if (!qr) throw new BadRequestException('Scan the bag QR.');
    if (weight == null) throw new BadRequestException('Enter the bag weight in kilograms.');
    if (
      !isPackedBagComplete({
        ...payload,
        qr_code: qr,
        weight_kg: weight,
        pyrolysis_batch_id: payload.pyrolysis_batch_id,
        pack_photo_url: payload.pack_photo_url,
        weigh_photo_url: payload.weigh_photo_url,
      })
    ) {
      throw new BadRequestException(
        'Select the kiln run, scan the QR, photograph the bag with the QR, photograph the weighing, and enter the weight.',
      );
    }

    const existing = await this.findByQr(user, qr);
    if (existing) throw new BadRequestException('This bag QR is already packed.');

    const kilnRun = await this.requirePackableKilnRun(user, payload.pyrolysis_batch_id);
    const packedPayload: CreatePackedBagPayload = {
      ...payload,
      pyrolysis_batch_id: kilnRun.id,
      protocol: kilnRun.protocol,
      kontikki_code: kilnRun.kontikki_code,
      batch_number: packableKilnRunId(kilnRun),
    };
    const label = await this.resolveProductionLabel(packedPayload);

    const { data, error } = await this.db
      .from('packed_biochar_bags')
      .insert({
        operator_id: user.id,
        qr_code: qr,
        extra_qr_codes: extraQrCodes,
        weight_kg: weight,
        production_batch_label: label,
        pyrolysis_batch_id: kilnRun.id,
        protocol: kilnRun.protocol,
        kontikki_code: kilnRun.kontikki_code,
        batch_number: packableKilnRunId(kilnRun),
        qr_photo_url: payload.qr_photo_url ?? null,
        qr_photo_metadata: payload.qr_photo_metadata ?? null,
        pack_photo_url: payload.pack_photo_url ?? null,
        pack_photo_metadata: payload.pack_photo_metadata ?? null,
        weigh_photo_url: payload.weigh_photo_url ?? null,
        weigh_photo_metadata: payload.weigh_photo_metadata ?? null,
        packed_at: payload.packed_at,
      })
      .select('*')
      .single();

    if (error || !data) {
      if (error?.code === '23505') {
        throw new BadRequestException('This bag QR is already packed.');
      }
      throw new BadRequestException(error?.message ?? 'Could not save the packed bag.');
    }

    return this.mapBag(data as Record<string, unknown>);
  }

  async listPackableKilnRuns(user: AuthenticatedUser): Promise<PackableKilnRun[]> {
    this.assertMobileAccess(user);
    const overview = await this.mobileNetworkService.getOverview(user);
    const hubKontikkiIds = overview.kontikkis
      .filter((row) => row.use_model !== 'mobile')
      .map((row) => row.id);
    if (hubKontikkiIds.length === 0) return [];

    const byId = new Map<string, PackableKilnRun>();
    const rainbow = await this.listSubmittedRainbowRuns(hubKontikkiIds);
    const csi = await this.listCompletedCsiRuns(hubKontikkiIds);
    for (const run of [...rainbow, ...csi]) {
      if (!byId.has(run.id)) byId.set(run.id, run);
    }
    return [...byId.values()].sort((left, right) =>
      packableKilnRunId(left).localeCompare(packableKilnRunId(right)),
    );
  }

  private async requirePackableKilnRun(
    user: AuthenticatedUser,
    batchId: string | null | undefined,
  ): Promise<PackableKilnRun> {
    const id = batchId?.trim();
    if (!id) throw new BadRequestException('Select the kiln run this bag comes from.');
    const runs = await this.listPackableKilnRuns(user);
    const run = runs.find((item) => item.id === id);
    if (!run) {
      throw new BadRequestException(
        'That kiln run is not available for packing. Choose a synced kiln run.',
      );
    }
    return run;
  }

  private async listSubmittedRainbowRuns(kontikkiIds: string[]): Promise<PackableKilnRun[]> {
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select(
        'id, kontikki_id, kontikki_code, batch_number, generated_batch_code, kiln_run_code, production_batch_id, submission_status',
      )
      .eq('submission_status', 'submitted')
      .in('kontikki_id', kontikkiIds)
      .order('created_at', { ascending: false });
    if (error) throw new BadRequestException(error.message);
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      kiln_run_code: (row.kiln_run_code as string) ?? null,
      kontikki_id: String(row.kontikki_id),
      kontikki_code: String(row.kontikki_code ?? ''),
      batch_number: (row.batch_number as string) ?? null,
      generated_batch_code: (row.generated_batch_code as string) ?? null,
      protocol: 'rainbow' as const,
      production_batch_id: (row.production_batch_id as string) ?? null,
    }));
  }

  private async listCompletedCsiRuns(kontikkiIds: string[]): Promise<PackableKilnRun[]> {
    const { data, error } = await this.db
      .from('csi_pyrolysis_batches')
      .select(
        'id, kontikki_id, kontikki_code, batch_number, generated_batch_code, pyrolysis_completed, submission_status',
      )
      .eq('pyrolysis_completed', true)
      .eq('submission_status', 'submitted')
      .in('kontikki_id', kontikkiIds)
      .order('created_at', { ascending: false });
    if (error) throw new BadRequestException(error.message);
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      kiln_run_code: null,
      kontikki_id: String(row.kontikki_id),
      kontikki_code: String(row.kontikki_code ?? ''),
      batch_number: (row.batch_number as string) ?? null,
      generated_batch_code: (row.generated_batch_code as string) ?? null,
      protocol: 'csi' as const,
    }));
  }

  private async resolveProductionLabel(payload: CreatePackedBagPayload): Promise<string | null> {
    const fallback = payload.production_batch_label?.trim() || payload.batch_number?.trim() || null;
    const batchId = payload.pyrolysis_batch_id;
    if (!batchId) return fallback;

    if (payload.protocol === 'rainbow') {
      const { data } = await this.db
        .from('rainbow_pyrolysis_batches')
        .select('batch_number, generated_batch_code, production_batch_id')
        .eq('id', batchId)
        .maybeSingle();
      const row = data as Record<string, unknown> | null;
      if (!row) return fallback;
      const productionId = row.production_batch_id as string | null;
      if (productionId) {
        const production = await this.db
          .from('rainbow_production_batches')
          .select('batch_code')
          .eq('id', productionId)
          .maybeSingle();
        const code = (production.data as { batch_code?: string } | null)?.batch_code;
        if (code) return code;
      }
      return (
        (row.generated_batch_code as string | null) ||
        (row.batch_number as string | null) ||
        fallback
      );
    }

    const { data } = await this.db
      .from('csi_pyrolysis_batches')
      .select('batch_number, generated_batch_code')
      .eq('id', batchId)
      .maybeSingle();
    const row = data as Record<string, unknown> | null;
    if (!row) return fallback;
    return (row.batch_number as string | null) || (row.generated_batch_code as string | null) || fallback;
  }

  private assertMobileAccess(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('This account cannot pack biochar.');
    }
  }

  private mapBag(row: Record<string, unknown>): PackedBagRecord {
    return {
      id: String(row.id),
      operator_id: String(row.operator_id),
      qr_code: String(row.qr_code),
      extra_qr_codes: packedBagExtraQrCodes(
        Array.isArray(row.extra_qr_codes) ? (row.extra_qr_codes as string[]) : [],
      ),
      weight_kg: Number(row.weight_kg),
      production_batch_label: (row.production_batch_label as string) ?? null,
      pyrolysis_batch_id: (row.pyrolysis_batch_id as string) ?? null,
      protocol: (row.protocol as string) ?? null,
      kontikki_code: (row.kontikki_code as string) ?? null,
      batch_number: (row.batch_number as string) ?? null,
      qr_photo_url: (row.qr_photo_url as string) ?? null,
      qr_photo_metadata: (row.qr_photo_metadata as PackedBagRecord['qr_photo_metadata']) ?? null,
      pack_photo_url: (row.pack_photo_url as string) ?? null,
      pack_photo_metadata: (row.pack_photo_metadata as PackedBagRecord['pack_photo_metadata']) ?? null,
      weigh_photo_url: (row.weigh_photo_url as string) ?? null,
      weigh_photo_metadata:
        (row.weigh_photo_metadata as PackedBagRecord['weigh_photo_metadata']) ?? null,
      packed_at: String(row.packed_at),
      operator_name: this.operatorName(row),
      created_at: row.created_at as string | undefined,
      updated_at: row.updated_at as string | undefined,
    };
  }

  private operatorName(row: Record<string, unknown>): string | null {
    const linked = row.users;
    const operator = (Array.isArray(linked) ? linked[0] : linked) as
      | { full_name?: string | null }
      | null
      | undefined;
    const name = operator?.full_name?.trim();
    return name || null;
  }
}
