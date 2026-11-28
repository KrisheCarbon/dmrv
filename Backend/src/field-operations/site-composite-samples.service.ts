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
  SITE_COMPOSITE_SAMPLE_STEPS,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
  productionBatchCloseReason,
  readSiteCompositeSamplePhotos,
  siteCompositeSupervisorNotice,
  type SiteCompositeBatchCard,
  type SiteCompositeSamplePhotoInput,
  type SiteCompositeSamplePhotoRecord,
  type SiteCompositeSampleRecord,
} from '@krishecarbon/shared';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ObjectStorageService } from '../object-storage/object-storage.service';
import { DATABASE_CLIENT } from '../database/database.module';

interface ClosedBatchRow {
  id: string;
  batch_code: string;
  site_name: string;
  feedstock_name: string;
  producer_name: string;
  started_on: string;
  ended_on: string;
  dry_biochar_tonnes: number | string;
  run_count: number | string;
}

interface SampleRow {
  id: string;
  production_batch_id: string;
  collector_name: string;
  collected_at: string;
  latitude: number | string;
  longitude: number | string;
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
    const batches = await this.closedBatches();
    const samples = await this.samplesFor(batches.map((batch) => batch.id));
    const cards = await Promise.all(
      batches.map((batch) => this.card(batch, samples.get(batch.id) ?? null)),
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

    const { data: batch, error: batchError } = await this.db
      .from('rainbow_production_batches')
      .select('id, ended_on')
      .eq('id', input.production_batch_id)
      .maybeSingle();
    if (batchError) throw new BadRequestException(batchError.message);
    if (!batch) throw new BadRequestException('That production batch was not found.');
    if (!batch.ended_on) {
      throw new BadRequestException(
        'The site composite sample can be taken after 200 tonnes, from the feedstock bulk density, or 6 months after production started.',
      );
    }

    const { data: existing, error: existingError } = await this.db
      .from('rainbow_site_composite_samples')
      .select('id')
      .eq('production_batch_id', input.production_batch_id)
      .maybeSingle();
    if (existingError) throw new BadRequestException(existingError.message);
    if (existing) {
      throw new BadRequestException('This batch already has a Site Composite Sample.');
    }

    const collectorName = await this.collectorName(user.id);
    const { error } = await this.db.from('rainbow_site_composite_samples').insert({
      production_batch_id: input.production_batch_id,
      collected_by: user.id,
      collector_name: collectorName,
      collected_at: input.collected_at,
      latitude: input.latitude,
      longitude: input.longitude,
      photos: input.photos,
    });
    if (error) throw new BadRequestException(error.message);

    const saved = await this.list(user);
    const match = saved.find((row) => row.production_batch_id === input.production_batch_id);
    if (!match?.sample) {
      throw new NotFoundException('The sample was saved but could not be read back.');
    }
    return match;
  }

  private async refreshDueBatches(): Promise<void> {
    const { error } = await this.db.rpc('refresh_due_rainbow_production_batches');
    if (error) throw new BadRequestException(error.message);
  }

  private async closedBatches(): Promise<ClosedBatchRow[]> {
    const { data, error } = await this.db
      .from('closed_rainbow_production_batches')
      .select(
        'id, batch_code, site_name, feedstock_name, producer_name, started_on, ended_on, dry_biochar_tonnes, run_count',
      )
      .order('ended_on', { ascending: false })
      .limit(500);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as ClosedBatchRow[];
  }

  private async samplesFor(batchIds: string[]): Promise<Map<string, SampleRow>> {
    const found = new Map<string, SampleRow>();
    if (batchIds.length === 0) return found;
    const { data, error } = await this.db
      .from('rainbow_site_composite_samples')
      .select('id, production_batch_id, collector_name, collected_at, latitude, longitude, photos')
      .in('production_batch_id', batchIds);
    if (error) throw new BadRequestException(error.message);
    for (const row of (data ?? []) as SampleRow[]) {
      found.set(row.production_batch_id, row);
    }
    return found;
  }

  private async card(batch: ClosedBatchRow, sample: SampleRow | null): Promise<SiteCompositeBatchCard> {
    const tonnes = Number(batch.dry_biochar_tonnes);
    return {
      production_batch_id: batch.id,
      batch_code: batch.batch_code,
      site_name: batch.site_name,
      feedstock_name: batch.feedstock_name,
      producer_name: batch.producer_name,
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
    for (const step of SITE_COMPOSITE_SAMPLE_STEPS) {
      const match = stored.find((item) => item.step === step.key);
      if (!match) continue;
      photos.push({
        step: step.key,
        label: step.label,
        detail: step.detail,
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
      photos,
    };
  }

  private readCreate(body: unknown): {
    production_batch_id: string;
    collected_at: string;
    latitude: number;
    longitude: number;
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
    return {
      production_batch_id: productionBatchId,
      collected_at: new Date(collectedAt).toISOString(),
      latitude,
      longitude,
      photos: photos.value,
    };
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
  const read = readSiteCompositeSamplePhotos(source);
  return read.ok ? read.value : [];
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}
