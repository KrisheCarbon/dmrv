import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  SITE_COMPOSITE_SAMPLE_BUCKET,
  escapeIlikeExact,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
  listStoredSiteCompositeSamplePhotos,
  productionBatchCloseReason,
  readSampleQrCode,
  readSiteCompositeSamplePhotos,
  siteCompositeSampleStepCopy,
  siteCompositeSupervisorNotice,
  type SiteCompositeBatchCard,
  type SiteCompositeSamplePhotoInput,
  type SiteCompositeSamplePhotoRecord,
  type SiteCompositeSampleRecord,
} from '@krishecarbon/shared';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ObjectStorageService } from '../object-storage/object-storage.service';
import { DATABASE_CLIENT } from '../database/database.module';

interface ClosedSiteRow {
  production_batch_id: string;
  batch_code: string;
  site_name: string;
  cluster_site_id: string | null;
  site_key: string;
  feedstock_name: string;
  cluster_name: string;
  started_on: string;
  ended_on: string;
  dry_biochar_tonnes: number | string;
  run_count: number | string;
}

interface SampleRow {
  id: string;
  production_batch_id: string;
  cluster_site_id: string | null;
  collector_name: string;
  collected_at: string;
  latitude: number | string;
  longitude: number | string;
  remainder_kg: number | string | null;
  sample_qr_code: string | null;
  photos: unknown;
}

@Injectable()
export class SiteCompositeSamplesService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly files: ObjectStorageService,
  ) {}

  async list(user: AuthenticatedUser): Promise<SiteCompositeBatchCard[]> {
    this.assertView(user);
    await this.refreshDueBatches();
    const batches = await this.closedSites();
    const samples = await this.samplesFor(batches.map((batch) => batch.production_batch_id));
    const cards = await Promise.all(
      batches.map((batch) => this.card(batch, samples.get(this.sampleKey(batch)) ?? null)),
    );
    cards.sort((left, right) => {
      const leftOpen = left.sample ? 1 : 0;
      const rightOpen = right.sample ? 1 : 0;
      if (leftOpen !== rightOpen) return leftOpen - rightOpen;
      return right.ended_on.localeCompare(left.ended_on);
    });
    return cards;
  }

  async create(user: AuthenticatedUser, body: unknown): Promise<SiteCompositeBatchCard> {
    this.assertCollect(user);
    await this.refreshDueBatches();
    const input = this.readCreate(body);
    for (const photo of input.photos) {
      if (!photo.path.startsWith(`${user.id}/`) || photo.path.includes('..')) {
        throw new BadRequestException('A photo was not uploaded from this account.');
      }
    }

    const sites = (await this.closedSites()).filter(
      (site) => site.production_batch_id === input.production_batch_id,
    );
    if (sites.length === 0) {
      throw new BadRequestException(
        "The site composite sample can be taken after 200 tonnes, from each kiln's dry bulk density, or 6 months after production started.",
      );
    }
    const clusterSiteId = this.resolveSite(input.cluster_site_id, sites);

    let existingQuery = this.db
      .from('rainbow_site_composite_samples')
      .select('id')
      .eq('production_batch_id', input.production_batch_id);
    existingQuery = clusterSiteId
      ? existingQuery.eq('cluster_site_id', clusterSiteId)
      : existingQuery.is('cluster_site_id', null);
    const { data: existing, error: existingError } = await existingQuery.maybeSingle();
    if (existingError) throw new BadRequestException(existingError.message);
    if (existing) {
      throw new BadRequestException('This site already has a Site Composite Sample.');
    }

    await this.assertQrFree(input.sample_qr_code);
    const collectorName = await this.collectorName(user.id);
    const { error } = await this.db.from('rainbow_site_composite_samples').insert({
      production_batch_id: input.production_batch_id,
      cluster_site_id: clusterSiteId,
      collected_by: user.id,
      collector_name: collectorName,
      collected_at: input.collected_at,
      latitude: input.latitude,
      longitude: input.longitude,
      sample_qr_code: input.sample_qr_code,
      photos: input.photos,
    });
    if (error) throw new BadRequestException(error.message);

    const saved = await this.list(user);
    const match = saved.find(
      (row) =>
        row.production_batch_id === input.production_batch_id &&
        row.cluster_site_id === clusterSiteId,
    );
    if (!match?.sample) {
      throw new NotFoundException('The sample was saved but could not be read back.');
    }
    return match;
  }

  private async refreshDueBatches(): Promise<void> {
    const { error } = await this.db.rpc('refresh_due_rainbow_production_batches');
    if (error) throw new BadRequestException(error.message);
  }

  private async closedSites(): Promise<ClosedSiteRow[]> {
    const { data, error } = await this.db
      .from('closed_rainbow_production_batch_sites')
      .select(
        'production_batch_id, batch_code, site_name, cluster_site_id, site_key, feedstock_name, cluster_name, started_on, ended_on, dry_biochar_tonnes, run_count',
      )
      .order('ended_on', { ascending: false })
      .limit(1000);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as ClosedSiteRow[];
  }

  private sampleKey(site: { production_batch_id: string; site_key: string }): string {
    return `${site.production_batch_id}:${site.site_key}`;
  }

  private resolveSite(requested: string | null, sites: ClosedSiteRow[]): string | null {
    if (requested) {
      const match = sites.find((site) => site.cluster_site_id === requested);
      if (!match) throw new BadRequestException('That site is not part of this production batch.');
      return match.cluster_site_id;
    }
    if (sites.length === 1) return sites[0].cluster_site_id;
    throw new BadRequestException('Choose the site this sample came from.');
  }

  private async samplesFor(batchIds: string[]): Promise<Map<string, SampleRow>> {
    const found = new Map<string, SampleRow>();
    if (batchIds.length === 0) return found;
    const { data, error } = await this.db
      .from('rainbow_site_composite_samples')
      .select(
        'id, production_batch_id, cluster_site_id, collector_name, collected_at, latitude, longitude, remainder_kg, sample_qr_code, photos',
      )
      .in('production_batch_id', [...new Set(batchIds)]);
    if (error) throw new BadRequestException(error.message);
    for (const row of (data ?? []) as SampleRow[]) {
      const siteKey = row.cluster_site_id ?? 'unassigned';
      found.set(`${row.production_batch_id}:${siteKey}`, row);
    }
    return found;
  }

  private async card(batch: ClosedSiteRow, sample: SampleRow | null): Promise<SiteCompositeBatchCard> {
    const tonnes = Number(batch.dry_biochar_tonnes);
    return {
      production_batch_id: batch.production_batch_id,
      batch_code: batch.batch_code,
      cluster_site_id: batch.cluster_site_id,
      site_key: batch.site_key,
      site_name: batch.site_name,
      feedstock_name: batch.feedstock_name,
      cluster_name: batch.cluster_name,
      started_on: String(batch.started_on).slice(0, 10),
      ended_on: String(batch.ended_on).slice(0, 10),
      dry_biochar_tonnes: Number.isFinite(tonnes) ? tonnes : 0,
      run_count: Number(batch.run_count) || 0,
      close_reason: productionBatchCloseReason(tonnes),
      supervisor_notice: siteCompositeSupervisorNotice(
        productionBatchCloseReason(tonnes),
        String(batch.started_on).slice(0, 10),
        tonnes,
      ),
      sample: sample ? await this.shapeSample(sample) : null,
    };
  }

  private async shapeSample(row: SampleRow): Promise<SiteCompositeSampleRecord> {
    const stored = asPhotos(row.photos);
    const photos: SiteCompositeSamplePhotoRecord[] = [];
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
    return {
      id: row.id,
      collector_name: row.collector_name,
      collected_at: row.collected_at,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      remainder_kg: row.remainder_kg == null ? null : Number(row.remainder_kg),
      sample_qr_code: row.sample_qr_code,
      photos,
    };
  }

  private readCreate(body: unknown): {
    production_batch_id: string;
    cluster_site_id: string | null;
    collected_at: string;
    latitude: number;
    longitude: number;
    sample_qr_code: string;
    photos: SiteCompositeSamplePhotoInput[];
  } {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('The sample is incomplete.');
    }
    const row = body as Record<string, unknown>;
    const productionBatchId = typeof row.production_batch_id === 'string' ? row.production_batch_id : '';
    if (!/^[0-9a-f-]{36}$/i.test(productionBatchId)) {
      throw new BadRequestException('Choose a closed production batch.');
    }
    const clusterSiteRaw = typeof row.cluster_site_id === 'string' ? row.cluster_site_id.trim() : '';
    const clusterSiteId = clusterSiteRaw.length > 0 ? clusterSiteRaw : null;
    if (clusterSiteId && !/^[0-9a-f-]{36}$/i.test(clusterSiteId)) {
      throw new BadRequestException('Choose the site this sample came from.');
    }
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
    const photos = readSiteCompositeSamplePhotos(row.photos);
    if (!photos.ok) throw new BadRequestException(photos.error);
    const qr = readSampleQrCode(row.sample_qr_code);
    if (!qr.ok) throw new BadRequestException(qr.error);
    return {
      production_batch_id: productionBatchId,
      cluster_site_id: clusterSiteId,
      collected_at: new Date(collectedAt).toISOString(),
      latitude,
      longitude,
      sample_qr_code: qr.value,
      photos: photos.value,
    };
  }

  private async assertQrFree(code: string): Promise<void> {
    const { data: site, error: siteError } = await this.db
      .from('rainbow_site_composite_samples')
      .select('id')
      .ilike('sample_qr_code', escapeIlikeExact(code))
      .limit(1);
    if (siteError) throw new BadRequestException(siteError.message);
    if ((site ?? []).length > 0) {
      throw new BadRequestException('That QR is already stored on a site sample.');
    }
    const { data: finalSample, error: finalError } = await this.db
      .from('rainbow_production_batch_samples')
      .select('id')
      .ilike('sample_qr_code', escapeIlikeExact(code))
      .limit(1);
    if (finalError) throw new BadRequestException(finalError.message);
    if ((finalSample ?? []).length > 0) {
      throw new BadRequestException('That QR is already stored on a final sample.');
    }
  }

  private async collectorName(userId: string): Promise<string> {
    const { data, error } = await this.db
      .from('users')
      .select('full_name')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    const name = typeof data?.full_name === 'string' ? data.full_name.trim() : '';
    return name || 'Supervisor';
  }

  private assertView(user: AuthenticatedUser) {
    if (!canViewSiteCompositeSample(user.role)) {
      throw new ForbiddenException('You cannot view site composite samples.');
    }
  }

  private assertCollect(user: AuthenticatedUser) {
    if (!canCollectSiteCompositeSample(user.role)) {
      throw new ForbiddenException('Only a kiln supervisor or an admin can take this sample.');
    }
  }
}

function asPhotos(value: unknown): SiteCompositeSamplePhotoInput[] {
  const source = typeof value === 'string' ? parseJson(value) : value;
  return listStoredSiteCompositeSamplePhotos(source);
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}
