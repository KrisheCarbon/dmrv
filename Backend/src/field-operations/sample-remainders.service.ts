import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  PRODUCTION_BATCH_SAMPLE_BUCKET,
  PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
  readRemainderKilograms,
  readStoredDocument,
  remainderBlockReason,
  remainderRemainingKg,
  type SampleRemainderApplicationRecord,
  type SampleRemainderSource,
  type SampleRemainderStock,
  type StoredDocumentInput,
} from '@krishecarbon/shared';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DATABASE_CLIENT } from '../database/database.module';
import { ObjectStorageService } from '../object-storage/object-storage.service';

interface SiteSampleRow {
  id: string;
  production_batch_id: string;
  cluster_site_id: string | null;
  remainder_kg: number | string | null;
}

interface BatchSampleRow {
  id: string;
  production_batch_id: string;
  retention_kg: number | string | null;
  retention_until: string;
  lab_report: unknown;
}

interface SiteRow {
  production_batch_id: string;
  batch_code: string;
  cluster_name: string;
  site_name: string;
  site_key: string;
}

interface ApplicationRow {
  id: string;
  source: SampleRemainderSource;
  site_composite_sample_id: string | null;
  production_batch_sample_id: string | null;
  weight_kg: number | string;
  farm_id: string;
  farmer_name: string;
  applied_on: string;
  notes: string | null;
  proof: unknown;
}

const UUID = /^[0-9a-f-]{36}$/i;

@Injectable()
export class SampleRemaindersService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly files: ObjectStorageService,
  ) {}

  async list(user: AuthenticatedUser): Promise<SampleRemainderStock[]> {
    this.assertView(user);
    const [siteSamples, batchSamples, sites, applications] = await Promise.all([
      this.siteSamples(),
      this.batchSamples(),
      this.sites(),
      this.applications(),
    ]);
    const siteByKey = new Map(sites.map((site) => [`${site.production_batch_id}:${site.site_key}`, site]));
    const batchById = new Map<string, SiteRow>();
    for (const site of sites) {
      if (!batchById.has(site.production_batch_id)) batchById.set(site.production_batch_id, site);
    }
    const reportByBatch = new Map(
      batchSamples.map((sample) => [sample.production_batch_id, Boolean(asRecord(sample.lab_report))]),
    );
    const today = todayInKolkata();
    const stocks: SampleRemainderStock[] = [];

    for (const sample of siteSamples) {
      const site = siteByKey.get(`${sample.production_batch_id}:${sample.cluster_site_id ?? 'unassigned'}`);
      const batch = batchById.get(sample.production_batch_id);
      const applied = applications.filter((row) => row.site_composite_sample_id === sample.id);
      stocks.push(
        await this.stock({
          source: 'site_pile',
          stockId: sample.id,
          productionBatchId: sample.production_batch_id,
          batchCode: site?.batch_code ?? batch?.batch_code ?? 'Batch',
          clusterName: site?.cluster_name ?? batch?.cluster_name ?? 'Cluster',
          siteName: site?.site_name ?? 'Site',
          weighedKg: asKg(sample.remainder_kg),
          retentionUntil: null,
          reportUploaded: reportByBatch.get(sample.production_batch_id) === true,
          today,
          applications: applied,
        }),
      );
    }

    for (const sample of batchSamples) {
      const batch = batchById.get(sample.production_batch_id);
      const applied = applications.filter((row) => row.production_batch_sample_id === sample.id);
      stocks.push(
        await this.stock({
          source: 'retention',
          stockId: sample.id,
          productionBatchId: sample.production_batch_id,
          batchCode: batch?.batch_code ?? 'Batch',
          clusterName: batch?.cluster_name ?? 'Cluster',
          siteName: null,
          weighedKg: asKg(sample.retention_kg),
          retentionUntil: String(sample.retention_until).slice(0, 10),
          reportUploaded: Boolean(asRecord(sample.lab_report)),
          today,
          applications: applied,
        }),
      );
    }

    stocks.sort((left, right) => {
      if (left.eligible !== right.eligible) return left.eligible ? -1 : 1;
      return left.batch_code.localeCompare(right.batch_code);
    });
    return stocks;
  }

  async searchFarms(user: AuthenticatedUser, query: string): Promise<Array<{ id: string; farmer_name: string; village: string | null }>> {
    this.assertCollect(user);
    const text = query.trim().replace(/[%_]/g, "");
    if (text.length < 2) return [];
    const { data, error } = await this.db
      .from('farms')
      .select('id, farmer_name, village')
      .ilike('farmer_name', `%${text}%`)
      .limit(20);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as Array<{ id: string; farmer_name: string; village: string | null }>;
  }

  async weigh(user: AuthenticatedUser, body: unknown): Promise<SampleRemainderStock> {
    this.assertCollect(user);
    const input = this.readTarget(body);
    const kilograms = readRemainderKilograms(
      body && typeof body === 'object' ? (body as Record<string, unknown>).weight_kg : null,
    );
    if (!kilograms.ok) throw new BadRequestException(kilograms.error);
    const applied = await this.appliedKg(input.source, input.stockId);
    if (kilograms.value + 0.0001 < applied) {
      throw new BadRequestException('The pile cannot weigh less than the biochar already applied.');
    }
    if (input.source === 'site_pile') {
      const { error } = await this.db
        .from('rainbow_site_composite_samples')
        .update({ remainder_kg: kilograms.value })
        .eq('id', input.stockId);
      if (error) throw new BadRequestException(error.message);
    } else {
      const { error } = await this.db
        .from('rainbow_production_batch_samples')
        .update({ retention_kg: kilograms.value })
        .eq('id', input.stockId);
      if (error) throw new BadRequestException(error.message);
    }
    const stocks = await this.list(user);
    const match = stocks.find((stock) => stock.source === input.source && stock.stock_id === input.stockId);
    if (!match) throw new NotFoundException('The weighed pile could not be read back.');
    return match;
  }

  async apply(user: AuthenticatedUser, body: unknown): Promise<SampleRemainderStock> {
    this.assertCollect(user);
    const input = this.readApply(body);
    this.assertOwnedPath(input.proof.path, user.id);
    const target = await this.loadTarget(input.source, input.stockId);
    const applied = await this.appliedKg(input.source, input.stockId);
    const reason = remainderBlockReason({
      source: input.source,
      reportUploaded: target.reportUploaded,
      retentionUntil: target.retentionUntil,
      today: todayInKolkata(),
      weighedKg: target.weighedKg,
      appliedKg: applied,
    });
    if (reason) throw new BadRequestException(reason);
    const remaining = remainderRemainingKg(target.weighedKg, applied) ?? 0;
    if (input.weightKg > remaining + 0.0001) {
      throw new BadRequestException(`Only ${remaining} kg of this pile is still unapplied.`);
    }
    const farm = await this.farm(input.farmId);
    const { error } = await this.db.from('rainbow_sample_remainder_applications').insert({
      source: input.source,
      site_composite_sample_id: input.source === 'site_pile' ? input.stockId : null,
      production_batch_sample_id: input.source === 'retention' ? input.stockId : null,
      production_batch_id: target.productionBatchId,
      weight_kg: input.weightKg,
      farm_id: farm.id,
      farmer_name: farm.farmer_name,
      applied_on: input.appliedOn,
      latitude: input.latitude,
      longitude: input.longitude,
      notes: input.notes,
      proof: input.proof,
      created_by: user.id,
    });
    if (error) throw new BadRequestException(error.message);
    const stocks = await this.list(user);
    const match = stocks.find((stock) => stock.source === input.source && stock.stock_id === input.stockId);
    if (!match) throw new NotFoundException('The application could not be read back.');
    return match;
  }

  private async stock(input: {
    source: SampleRemainderSource;
    stockId: string;
    productionBatchId: string;
    batchCode: string;
    clusterName: string;
    siteName: string | null;
    weighedKg: number | null;
    retentionUntil: string | null;
    reportUploaded: boolean;
    today: string;
    applications: ApplicationRow[];
  }): Promise<SampleRemainderStock> {
    const appliedKg = roundKg(input.applications.reduce((sum, row) => sum + Number(row.weight_kg), 0));
    const blocked = remainderBlockReason({
      source: input.source,
      reportUploaded: input.reportUploaded,
      retentionUntil: input.retentionUntil,
      today: input.today,
      weighedKg: input.weighedKg,
      appliedKg,
    });
    const applications: SampleRemainderApplicationRecord[] = [];
    for (const row of input.applications) {
      const proof = asRecord(row.proof);
      applications.push({
        id: row.id,
        weight_kg: Number(row.weight_kg),
        farmer_name: row.farmer_name,
        farm_id: row.farm_id,
        applied_on: String(row.applied_on).slice(0, 10),
        notes: row.notes,
        signed_url: proof
          ? await this.files.sign(PRODUCTION_BATCH_SAMPLE_BUCKET, String(proof.path ?? ''), 60 * 60)
          : null,
      });
    }
    return {
      source: input.source,
      stock_id: input.stockId,
      production_batch_id: input.productionBatchId,
      batch_code: input.batchCode,
      cluster_name: input.clusterName,
      site_name: input.siteName,
      weighed_kg: input.weighedKg,
      applied_kg: appliedKg,
      remaining_kg: remainderRemainingKg(input.weighedKg, appliedKg),
      eligible: blocked == null,
      blocked_reason: blocked,
      applications,
    };
  }

  private async loadTarget(
    source: SampleRemainderSource,
    stockId: string,
  ): Promise<{ productionBatchId: string; weighedKg: number | null; retentionUntil: string | null; reportUploaded: boolean }> {
    if (source === 'site_pile') {
      const { data, error } = await this.db
        .from('rainbow_site_composite_samples')
        .select('id, production_batch_id, remainder_kg')
        .eq('id', stockId)
        .maybeSingle();
      if (error) throw new BadRequestException(error.message);
      if (!data) throw new NotFoundException('That site pile was not found.');
      const row = data as SiteSampleRow;
      const report = await this.batchHasReport(row.production_batch_id);
      return {
        productionBatchId: row.production_batch_id,
        weighedKg: asKg(row.remainder_kg),
        retentionUntil: null,
        reportUploaded: report,
      };
    }
    const { data, error } = await this.db
      .from('rainbow_production_batch_samples')
      .select('id, production_batch_id, retention_kg, retention_until, lab_report')
      .eq('id', stockId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('That retention pile was not found.');
    const row = data as BatchSampleRow;
    return {
      productionBatchId: row.production_batch_id,
      weighedKg: asKg(row.retention_kg),
      retentionUntil: String(row.retention_until).slice(0, 10),
      reportUploaded: Boolean(asRecord(row.lab_report)),
    };
  }

  private async batchHasReport(productionBatchId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('rainbow_production_batch_samples')
      .select('lab_report')
      .eq('production_batch_id', productionBatchId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    return Boolean(asRecord((data as { lab_report?: unknown } | null)?.lab_report));
  }

  private async appliedKg(source: SampleRemainderSource, stockId: string): Promise<number> {
    const column = source === 'site_pile' ? 'site_composite_sample_id' : 'production_batch_sample_id';
    const { data, error } = await this.db
      .from('rainbow_sample_remainder_applications')
      .select('weight_kg')
      .eq(column, stockId);
    if (error) throw new BadRequestException(error.message);
    return roundKg(
      ((data ?? []) as Array<{ weight_kg: number | string }>).reduce(
        (sum, row) => sum + Number(row.weight_kg),
        0,
      ),
    );
  }

  private async farm(farmId: string): Promise<{ id: string; farmer_name: string }> {
    const { data, error } = await this.db
      .from('farms')
      .select('id, farmer_name')
      .eq('id', farmId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const name = typeof data?.farmer_name === 'string' ? data.farmer_name.trim() : '';
    if (!data || !name) throw new BadRequestException('Choose the farmer this biochar is applied to.');
    return { id: String(data.id), farmer_name: name };
  }

  private readTarget(body: unknown): { source: SampleRemainderSource; stockId: string } {
    if (!body || typeof body !== 'object') throw new BadRequestException('Choose the pile to weigh.');
    const row = body as Record<string, unknown>;
    const source = row.source === 'site_pile' || row.source === 'retention' ? row.source : null;
    const stockId = typeof row.stock_id === 'string' ? row.stock_id : '';
    if (!source || !UUID.test(stockId)) throw new BadRequestException('Choose the pile to weigh.');
    return { source, stockId };
  }

  private readApply(body: unknown): {
    source: SampleRemainderSource;
    stockId: string;
    weightKg: number;
    farmId: string;
    appliedOn: string;
    latitude: number;
    longitude: number;
    notes: string | null;
    proof: StoredDocumentInput;
  } {
    const target = this.readTarget(body);
    const row = body as Record<string, unknown>;
    const kilograms = readRemainderKilograms(row.weight_kg);
    if (!kilograms.ok) throw new BadRequestException(kilograms.error);
    const farmId = typeof row.farm_id === 'string' ? row.farm_id : '';
    if (!UUID.test(farmId)) throw new BadRequestException('Choose the farmer this biochar is applied to.');
    const appliedOn = typeof row.applied_on === 'string' ? row.applied_on.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(appliedOn)) {
      throw new BadRequestException('Enter the day the biochar was applied.');
    }
    const latitude = Number(row.latitude);
    const longitude = Number(row.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      throw new BadRequestException('The application needs a GPS location.');
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new BadRequestException('The application needs a GPS location.');
    }
    const proof = readStoredDocument(row.proof, PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES);
    if (!proof.ok) throw new BadRequestException(proof.error);
    if (proof.value.latitude == null || proof.value.longitude == null || !proof.value.captured_at) {
      throw new BadRequestException('The application photo needs a time and a GPS location.');
    }
    const notes = typeof row.notes === 'string' && row.notes.trim() ? row.notes.trim().slice(0, 500) : null;
    return {
      ...target,
      weightKg: kilograms.value,
      farmId,
      appliedOn,
      latitude,
      longitude,
      notes,
      proof: proof.value,
    };
  }

  private assertOwnedPath(path: string, userId: string): void {
    if (!path.startsWith(`${userId}/`) || path.includes('..')) {
      throw new BadRequestException('A file was not uploaded from this account.');
    }
  }

  private async siteSamples(): Promise<SiteSampleRow[]> {
    const { data, error } = await this.db
      .from('rainbow_site_composite_samples')
      .select('id, production_batch_id, cluster_site_id, remainder_kg')
      .order('collected_at', { ascending: false })
      .limit(500);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as SiteSampleRow[];
  }

  private async batchSamples(): Promise<BatchSampleRow[]> {
    const { data, error } = await this.db
      .from('rainbow_production_batch_samples')
      .select('id, production_batch_id, retention_kg, retention_until, lab_report')
      .order('collected_at', { ascending: false })
      .limit(500);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as BatchSampleRow[];
  }

  private async sites(): Promise<SiteRow[]> {
    const { data, error } = await this.db
      .from('closed_rainbow_production_batch_sites')
      .select('production_batch_id, batch_code, cluster_name, site_name, site_key')
      .limit(1000);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as SiteRow[];
  }

  private async applications(): Promise<ApplicationRow[]> {
    const { data, error } = await this.db
      .from('rainbow_sample_remainder_applications')
      .select(
        'id, source, site_composite_sample_id, production_batch_sample_id, weight_kg, farm_id, farmer_name, applied_on, notes, proof',
      )
      .order('applied_on', { ascending: false })
      .limit(1000);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as ApplicationRow[];
  }

  private assertView(user: AuthenticatedUser) {
    if (!canViewSiteCompositeSample(user.role)) {
      throw new ForbiddenException('You cannot view sample remainders.');
    }
  }

  private assertCollect(user: AuthenticatedUser) {
    if (!canCollectSiteCompositeSample(user.role)) {
      throw new ForbiddenException('Only a kiln supervisor or an admin can record this.');
    }
  }
}

function asKg(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundKg(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  const source = typeof value === 'string' ? parseJson(value) : value;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  return source as Record<string, unknown>;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function todayInKolkata(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}
