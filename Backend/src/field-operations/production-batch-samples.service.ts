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
  PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES,
  SITE_COMPOSITE_SAMPLE_BUCKET,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
  listProductionBatchSamplePhotos,
  listStoredSiteCompositeSamplePhotos,
  matchSiteSampleQrs,
  productionBatchCloseReason,
  productionBatchRetentionUntil,
  productionBatchSampleStatus,
  readLabReport,
  readProductionBatchSamplePhotos,
  readSampleQrCode,
  siteCompositeSampleStepCopy,
  readStoredDocument,
  productionBatchSampleStepCopy,
  type ProductionBatchSampleDetail,
  type ProductionBatchSamplePhotoInput,
  type ProductionBatchSamplePhotoRecord,
  type ProductionBatchSampleRecord,
  type ProductionBatchSampleStatus,
  type ProductionBatchSampleSummary,
  type ProductionBatchSiteProgress,
  type SiteCompositeSamplePhotoInput,
  type StoredDocumentInput,
} from '@krishecarbon/shared';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DATABASE_CLIENT } from '../database/database.module';
import { ObjectStorageService } from '../object-storage/object-storage.service';

interface SiteRow {
  production_batch_id: string;
  batch_code: string;
  site_name: string;
  zone_site_id: string | null;
  site_key: string;
  feedstock_name: string;
  zone_name: string;
  started_on: string;
  ended_on: string;
  dry_biochar_tonnes: number | string;
  run_count: number | string;
}

interface SiteSampleRow {
  id: string;
  production_batch_id: string;
  zone_site_id: string | null;
  collector_name: string;
  collected_at: string;
  remainder_kg: number | string | null;
  sample_qr_code: string | null;
  photos: unknown;
}

interface BatchSampleRow {
  id: string;
  production_batch_id: string;
  collector_name: string;
  collected_at: string;
  latitude: number | string;
  longitude: number | string;
  sample_qr_code: string;
  photos: unknown;
  retention_kg: number | string | null;
  retention_until: string;
  dispatched_at: string | null;
  received_at: string | null;
  site_qr_codes: unknown;
  dispatch_proof: unknown;
  lab_report: unknown;
}

const UUID = /^[0-9a-f-]{36}$/i;

@Injectable()
export class ProductionBatchSamplesService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly files: ObjectStorageService,
  ) {}

  async list(user: AuthenticatedUser): Promise<ProductionBatchSampleSummary[]> {
    this.assertView(user);
    await this.refreshDueBatches();
    const sites = await this.sites();
    const siteSamples = await this.siteSamples(sites.map((site) => site.production_batch_id));
    const samples = await this.batchSamples(sites.map((site) => site.production_batch_id));
    const grouped = this.groupSites(sites);
    const cards = [...grouped.values()].map((rows) =>
      this.summary(rows, siteSamples, samples.get(rows[0].production_batch_id) ?? null),
    );
    const rank: Record<ProductionBatchSampleStatus, number> = {
      waiting_for_sites: 0,
      ready: 1,
      collected: 2,
      received: 3,
      reported: 4,
    };
    cards.sort((left, right) => {
      const byStatus = rank[left.status] - rank[right.status];
      if (byStatus !== 0) return byStatus;
      return right.ended_on.localeCompare(left.ended_on);
    });
    return cards;
  }

  async detail(user: AuthenticatedUser, productionBatchId: string): Promise<ProductionBatchSampleDetail> {
    this.assertView(user);
    if (!UUID.test(productionBatchId)) {
      throw new BadRequestException('Choose a closed production batch.');
    }
    await this.refreshDueBatches();
    const sites = (await this.sites()).filter((site) => site.production_batch_id === productionBatchId);
    if (sites.length === 0) throw new NotFoundException('That production batch was not found.');
    const siteSamples = await this.siteSamples([productionBatchId]);
    const sample = (await this.batchSamples([productionBatchId])).get(productionBatchId) ?? null;
    const summary = this.summary(sites, siteSamples, sample);
    const progress: ProductionBatchSiteProgress[] = [];
    for (const site of sites) {
      const taken = siteSamples.get(`${site.production_batch_id}:${site.site_key}`) ?? null;
      progress.push({
        ...(await this.siteProgress(site, taken)),
        photos: taken ? await this.signSitePhotos(taken.photos) : [],
      });
    }
    return {
      ...summary,
      sites: progress,
      sample: sample ? await this.shapeSample(sample, summary.single_site) : null,
    };
  }

  async create(user: AuthenticatedUser, body: unknown): Promise<ProductionBatchSampleDetail> {
    this.assertCollect(user);
    await this.refreshDueBatches();
    const productionBatchId = this.readBatchId(body);
    const sites = (await this.sites()).filter((site) => site.production_batch_id === productionBatchId);
    if (sites.length === 0) {
      throw new BadRequestException('That production batch is not closed yet.');
    }
    const siteSamples = await this.siteSamples([productionBatchId]);
    const missing = sites.filter(
      (site) => !siteSamples.has(`${site.production_batch_id}:${site.site_key}`),
    );
    if (missing.length > 0) {
      const names = missing.map((site) => site.site_name).join(', ');
      throw new BadRequestException(`Take the site composite sample at ${names} first.`);
    }
    const missingQr = sites.filter((site) => {
      const taken = siteSamples.get(`${site.production_batch_id}:${site.site_key}`);
      return !taken?.sample_qr_code;
    });
    if (missingQr.length > 0) {
      const names = missingQr.map((site) => site.site_name).join(', ');
      throw new BadRequestException(`Collect the site sample again at ${names}. It has no QR.`);
    }
    const expected = sites.map(
      (site) => siteSamples.get(`${site.production_batch_id}:${site.site_key}`)?.sample_qr_code ?? '',
    );
    const singleSite = sites.length === 1;
    const input = this.readCreate(body, singleSite, user.id, expected);
    await this.assertQrFree(input.sample_qr_code);

    const { data: existing, error: existingError } = await this.db
      .from('rainbow_production_batch_samples')
      .select('id')
      .eq('production_batch_id', productionBatchId)
      .maybeSingle();
    if (existingError) throw new BadRequestException(existingError.message);
    if (existing) {
      throw new BadRequestException('This batch already has a production batch sample.');
    }

    const collectorName = await this.collectorName(user.id);
    const { error } = await this.db.from('rainbow_production_batch_samples').insert({
      production_batch_id: productionBatchId,
      collected_by: user.id,
      collector_name: collectorName,
      collected_at: input.collected_at,
      latitude: input.latitude,
      longitude: input.longitude,
      sample_qr_code: input.sample_qr_code,
      site_qr_codes: input.site_qr_codes,
      photos: input.photos,
      retention_until: productionBatchRetentionUntil(input.collected_at),
    });
    if (error) throw new BadRequestException(error.message);
    return this.detail(user, productionBatchId);
  }

  async receive(user: AuthenticatedUser, sampleId: string): Promise<ProductionBatchSampleDetail> {
    this.assertCollect(user);
    const sample = await this.requireSample(sampleId);
    if (sample.received_at) return this.detail(user, sample.production_batch_id);
    const { error } = await this.db
      .from('rainbow_production_batch_samples')
      .update({ received_at: new Date().toISOString() })
      .eq('id', sample.id);
    if (error) throw new BadRequestException(error.message);
    return this.detail(user, sample.production_batch_id);
  }

  async dispatch(user: AuthenticatedUser, sampleId: string, body: unknown): Promise<ProductionBatchSampleDetail> {
    this.assertCollect(user);
    const sample = await this.requireSample(sampleId);
    if (sample.dispatched_at) {
      throw new BadRequestException('This sample has already been sent to the lab.');
    }
    const proof = this.readOwnedDocument(body, user.id);
    const capturedAt = proof.captured_at ?? new Date().toISOString();
    const { error } = await this.db
      .from('rainbow_production_batch_samples')
      .update({
        dispatched_at: capturedAt,
        dispatch_proof: { ...proof, captured_at: capturedAt },
      })
      .eq('id', sample.id);
    if (error) throw new BadRequestException(error.message);
    return this.detail(user, sample.production_batch_id);
  }

  async report(user: AuthenticatedUser, sampleId: string, body: unknown): Promise<ProductionBatchSampleDetail> {
    this.assertCollect(user);
    const sample = await this.requireSample(sampleId);
    if (!sample.received_at && !sample.dispatched_at) {
      throw new BadRequestException('Mark the sample received before attaching the report.');
    }
    if (sample.lab_report) {
      throw new BadRequestException('This sample already has a lab report.');
    }
    const read = readLabReport(body);
    if (!read.ok) throw new BadRequestException(read.error);
    this.assertOwnedPath(read.value.document.path, user.id);
    const { error } = await this.db
      .from('rainbow_production_batch_samples')
      .update({
        lab_report: {
          ...read.value.document,
          analyzed_on: read.value.analyzed_on,
          organic_carbon_percent: read.value.organic_carbon_percent,
          hcorg: read.value.hcorg,
          lab_name: read.value.lab_name,
          pollutants_tested: read.value.pollutants_tested,
          uploaded_at: new Date().toISOString(),
        },
      })
      .eq('id', sample.id);
    if (error) throw new BadRequestException(error.message);
    return this.detail(user, sample.production_batch_id);
  }

  private summary(
    sites: SiteRow[],
    siteSamples: Map<string, SiteSampleRow>,
    sample: BatchSampleRow | null,
  ): ProductionBatchSampleSummary {
    const first = sites[0];
    const tonnes = Number(first.dry_biochar_tonnes);
    const sitesCollected = sites.filter((site) =>
      siteSamples.has(`${site.production_batch_id}:${site.site_key}`),
    ).length;
    const reported = Boolean(asRecord(sample?.lab_report));
    const sitesWithQr = sites.filter((site) => {
      const taken = siteSamples.get(`${site.production_batch_id}:${site.site_key}`);
      return Boolean(taken?.sample_qr_code);
    }).length;
    const received = Boolean(sample?.received_at || sample?.dispatched_at);
    return {
      production_batch_id: first.production_batch_id,
      batch_code: first.batch_code,
      zone_name: first.zone_name,
      feedstock_name: first.feedstock_name,
      started_on: String(first.started_on).slice(0, 10),
      ended_on: String(first.ended_on).slice(0, 10),
      dry_biochar_tonnes: Number.isFinite(tonnes) ? tonnes : 0,
      close_reason: productionBatchCloseReason(tonnes),
      site_count: sites.length,
      sites_collected: sitesCollected,
      status: productionBatchSampleStatus({
        sitesCollected,
        siteCount: sites.length,
        sitesWithQr,
        collected: Boolean(sample),
        received,
        reported,
      }),
      single_site: sites.length === 1,
      sample_id: sample?.id ?? null,
      sample_qr_code: sample?.sample_qr_code ?? null,
    };
  }

  private async siteProgress(site: SiteRow, taken: SiteSampleRow | null): Promise<ProductionBatchSiteProgress> {
    const remainder = taken?.remainder_kg == null ? null : Number(taken.remainder_kg);
    return {
      zone_site_id: site.zone_site_id,
      site_key: site.site_key,
      site_name: site.site_name,
      run_count: Number(site.run_count) || 0,
      sample_id: taken?.id ?? null,
      collector_name: taken?.collector_name ?? null,
      collected_at: taken?.collected_at ?? null,
      remainder_kg: remainder != null && Number.isFinite(remainder) ? remainder : null,
      sample_qr_code: taken?.sample_qr_code ?? null,
      photos: [],
    };
  }

  private async shapeSample(row: BatchSampleRow, singleSite: boolean): Promise<ProductionBatchSampleRecord> {
    const stored = asPhotos(row.photos, singleSite);
    const photos: ProductionBatchSamplePhotoRecord[] = [];
    for (const photo of stored) {
      const copy = productionBatchSampleStepCopy(photo.step);
      photos.push({
        step: photo.step,
        label: copy.label,
        detail: copy.detail,
        signed_url: await this.files.sign(PRODUCTION_BATCH_SAMPLE_BUCKET, photo.path, 60 * 60),
        captured_at: photo.captured_at,
        latitude: photo.latitude,
        longitude: photo.longitude,
      });
    }
    const dispatch = asRecord(row.dispatch_proof);
    const report = asRecord(row.lab_report);
    const retention = row.retention_kg == null ? null : Number(row.retention_kg);
    return {
      id: row.id,
      collector_name: row.collector_name,
      collected_at: row.collected_at,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      sample_qr_code: row.sample_qr_code,
      retention_kg: retention != null && Number.isFinite(retention) ? retention : null,
      retention_until: String(row.retention_until).slice(0, 10),
      photos,
      dispatch: dispatch
        ? {
            dispatched_at: row.dispatched_at ?? String(dispatch.captured_at ?? ''),
            file_name: String(dispatch.file_name ?? 'Dispatch proof'),
            signed_url: await this.files.sign(
              PRODUCTION_BATCH_SAMPLE_BUCKET,
              String(dispatch.path ?? ''),
              60 * 60,
            ),
          }
        : null,
      report: report
        ? {
            analyzed_on: String(report.analyzed_on ?? '').slice(0, 10),
            organic_carbon_percent: Number(report.organic_carbon_percent),
            hcorg: Number(report.hcorg),
            lab_name: String(report.lab_name ?? ''),
            pollutants_tested: report.pollutants_tested === true,
            file_name: String(report.file_name ?? 'Lab report'),
            signed_url: await this.files.sign(
              PRODUCTION_BATCH_SAMPLE_BUCKET,
              String(report.path ?? ''),
              60 * 60,
            ),
          }
        : null,
    };
  }

  private async signSitePhotos(value: unknown): Promise<ProductionBatchSiteProgress['photos']> {
    const stored = listStoredSiteCompositeSamplePhotos(
      typeof value === 'string' ? parseJson(value) : value,
    );
    const photos = [];
    for (const match of stored) {
      const copy = siteCompositeSampleStepCopy(match.step);
      photos.push({
        step: match.step,
        label: copy.label,
        detail: copy.detail,
        signed_url: await this.files.sign(SITE_COMPOSITE_SAMPLE_BUCKET, match.path, 60 * 60),
        captured_at: match.captured_at,
        latitude: match.latitude,
        longitude: match.longitude,
      });
    }
    return photos;
  }

  private async sites(): Promise<SiteRow[]> {
    const { data, error } = await this.db
      .from('closed_rainbow_production_batch_sites')
      .select(
        'production_batch_id, batch_code, site_name, zone_site_id, site_key, feedstock_name, zone_name, started_on, ended_on, dry_biochar_tonnes, run_count',
      )
      .order('site_name', { ascending: true })
      .limit(1000);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as SiteRow[];
  }

  private async siteSamples(batchIds: string[]): Promise<Map<string, SiteSampleRow>> {
    const found = new Map<string, SiteSampleRow>();
    const ids = [...new Set(batchIds)];
    if (ids.length === 0) return found;
    const { data, error } = await this.db
      .from('rainbow_site_composite_samples')
      .select(
        'id, production_batch_id, zone_site_id, collector_name, collected_at, remainder_kg, sample_qr_code, photos',
      )
      .in('production_batch_id', ids);
    if (error) throw new BadRequestException(error.message);
    for (const row of (data ?? []) as SiteSampleRow[]) {
      found.set(`${row.production_batch_id}:${row.zone_site_id ?? 'unassigned'}`, row);
    }
    return found;
  }

  private async batchSamples(batchIds: string[]): Promise<Map<string, BatchSampleRow>> {
    const found = new Map<string, BatchSampleRow>();
    const ids = [...new Set(batchIds)];
    if (ids.length === 0) return found;
    const { data, error } = await this.db
      .from('rainbow_production_batch_samples')
      .select(
        'id, production_batch_id, collector_name, collected_at, latitude, longitude, sample_qr_code, site_qr_codes, photos, retention_kg, retention_until, dispatched_at, received_at, dispatch_proof, lab_report',
      )
      .in('production_batch_id', ids);
    if (error) throw new BadRequestException(error.message);
    for (const row of (data ?? []) as BatchSampleRow[]) {
      found.set(row.production_batch_id, row);
    }
    return found;
  }

  private groupSites(sites: SiteRow[]): Map<string, SiteRow[]> {
    const grouped = new Map<string, SiteRow[]>();
    for (const site of sites) {
      const rows = grouped.get(site.production_batch_id) ?? [];
      rows.push(site);
      grouped.set(site.production_batch_id, rows);
    }
    return grouped;
  }

  private async requireSample(sampleId: string): Promise<BatchSampleRow> {
    if (!UUID.test(sampleId)) throw new BadRequestException('Choose a production batch sample.');
    const { data, error } = await this.db
      .from('rainbow_production_batch_samples')
      .select(
        'id, production_batch_id, collector_name, collected_at, latitude, longitude, sample_qr_code, site_qr_codes, photos, retention_kg, retention_until, dispatched_at, received_at, dispatch_proof, lab_report',
      )
      .eq('id', sampleId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('That production batch sample was not found.');
    return data as BatchSampleRow;
  }

  private async assertQrFree(code: string): Promise<void> {
    const tables = [
      'rainbow_production_batch_samples',
      'rainbow_site_composite_samples',
      'rainbow_pyrolysis_batches',
      'csi_pyrolysis_batches',
    ] as const;
    for (const table of tables) {
      const { data, error } = await this.db
        .from(table)
        .select('id')
        .ilike('sample_qr_code', code)
        .limit(1);
      if (error) throw new BadRequestException(error.message);
      if ((data ?? []).length > 0) {
        throw new BadRequestException('That QR code is already on another sample.');
      }
    }
  }

  private readCreate(
    body: unknown,
    singleSite: boolean,
    userId: string,
    expectedSiteQrs: string[],
  ): {
    collected_at: string;
    latitude: number;
    longitude: number;
    sample_qr_code: string;
    site_qr_codes: string[];
    photos: ProductionBatchSamplePhotoInput[];
  } {
    if (!body || typeof body !== 'object') throw new BadRequestException('The sample is incomplete.');
    const row = body as Record<string, unknown>;
    const qr = readSampleQrCode(row.sample_qr_code);
    if (!qr.ok) throw new BadRequestException(qr.error);
    if (/[%_]/.test(qr.value)) {
      throw new BadRequestException('That QR code cannot be stored.');
    }
    const siteQrs = matchSiteSampleQrs(row.site_qr_codes, expectedSiteQrs);
    if (!siteQrs.ok) throw new BadRequestException(siteQrs.error);
    const photos = readProductionBatchSamplePhotos(row.photos, singleSite);
    if (!photos.ok) throw new BadRequestException(photos.error);
    for (const photo of photos.value) this.assertOwnedPath(photo.path, userId);
    const collectedAt = typeof row.collected_at === 'string' ? row.collected_at : '';
    if (!Number.isFinite(Date.parse(collectedAt))) {
      throw new BadRequestException('The sample needs a time.');
    }
    const latitude = Number(row.latitude);
    const longitude = Number(row.longitude);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      throw new BadRequestException('The sample needs a GPS location.');
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new BadRequestException('The sample needs a GPS location.');
    }
    return {
      collected_at: new Date(collectedAt).toISOString(),
      latitude,
      longitude,
      sample_qr_code: qr.value,
      site_qr_codes: siteQrs.value,
      photos: photos.value,
    };
  }

  private readOwnedDocument(body: unknown, userId: string): StoredDocumentInput {
    if (!body || typeof body !== 'object') throw new BadRequestException('Attach the dispatch proof.');
    const row = body as Record<string, unknown>;
    const proof = readStoredDocument(row.proof ?? row, PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES);
    if (!proof.ok) throw new BadRequestException(proof.error);
    this.assertOwnedPath(proof.value.path, userId);
    if (proof.value.latitude == null || proof.value.longitude == null) {
      throw new BadRequestException('The dispatch proof needs a GPS location.');
    }
    if (!proof.value.captured_at) {
      throw new BadRequestException('The dispatch proof needs a time.');
    }
    return proof.value;
  }

  private assertOwnedPath(path: string, userId: string): void {
    if (!path.startsWith(`${userId}/`) || path.includes('..')) {
      throw new BadRequestException('A file was not uploaded from this account.');
    }
  }

  private readBatchId(body: unknown): string {
    if (!body || typeof body !== 'object') throw new BadRequestException('The sample is incomplete.');
    const id = (body as Record<string, unknown>).production_batch_id;
    if (typeof id !== 'string' || !UUID.test(id)) {
      throw new BadRequestException('Choose a closed production batch.');
    }
    return id;
  }

  private async refreshDueBatches(): Promise<void> {
    const { error } = await this.db.rpc('refresh_due_rainbow_production_batches');
    if (error) throw new BadRequestException(error.message);
  }

  private async collectorName(userId: string): Promise<string> {
    const { data, error } = await this.db.from('users').select('full_name').eq('id', userId).maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const name = typeof data?.full_name === 'string' ? data.full_name.trim() : '';
    return name || 'Supervisor';
  }

  private assertView(user: AuthenticatedUser) {
    if (!canViewSiteCompositeSample(user.role)) {
      throw new ForbiddenException('You cannot view production batch samples.');
    }
  }

  private assertCollect(user: AuthenticatedUser) {
    if (!canCollectSiteCompositeSample(user.role)) {
      throw new ForbiddenException('Only a kiln supervisor or an admin can take this sample.');
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  const source = typeof value === 'string' ? parseJson(value) : value;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  return source as Record<string, unknown>;
}

function asPhotos(value: unknown, _singleSite: boolean): ProductionBatchSamplePhotoInput[] {
  const source = typeof value === 'string' ? parseJson(value) : value;
  return listProductionBatchSamplePhotos(source);
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
