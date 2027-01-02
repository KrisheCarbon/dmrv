import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  canAccessMobileApp,
  canAccessNetwork,
  canViewNetwork,
  conservativeDryBulkDensity,
  feedstockOptionLabel,
  isDmrvViewer,
  rainbowYieldBacktrack,
  withoutPeopleForDmrvViewer,
  type DatabaseClient,
} from '@krishecarbon/shared';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DATABASE_CLIENT } from '../database/database.module';
import { selectOmittingMissing } from '../database/missing-column';
import { normalizeSiteBoundary } from '../clusters/site-boundary';

export type BatchOperationModel = 'hub' | 'mobile' | 'both';

export type BatchFeedstockClass = 'woody' | 'other';

export interface CreateProductionBatchPayload {
  cluster_id: string;
  feedstock_id: string;
  feedstock_class?: BatchFeedstockClass;
  started_on: string;
  operation_model: BatchOperationModel;
}

export interface AddBatchSitePayload {
  site_name: string;
  site_location: {
    lat: number;
    lng: number;
    place_name?: string | null;
    address?: string | null;
  };
  boundary_geojson: unknown;
  site_manager_name: string;
  site_manager_email: string;
  site_manager_mobile: string;
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
}

export interface SetFeedstockPayload {
  feedstock_id: string;
}

export interface SetFeedstockClassPayload {
  feedstock_class: BatchFeedstockClass;
}

export interface SetModelPayload {
  operation_model: BatchOperationModel;
}

export interface PlacesPayload {
  cluster_site_ids?: string[];
}

export interface AssignKilnPayload {
  place_id: string;
  kontikki_id: string;
}

export interface DensityPayload {
  density_run_1_kg_m3: number;
  density_run_2_kg_m3: number;
  density_run_3_kg_m3: number;
  density_run_1_on: string;
  density_run_2_on: string;
  density_run_3_on: string;
  density_video_url: string;
}

interface BatchRow {
  id: string;
  batch_code: string;
  cluster_id: string;
  site_name: string;
  feedstock_id: string | null;
  feedstock_name: string;
  feedstock_class?: string | null;
  started_on: string;
  ended_on: string | null;
  dry_biochar_tonnes: number | string | null;
  operation_model: BatchOperationModel | null;
  explicit: boolean;
}

export interface ProductionBatchKilnView {
  id: string;
  place_id: string;
  kontikki_id: string;
  kontikki_code: string;
  kontikki_name: string;
  feedstock_id: string | null;
  feedstock_name: string;
  biomass_kg: number;
  biochar_mass_kg: number;
  biochar_volume_liters: number;
  run_count: number;
  density_run_1_kg_m3: number | null;
  density_run_2_kg_m3: number | null;
  density_run_3_kg_m3: number | null;
  density_run_1_on: string | null;
  density_run_2_on: string | null;
  density_run_3_on: string | null;
  density_video_url: string | null;
  biochar_bulk_density_kg_m3: number | null;
}

export interface ProductionBatchPlaceView {
  id: string;
  kind: 'hub' | 'mobile';
  cluster_site_id: string | null;
  site_name: string;
  kilns: ProductionBatchKilnView[];
}

export interface ProductionBatchSummary {
  id: string;
  batch_code: string;
  cluster_id: string;
  cluster_name: string;
  feedstock_id: string | null;
  feedstock_name: string;
  feedstock_class: BatchFeedstockClass | null;
  started_on: string;
  ended_on: string | null;
  dry_biochar_tonnes: number;
  biomass_kg: number;
  biochar_mass_kg: number;
  biochar_volume_liters: number;
  yield_ratio: number | null;
  yield_run_count: number;
  yield_ready: boolean;
  backtracked_biomass_kg: number | null;
  operation_model: BatchOperationModel | null;
  days: number;
  place_count: number;
  kiln_count: number;
  site_name: string;
}

export interface ProductionBatchDetail extends ProductionBatchSummary {
  places: ProductionBatchPlaceView[];
  unassigned_kilns: Array<{
    id: string;
    kontikki_code: string;
    kontikki_name: string;
    use_model: 'hub' | 'mobile' | null;
  }>;
  cluster_sites: BatchSiteView[];
}

export interface BatchSiteView {
  id: string;
  site_name: string;
  site_manager_name: string | null;
  site_manager_email: string | null;
  site_manager_mobile: string | null;
  site_location: {
    place_name?: string | null;
    lat?: number;
    lng?: number;
    address?: string | null;
  } | null;
  boundary_geojson: unknown;
  partner_organization_id: string | null;
  is_individual_contributor: boolean;
  is_from_krishe: boolean;
}

export interface KilnFeedstock {
  production_batch_id: string;
  batch_code: string;
  feedstock_id: string;
  feedstock_name: string;
  feedstock_class: BatchFeedstockClass | null;
}

@Injectable()
export class ProductionBatchesService {
  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  async list(user: AuthenticatedUser): Promise<ProductionBatchSummary[]> {
    this.assertCanView(user);
    const rows = await this.explicitRows();
    await this.applyFeedstockLabels(rows);
    const clusters = await this.clusterNames(rows.map((row) => row.cluster_id));
    const counts = await this.counts(rows.map((row) => row.id));
    const siteNames = await this.siteNames(rows.map((row) => row.id));
    const summaries = rows.map((row) => this.summary(row, clusters, counts, siteNames));
    await this.applyBatchTotals(summaries);
    return summaries;
  }

  async findById(user: AuthenticatedUser, id: string): Promise<ProductionBatchDetail> {
    this.assertCanView(user);
    const batch = await this.requireExplicit(id);
    await this.applyFeedstockLabels([batch]);
    const [clusters, counts, places, kilns, sites, unassigned, siteNames] = await Promise.all([
      this.clusterNames([batch.cluster_id]),
      this.counts([batch.id]),
      this.places(batch.id),
      this.kilns(batch),
      this.clusterSites(batch.cluster_id),
      this.unassignedKilns(batch.cluster_id),
      this.siteNames([batch.id]),
    ]);
    const kilnsByPlace = new Map<string, ProductionBatchKilnView[]>();
    for (const kiln of kilns) {
      const list = kilnsByPlace.get(kiln.place_id) ?? [];
      list.push(kiln);
      kilnsByPlace.set(kiln.place_id, list);
    }
    const summary = this.summary(batch, clusters, counts, siteNames);
    this.addKilnTotals(summary, kilns);
    await this.applyYieldBacktrack(summary);
    const detail: ProductionBatchDetail = {
      ...summary,
      places: places.map((place) => ({
        ...place,
        kilns: kilnsByPlace.get(place.id) ?? [],
      })),
      unassigned_kilns: unassigned,
      cluster_sites: sites,
    };
    return isDmrvViewer(user.role) ? withoutPeopleForDmrvViewer(detail) : detail;
  }

  async create(
    user: AuthenticatedUser,
    payload: CreateProductionBatchPayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const started = payload.started_on?.slice(0, 10) ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(started)) {
      throw new BadRequestException('Enter the start date.');
    }
    if (!payload.cluster_id || !payload.feedstock_id) {
      throw new BadRequestException('Choose the cluster and the feedstock.');
    }
    const feedstockClass =
      (await this.feedstockClassFor(payload.feedstock_id)) ??
      asFeedstockClass(payload.feedstock_class);
    if (!feedstockClass) {
      throw new BadRequestException('Set woody or other on this feedstock first.');
    }
    const model = payload.operation_model;
    if (model !== 'hub' && model !== 'mobile' && model !== 'both') {
      throw new BadRequestException('Choose hub, mobile, or hub and mobile.');
    }
    const { data, error } = await this.db.rpc('create_explicit_production_batch', {
      p_cluster_id: payload.cluster_id,
      p_feedstock_id: payload.feedstock_id,
      p_started: started,
    });
    if (error) throw new BadRequestException(this.rpcMessage(error.message));
    const id = typeof data === 'string' ? data : null;
    if (!id) throw new BadRequestException('The production batch was not created.');
    try {
      await this.applyModel(id, model);
      await this.applyFeedstockClass(id, feedstockClass);
    } catch (err) {
      await this.db.from('rainbow_production_batches').delete().eq('id', id);
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        err instanceof Error ? err.message : 'The production batch was not created.',
      );
    }
    return this.findById(user, id);
  }

  async setModel(
    user: AuthenticatedUser,
    id: string,
    payload: SetModelPayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const batch = await this.requireOpen(id);
    const model = payload.operation_model;
    if (model !== 'hub' && model !== 'mobile' && model !== 'both') {
      throw new BadRequestException('Choose hub, mobile, or hub and mobile.');
    }
    await this.applyModel(batch.id, model);
    return this.findById(user, id);
  }

  async setFeedstock(
    user: AuthenticatedUser,
    id: string,
    payload: SetFeedstockPayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const batch = await this.requireOpen(id);
    const feedstockId = payload.feedstock_id?.trim() ?? '';
    if (!feedstockId) throw new BadRequestException('Choose a feedstock.');
    if (feedstockId === batch.feedstock_id) return this.findById(user, id);
    const feed = await selectOmittingMissing<{
      id: string;
      name?: string | null;
      biomass_type?: string | null;
    }>(
      'id, name, biomass_type',
      (select) =>
        this.db
          .from('feedstocks')
          .select(select)
          .eq('id', feedstockId)
          .is('deleted_at', null)
          .maybeSingle(),
    );
    const feedName = feed ? feedstockOptionLabel(feed) : '';
    if (!feedName || feedName === 'Feedstock') {
      throw new BadRequestException('Choose a feedstock.');
    }
    const { data: clash, error: clashError } = await this.db
      .from('rainbow_production_batches')
      .select('id')
      .eq('explicit', true)
      .eq('cluster_id', batch.cluster_id)
      .eq('feedstock_id', feedstockId)
      .is('ended_on', null)
      .neq('id', batch.id)
      .limit(1);
    if (clashError) throw new BadRequestException(clashError.message);
    if (clash?.length) {
      throw new BadRequestException('This cluster already has an open production batch for that feedstock.');
    }
    const { error } = await this.db
      .from('rainbow_production_batches')
      .update({ feedstock_id: feedstockId, feedstock_name: feedName })
      .eq('id', batch.id);
    if (error) throw new BadRequestException(error.message);
    const { error: runError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .update({ feedstock_id: feedstockId, feedstock_name: feedName })
      .eq('production_batch_id', batch.id);
    if (runError) throw new BadRequestException(runError.message);
    const { error: codeError } = await this.db.rpc('refresh_rainbow_production_batch_code', {
      p_id: batch.id,
    });
    if (codeError) throw new BadRequestException(codeError.message);
    const nextClass = await this.feedstockClassFor(feedstockId);
    if (nextClass) await this.applyFeedstockClass(batch.id, nextClass);
    return this.findById(user, id);
  }

  async setFeedstockClass(
    user: AuthenticatedUser,
    id: string,
    payload: SetFeedstockClassPayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const batch = await this.requireOpen(id);
    const feedstockClass = asFeedstockClass(payload.feedstock_class);
    if (!feedstockClass) {
      throw new BadRequestException('Choose woody or other for this feedstock.');
    }
    await this.applyFeedstockClass(batch.id, feedstockClass);
    return this.findById(user, id);
  }

  async addSite(
    user: AuthenticatedUser,
    id: string,
    payload: AddBatchSitePayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const batch = await this.requireOpen(id);
    if (batch.operation_model !== 'hub' && batch.operation_model !== 'both') {
      throw new BadRequestException('Add a site when this batch runs as hub or hub and mobile.');
    }
    const columns = this.siteColumns(payload);
    const { data, error } = await this.db
      .from('cluster_sites')
      .insert({
        cluster_id: batch.cluster_id,
        site_model: 'hub',
        ...columns,
      })
      .select('id')
      .single();
    if (error) throw new BadRequestException(error.message);
    const siteId = data.id as string;
    const { error: placeError } = await this.db.from('production_batch_places').insert({
      production_batch_id: batch.id,
      kind: 'hub',
      cluster_site_id: siteId,
    });
    if (placeError) {
      await this.db.from('cluster_sites').delete().eq('id', siteId);
      throw new BadRequestException(placeError.message);
    }
    return this.findById(user, id);
  }

  async updateSite(
    user: AuthenticatedUser,
    id: string,
    siteId: string,
    payload: AddBatchSitePayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const batch = await this.requireOpen(id);
    const places = await this.places(batch.id);
    const place = places.find((item) => item.cluster_site_id === siteId);
    if (!place) throw new BadRequestException('That site is not on this production batch.');
    const { error } = await this.db
      .from('cluster_sites')
      .update(this.siteColumns(payload))
      .eq('id', siteId)
      .eq('cluster_id', batch.cluster_id);
    if (error) throw new BadRequestException(error.message);
    return this.findById(user, id);
  }

  async setPlaces(
    user: AuthenticatedUser,
    id: string,
    payload: PlacesPayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const batch = await this.requireOpen(id);
    if (batch.operation_model !== 'hub' && batch.operation_model !== 'both') {
      throw new BadRequestException('Add hub sites after this batch is set to hub or hub and mobile.');
    }
    const wanted = [...new Set((payload.cluster_site_ids ?? []).filter(Boolean))];
    const sites = await this.clusterSites(batch.cluster_id);
    const allowed = new Set(sites.map((site) => site.id));
    if (wanted.some((siteId) => !allowed.has(siteId))) {
      throw new BadRequestException('One of those sites is not on this cluster.');
    }
    const current = await this.places(batch.id);
    const hubPlaces = current.filter((place) => place.kind === 'hub');
    const removing = hubPlaces.filter(
      (place) => place.cluster_site_id && !wanted.includes(place.cluster_site_id),
    );
    if (removing.length) {
      const assigned = await this.kilns(batch);
      const blocked = removing.find((place) => assigned.some((kiln) => kiln.place_id === place.id));
      if (blocked) {
        throw new BadRequestException(
          `Move the kilns off ${blocked.site_name} before removing that site.`,
        );
      }
      for (const place of removing) {
        const { error } = await this.db.from('production_batch_places').delete().eq('id', place.id);
        if (error) throw new BadRequestException(error.message);
      }
    }
    const present = new Set(
      hubPlaces.map((place) => place.cluster_site_id).filter((siteId): siteId is string => Boolean(siteId)),
    );
    for (const siteId of wanted) {
      if (present.has(siteId)) continue;
      const { error } = await this.db.from('production_batch_places').insert({
        production_batch_id: batch.id,
        kind: 'hub',
        cluster_site_id: siteId,
      });
      if (error) throw new BadRequestException(error.message);
    }
    return this.findById(user, id);
  }

  async assignKiln(
    user: AuthenticatedUser,
    id: string,
    payload: AssignKilnPayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    const batch = await this.requireOpen(id);
    if (!payload.place_id || !payload.kontikki_id) {
      throw new BadRequestException('Choose the site and the kontikki.');
    }
    const places = await this.places(batch.id);
    const place = places.find((item) => item.id === payload.place_id);
    if (!place) throw new BadRequestException('That site is not on this production batch.');
    const { data: kiln, error: kilnError } = await this.db
      .from('kontikkis')
      .select('id, cluster_id, kontikki_code')
      .eq('id', payload.kontikki_id)
      .maybeSingle();
    if (kilnError) throw new BadRequestException(kilnError.message);
    if (!kiln || kiln.cluster_id !== batch.cluster_id) {
      throw new BadRequestException('That kontikki is not on this cluster.');
    }
    const open = await this.openAssignment(payload.kontikki_id);
    if (open) {
      throw new BadRequestException('This kontikki is already on an open production batch.');
    }
    const { error } = await this.db.from('production_batch_kilns').insert({
      production_batch_id: batch.id,
      place_id: place.id,
      kontikki_id: payload.kontikki_id,
    });
    if (error) throw new BadRequestException(error.message);
    return this.findById(user, id);
  }

  async unassignKiln(
    user: AuthenticatedUser,
    id: string,
    kilnId: string,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    await this.requireOpen(id);
    const { data, error } = await this.db
      .from('production_batch_kilns')
      .delete()
      .eq('id', kilnId)
      .eq('production_batch_id', id)
      .select('id')
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('That kontikki is not on this production batch.');
    return this.findById(user, id);
  }

  async saveDensity(
    user: AuthenticatedUser,
    id: string,
    kilnId: string,
    payload: DensityPayload,
  ): Promise<ProductionBatchDetail> {
    this.assertCanManage(user);
    await this.requireOpen(id);
    const readings = [
      Number(payload.density_run_1_kg_m3),
      Number(payload.density_run_2_kg_m3),
      Number(payload.density_run_3_kg_m3),
    ];
    const result = conservativeDryBulkDensity(readings);
    if (!result) {
      throw new BadRequestException(
        'Enter three dry bulk density readings, each between 100 and 700 kg/m³. Their mean minus one standard deviation must stay above zero.',
      );
    }
    const video = this.driveLink(payload.density_video_url);
    if (!video) {
      throw new BadRequestException(
        'Paste the Google Drive link to the videos of the three density measurements.',
      );
    }
    const dates = [
      this.readDate(payload.density_run_1_on, 'run 1'),
      this.readDate(payload.density_run_2_on, 'run 2'),
      this.readDate(payload.density_run_3_on, 'run 3'),
    ];
    const { data, error } = await this.db
      .from('production_batch_kilns')
      .update({
        density_run_1_kg_m3: readings[0],
        density_run_2_kg_m3: readings[1],
        density_run_3_kg_m3: readings[2],
        density_run_1_on: dates[0],
        density_run_2_on: dates[1],
        density_run_3_on: dates[2],
        density_video_url: video,
        biochar_bulk_density_kg_m3: result.density,
      })
      .eq('id', kilnId)
      .eq('production_batch_id', id)
      .select('id')
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('That kontikki is not on this production batch.');
    const { error: refreshError } = await this.db.rpc('refresh_due_rainbow_production_batches');
    if (refreshError) throw new BadRequestException(refreshError.message);
    return this.findById(user, id);
  }

  async kilnFeedstock(
    user: AuthenticatedUser,
    kontikkiId: string,
  ): Promise<KilnFeedstock | null> {
    if (!canViewNetwork(user.role) && !canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view this kiln.');
    }
    return this.feedstockForKiln(kontikkiId);
  }

  async feedstockForKiln(kontikkiId: string): Promise<KilnFeedstock | null> {
    if (!kontikkiId) return null;
    const assignment = await this.openAssignment(kontikkiId);
    if (!assignment?.feedstock_id) return null;
    const labeled = {
      feedstock_id: assignment.feedstock_id,
      feedstock_name: assignment.feedstock_name,
    };
    await this.applyFeedstockLabels([labeled]);
    const feedstockClass =
      (await this.feedstockClassFor(assignment.feedstock_id)) ?? assignment.feedstock_class;
    if (feedstockClass && feedstockClass !== assignment.feedstock_class) {
      await this.applyFeedstockClass(assignment.production_batch_id, feedstockClass);
    }
    return {
      production_batch_id: assignment.production_batch_id,
      batch_code: assignment.batch_code,
      feedstock_id: assignment.feedstock_id,
      feedstock_name: labeled.feedstock_name,
      feedstock_class: feedstockClass,
    };
  }

  private async openAssignment(kontikkiId: string): Promise<{
    production_batch_id: string;
    batch_code: string;
    feedstock_id: string | null;
    feedstock_name: string;
    feedstock_class: BatchFeedstockClass | null;
  } | null> {
    const { data, error } = await this.db
      .from('production_batch_kilns')
      .select('production_batch_id, kontikki_id')
      .eq('kontikki_id', kontikkiId);
    if (error) throw new BadRequestException(error.message);
    const batchIds = (data ?? []).map((row) => row.production_batch_id as string);
    if (!batchIds.length) return null;
    const { data: batches, error: batchError } = await this.db
      .from('rainbow_production_batches')
      .select('id, batch_code, feedstock_id, feedstock_name, feedstock_class, explicit, ended_on')
      .in('id', batchIds)
      .eq('explicit', true)
      .is('ended_on', null)
      .limit(1);
    if (batchError) throw new BadRequestException(batchError.message);
    const batch = batches?.[0];
    if (!batch) return null;
    return {
      production_batch_id: batch.id as string,
      batch_code: batch.batch_code as string,
      feedstock_id: (batch.feedstock_id as string | null) ?? null,
      feedstock_name: batch.feedstock_name as string,
      feedstock_class: asFeedstockClass(batch.feedstock_class),
    };
  }

  private async explicitRows(): Promise<BatchRow[]> {
    const { data, error } = await this.db
      .from('rainbow_production_batches')
      .select(
        'id, batch_code, cluster_id, site_name, feedstock_id, feedstock_name, feedstock_class, started_on, ended_on, dry_biochar_tonnes, operation_model, explicit',
      )
      .eq('explicit', true)
      .order('started_on', { ascending: false });
    if (error) throw new BadRequestException(error.message);
    return (data ?? []) as BatchRow[];
  }

  private async requireExplicit(id: string): Promise<BatchRow> {
    const { data, error } = await this.db
      .from('rainbow_production_batches')
      .select(
        'id, batch_code, cluster_id, site_name, feedstock_id, feedstock_name, feedstock_class, started_on, ended_on, dry_biochar_tonnes, operation_model, explicit',
      )
      .eq('id', id)
      .eq('explicit', true)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('Production batch not found.');
    return data as BatchRow;
  }

  private async requireOpen(id: string): Promise<BatchRow> {
    const batch = await this.requireExplicit(id);
    if (batch.ended_on) {
      throw new BadRequestException('This production batch is closed.');
    }
    return batch;
  }

  private async clusterNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    const names = new Map<string, string>();
    if (!unique.length) return names;
    const { data, error } = await this.db.from('clusters').select('id, name').in('id', unique);
    if (error) throw new BadRequestException(error.message);
    for (const row of data ?? []) names.set(row.id as string, (row.name as string) || 'Cluster');
    return names;
  }

  private async counts(ids: string[]): Promise<Map<string, { places: number; kilns: number }>> {
    const counts = new Map<string, { places: number; kilns: number }>();
    for (const id of ids) counts.set(id, { places: 0, kilns: 0 });
    if (!ids.length) return counts;
    const [{ data: places, error: placeError }, { data: kilns, error: kilnError }] = await Promise.all([
      this.db.from('production_batch_places').select('production_batch_id').in('production_batch_id', ids),
      this.db.from('production_batch_kilns').select('production_batch_id').in('production_batch_id', ids),
    ]);
    if (placeError) throw new BadRequestException(placeError.message);
    if (kilnError) throw new BadRequestException(kilnError.message);
    for (const row of places ?? []) {
      const count = counts.get(row.production_batch_id as string);
      if (count) count.places += 1;
    }
    for (const row of kilns ?? []) {
      const count = counts.get(row.production_batch_id as string);
      if (count) count.kilns += 1;
    }
    return counts;
  }

  /** Show cotton - 1 on the batch even when the stored label is still the material. */
  private async applyFeedstockLabels(
    rows: Array<{ feedstock_id: string | null; feedstock_name: string; feedstock_class?: string | null }>,
  ): Promise<void> {
    const ids = [...new Set(rows.map((row) => row.feedstock_id).filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return;
    const data = await selectOmittingMissing<
      {
        id: string;
        name?: string | null;
        biomass_type?: string | null;
        feedstock_class?: string | null;
      }[]
    >('id, name, biomass_type, feedstock_class', (select) =>
      this.db.from('feedstocks').select(select).in('id', ids),
    );
    const labels = new Map(
      (data ?? []).map((row) => [String(row.id), feedstockOptionLabel(row)]),
    );
    const classes = new Map(
      (data ?? []).map((row) => [String(row.id), asFeedstockClass(row.feedstock_class)]),
    );
    for (const row of rows) {
      const label = row.feedstock_id ? labels.get(row.feedstock_id) : undefined;
      if (label) row.feedstock_name = label;
      const feedstockClass = row.feedstock_id ? classes.get(row.feedstock_id) : undefined;
      if (feedstockClass && 'feedstock_class' in row) {
        (row as { feedstock_class?: BatchFeedstockClass | null }).feedstock_class = feedstockClass;
      }
    }
  }

  private summary(
    row: BatchRow,
    clusters: Map<string, string>,
    counts: Map<string, { places: number; kilns: number }>,
    siteNames: Map<string, string>,
  ): ProductionBatchSummary {
    const count = counts.get(row.id) ?? { places: 0, kilns: 0 };
    return {
      id: row.id,
      batch_code: row.batch_code,
      cluster_id: row.cluster_id,
      cluster_name: clusters.get(row.cluster_id) ?? row.site_name ?? 'Cluster',
      feedstock_id: row.feedstock_id,
      feedstock_name: row.feedstock_name,
      feedstock_class: asFeedstockClass(row.feedstock_class),
      started_on: String(row.started_on).slice(0, 10),
      biomass_kg: 0,
      biochar_mass_kg: 0,
      biochar_volume_liters: 0,
      yield_ratio: null,
      yield_run_count: 0,
      yield_ready: false,
      backtracked_biomass_kg: null,
      ended_on: row.ended_on ? String(row.ended_on).slice(0, 10) : null,
      dry_biochar_tonnes: Number(row.dry_biochar_tonnes ?? 0),
      operation_model: row.operation_model,
      days: daysSince(String(row.started_on).slice(0, 10)),
      place_count: count.places,
      kiln_count: count.kilns,
      site_name: siteNames.get(row.id) ?? '—',
    };
  }

  private async siteNames(ids: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    for (const id of ids) names.set(id, '—');
    if (!ids.length) return names;
    const { data, error } = await this.db
      .from('production_batch_places')
      .select('production_batch_id, kind, cluster_site_id')
      .in('production_batch_id', ids);
    if (error) throw new BadRequestException(error.message);
    const siteIds = [
      ...new Set(
        (data ?? [])
          .map((row) => row.cluster_site_id as string | null)
          .filter((siteId): siteId is string => Boolean(siteId)),
      ),
    ];
    const siteNameById = new Map<string, string>();
    if (siteIds.length) {
      const { data: sites, error: siteError } = await this.db
        .from('cluster_sites')
        .select('id, site_name')
        .in('id', siteIds);
      if (siteError) throw new BadRequestException(siteError.message);
      for (const site of sites ?? []) {
        siteNameById.set(site.id as string, ((site.site_name as string) || 'Site').trim() || 'Site');
      }
    }
    const grouped = new Map<string, string[]>();
    for (const row of data ?? []) {
      const batchId = row.production_batch_id as string;
      const label =
        row.kind === 'mobile'
          ? 'Mobile'
          : siteNameById.get(row.cluster_site_id as string) ?? null;
      if (!label) continue;
      const list = grouped.get(batchId) ?? [];
      if (!list.includes(label)) list.push(label);
      grouped.set(batchId, list);
    }
    for (const [batchId, list] of grouped) {
      names.set(batchId, list.join(', '));
    }
    return names;
  }

  private async places(batchId: string): Promise<Omit<ProductionBatchPlaceView, 'kilns'>[]> {
    const { data, error } = await this.db
      .from('production_batch_places')
      .select('id, kind, cluster_site_id')
      .eq('production_batch_id', batchId);
    if (error) throw new BadRequestException(error.message);
    const siteIds = (data ?? [])
      .map((row) => row.cluster_site_id as string | null)
      .filter((siteId): siteId is string => Boolean(siteId));
    const names = new Map<string, string>();
    if (siteIds.length) {
      const { data: sites, error: siteError } = await this.db
        .from('cluster_sites')
        .select('id, site_name')
        .in('id', siteIds);
      if (siteError) throw new BadRequestException(siteError.message);
      for (const site of sites ?? []) names.set(site.id as string, (site.site_name as string) || 'Site');
    }
    return (data ?? []).map((row) => ({
      id: row.id as string,
      kind: row.kind as 'hub' | 'mobile',
      cluster_site_id: (row.cluster_site_id as string | null) ?? null,
      site_name:
        row.kind === 'mobile'
          ? 'Mobile'
          : names.get(row.cluster_site_id as string) ?? 'Site',
    }));
  }

  private async kilns(batch: BatchRow): Promise<ProductionBatchKilnView[]> {
    const { data, error } = await this.db
      .from('production_batch_kilns')
      .select(
        'id, place_id, kontikki_id, density_run_1_kg_m3, density_run_2_kg_m3, density_run_3_kg_m3, density_run_1_on, density_run_2_on, density_run_3_on, density_video_url, biochar_bulk_density_kg_m3',
      )
      .eq('production_batch_id', batch.id);
    if (error) throw new BadRequestException(error.message);
    const kontikkiIds = (data ?? []).map((row) => row.kontikki_id as string);
    const names = new Map<string, { code: string; name: string }>();
    if (kontikkiIds.length) {
      const { data: kilns, error: kilnError } = await this.db
        .from('kontikkis')
        .select('id, kontikki_code, kontikki_name')
        .in('id', kontikkiIds);
      if (kilnError) throw new BadRequestException(kilnError.message);
      for (const kiln of kilns ?? []) {
        names.set(kiln.id as string, {
          code: (kiln.kontikki_code as string) || 'Kiln',
          name: ((kiln.kontikki_name as string | null) ?? '').trim(),
        });
      }
    }
    const totals = await this.runTotals(batch.id, kontikkiIds);
    return (data ?? []).map((row) => {
      const kiln = names.get(row.kontikki_id as string);
      const run = totals.get(row.kontikki_id as string) ?? emptyRunTotal();
      return {
        id: row.id as string,
        place_id: row.place_id as string,
        kontikki_id: row.kontikki_id as string,
        kontikki_code: kiln?.code ?? 'Kiln',
        kontikki_name: kiln?.name || kiln?.code || 'Kiln',
        feedstock_id: batch.feedstock_id,
        feedstock_name: batch.feedstock_name,
        biomass_kg: run.biomass_kg,
        biochar_mass_kg: run.biochar_mass_kg,
        biochar_volume_liters: run.biochar_volume_liters,
        run_count: run.run_count,
        density_run_1_kg_m3: numberOrNull(row.density_run_1_kg_m3),
        density_run_2_kg_m3: numberOrNull(row.density_run_2_kg_m3),
        density_run_3_kg_m3: numberOrNull(row.density_run_3_kg_m3),
        density_run_1_on: dateOrNull(row.density_run_1_on),
        density_run_2_on: dateOrNull(row.density_run_2_on),
        density_run_3_on: dateOrNull(row.density_run_3_on),
        density_video_url: (row.density_video_url as string | null) ?? null,
        biochar_bulk_density_kg_m3: numberOrNull(row.biochar_bulk_density_kg_m3),
      };
    });
  }

  private async applyFeedstockClass(id: string, feedstockClass: BatchFeedstockClass): Promise<void> {
    const { error } = await this.db
      .from('rainbow_production_batches')
      .update({ feedstock_class: feedstockClass })
      .eq('id', id);
    if (error) throw new BadRequestException(error.message);
    const { error: runError } = await this.db
      .from('rainbow_pyrolysis_batches')
      .update({ feedstock_class: feedstockClass })
      .eq('production_batch_id', id);
    if (runError) throw new BadRequestException(runError.message);
  }

  private async applyBatchTotals(rows: ProductionBatchSummary[]): Promise<void> {
    if (rows.length === 0) return;
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('production_batch_id, feedstock_quantity, biochar_mass_kg, biochar_volume_liters')
      .in(
        'production_batch_id',
        rows.map((row) => row.id),
      );
    if (error) throw new BadRequestException(error.message);
    const totals = new Map<string, RunTotal>();
    const runs = new Map<string, Array<{ biomassKg: number | null; biocharKg: number | null }>>();
    for (const row of data ?? []) {
      const id = row.production_batch_id as string | null;
      if (!id) continue;
      const current = totals.get(id) ?? emptyRunTotal();
      addRunTotal(current, row);
      totals.set(id, current);
      const list = runs.get(id) ?? [];
      list.push({
        biomassKg: numberOrNull(row.feedstock_quantity),
        biocharKg: numberOrNull(row.biochar_mass_kg),
      });
      runs.set(id, list);
    }
    const yields = await this.feedstockYieldMap(
      rows.map((row) => row.feedstock_id).filter((id): id is string => Boolean(id)),
    );
    for (const row of rows) {
      const total = totals.get(row.id) ?? emptyRunTotal();
      row.biomass_kg = total.biomass_kg;
      row.biochar_mass_kg = total.biochar_mass_kg;
      row.biochar_volume_liters = total.biochar_volume_liters;
      this.writeYield(row, runs.get(row.id) ?? [], row.feedstock_id ? yields.get(row.feedstock_id) : null);
    }
  }

  private async applyYieldBacktrack(summary: ProductionBatchSummary): Promise<void> {
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select('feedstock_quantity, biochar_mass_kg')
      .eq('production_batch_id', summary.id);
    if (error) throw new BadRequestException(error.message);
    this.writeYield(
      summary,
      (data ?? []).map((row) => ({
        biomassKg: numberOrNull(row.feedstock_quantity),
        biocharKg: numberOrNull(row.biochar_mass_kg),
      })),
      await this.feedstockYieldFor(summary.feedstock_id),
    );
  }

  private writeYield(
    summary: ProductionBatchSummary,
    runs: Array<{ biomassKg: number | null; biocharKg: number | null }>,
    feedstockYieldRatio?: number | null,
  ): void {
    const result = rainbowYieldBacktrack(runs, summary.biochar_mass_kg, feedstockYieldRatio);
    summary.yield_ratio = result.yieldRatio;
    summary.yield_run_count = result.yieldRunCount;
    summary.yield_ready = result.yieldReady;
    summary.backtracked_biomass_kg = result.backtrackedBiomassKg;
  }

  private async feedstockYieldFor(feedstockId?: string | null): Promise<number | null> {
    if (!feedstockId) return null;
    const map = await this.feedstockYieldMap([feedstockId]);
    return map.get(feedstockId) ?? null;
  }

  private async feedstockYieldMap(ids: string[]): Promise<Map<string, number>> {
    const yields = new Map<string, number>();
    if (ids.length === 0) return yields;
    const data = await selectOmittingMissing<Array<{ id: string; yield_ratio?: number | string | null }>>(
      'id, yield_ratio',
      (select) => this.db.from('feedstocks').select(select).in('id', ids),
    );
    for (const row of data ?? []) {
      const ratio = Number(row.yield_ratio);
      if (Number.isFinite(ratio) && ratio > 0 && ratio <= 1) yields.set(String(row.id), ratio);
    }
    return yields;
  }

  private async feedstockClassFor(feedstockId?: string | null): Promise<BatchFeedstockClass | null> {
    if (!feedstockId) return null;
    const feed = await selectOmittingMissing<{ feedstock_class?: string | null }>(
      'feedstock_class',
      (select) =>
        this.db.from('feedstocks').select(select).eq('id', feedstockId).is('deleted_at', null).maybeSingle(),
    );
    return asFeedstockClass(feed?.feedstock_class);
  }

  private addKilnTotals(summary: ProductionBatchSummary, kilns: ProductionBatchKilnView[]): void {
    summary.biomass_kg = kilns.reduce((sum, kiln) => sum + kiln.biomass_kg, 0);
    summary.biochar_mass_kg = kilns.reduce((sum, kiln) => sum + kiln.biochar_mass_kg, 0);
    summary.biochar_volume_liters = kilns.reduce((sum, kiln) => sum + kiln.biochar_volume_liters, 0);
  }

  private async runTotals(
    batchId: string,
    kontikkiIds: string[],
  ): Promise<Map<string, RunTotal>> {
    const totals = new Map<string, RunTotal>();
    if (kontikkiIds.length === 0) return totals;
    const { data, error } = await this.db
      .from('rainbow_pyrolysis_batches')
      .select(
        'id, kontikki_id, production_batch_id, feedstock_quantity, biochar_mass_kg, biochar_volume_liters',
      )
      .in('kontikki_id', kontikkiIds);
    if (error) throw new BadRequestException(error.message);
    for (const row of data ?? []) {
      const kontikkiId = row.kontikki_id as string;
      const runBatchId = (row.production_batch_id as string | null) ?? null;
      if (runBatchId && runBatchId !== batchId) continue;
      const current = totals.get(kontikkiId) ?? emptyRunTotal();
      addRunTotal(current, row);
      totals.set(kontikkiId, current);
    }
    return totals;
  }

  private async applyModel(id: string, model: BatchOperationModel): Promise<void> {
    const { error } = await this.db
      .from('rainbow_production_batches')
      .update({ operation_model: model })
      .eq('id', id);
    if (error) throw new BadRequestException(error.message);
    if (model === 'mobile') await this.clearHubPlaces(id);
    if (model === 'hub') await this.clearMobilePlace(id);
    if (model === 'mobile' || model === 'both') await this.ensureMobilePlace(id);
  }

  private siteColumns(payload: AddBatchSitePayload) {
    const siteName = payload.site_name?.trim() ?? '';
    const managerName = payload.site_manager_name?.trim() ?? '';
    const managerEmail = payload.site_manager_email?.trim() ?? '';
    const managerMobile = payload.site_manager_mobile?.trim() ?? '';
    if (!siteName || !managerName || !managerEmail || !managerMobile) {
      throw new BadRequestException('Enter the site name and the site manager name, email, and mobile.');
    }
    const location = payload.site_location;
    if (!location || !Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lng))) {
      throw new BadRequestException('Choose the site location.');
    }
    const boundary = normalizeSiteBoundary(payload.boundary_geojson);
    if (!boundary) {
      throw new BadRequestException('Draw the site boundary. A site needs at least three corners.');
    }
    const individual = Boolean(payload.is_individual_contributor);
    const krishe = Boolean(payload.is_from_krishe);
    const partnerId = individual || krishe ? null : payload.partner_organization_id?.trim() || null;
    if (!individual && !krishe && !partnerId) {
      throw new BadRequestException('Choose the site affiliation.');
    }
    return {
      site_name: siteName,
      site_location: {
        lat: Number(location.lat),
        lng: Number(location.lng),
        place_name: location.place_name ?? null,
        address: location.address ?? null,
      },
      boundary_geojson: boundary,
      site_manager_name: managerName,
      site_manager_email: managerEmail,
      site_manager_mobile: managerMobile,
      partner_organization_id: partnerId,
      is_individual_contributor: individual,
      is_from_krishe: krishe,
    };
  }

  private async clusterSites(clusterId: string): Promise<BatchSiteView[]> {
    const { data, error } = await this.db
      .from('cluster_sites')
      .select(
        'id, site_name, site_manager_name, site_manager_email, site_manager_mobile, site_location, boundary_geojson, partner_organization_id, is_individual_contributor, is_from_krishe',
      )
      .eq('cluster_id', clusterId)
      .order('site_name', { ascending: true });
    if (error) throw new BadRequestException(error.message);
    return (data ?? []).map((row) => ({
      id: row.id as string,
      site_name: (row.site_name as string) || 'Site',
      site_manager_name: (row.site_manager_name as string | null) ?? null,
      site_manager_email: (row.site_manager_email as string | null) ?? null,
      site_manager_mobile: (row.site_manager_mobile as string | null) ?? null,
      site_location: (row.site_location as BatchSiteView['site_location']) ?? null,
      boundary_geojson: row.boundary_geojson ?? null,
      partner_organization_id: (row.partner_organization_id as string | null) ?? null,
      is_individual_contributor: Boolean(row.is_individual_contributor),
      is_from_krishe: Boolean(row.is_from_krishe),
    }));
  }

  private async unassignedKilns(clusterId: string): Promise<ProductionBatchDetail['unassigned_kilns']> {
    const { data: kilns, error } = await this.db
      .from('kontikkis')
      .select('id, kontikki_code, kontikki_name, use_model')
      .eq('cluster_id', clusterId)
      .order('kontikki_code', { ascending: true });
    if (error) throw new BadRequestException(error.message);
    const ids = (kilns ?? []).map((row) => row.id as string);
    if (!ids.length) return [];
    const { data: links, error: linkError } = await this.db
      .from('production_batch_kilns')
      .select('kontikki_id, production_batch_id')
      .in('kontikki_id', ids);
    if (linkError) throw new BadRequestException(linkError.message);
    const batchIds = [...new Set((links ?? []).map((row) => row.production_batch_id as string))];
    const open = new Set<string>();
    if (batchIds.length) {
      const { data: batches, error: batchError } = await this.db
        .from('rainbow_production_batches')
        .select('id')
        .in('id', batchIds)
        .eq('explicit', true)
        .is('ended_on', null);
      if (batchError) throw new BadRequestException(batchError.message);
      for (const batch of batches ?? []) open.add(batch.id as string);
    }
    const taken = new Set(
      (links ?? [])
        .filter((row) => open.has(row.production_batch_id as string))
        .map((row) => row.kontikki_id as string),
    );
    return (kilns ?? [])
      .filter((row) => !taken.has(row.id as string))
      .map((row) => ({
        id: row.id as string,
        kontikki_code: (row.kontikki_code as string) || 'Kiln',
        kontikki_name: ((row.kontikki_name as string | null) ?? '').trim(),
        use_model: row.use_model === 'hub' || row.use_model === 'mobile' ? row.use_model : null,
      }));
  }

  private async clearHubPlaces(batchId: string): Promise<void> {
    const { error } = await this.db
      .from('production_batch_places')
      .delete()
      .eq('production_batch_id', batchId)
      .eq('kind', 'hub');
    if (error) {
      throw new BadRequestException(
        'Move the kilns off the hub sites before changing this batch to mobile only.',
      );
    }
  }

  private async clearMobilePlace(batchId: string): Promise<void> {
    const { error } = await this.db
      .from('production_batch_places')
      .delete()
      .eq('production_batch_id', batchId)
      .eq('kind', 'mobile');
    if (error) {
      throw new BadRequestException(
        'Move the kilns off Mobile before changing this batch to hub only.',
      );
    }
  }

  private async ensureMobilePlace(batchId: string): Promise<void> {
    const { data, error } = await this.db
      .from('production_batch_places')
      .select('id')
      .eq('production_batch_id', batchId)
      .eq('kind', 'mobile')
      .limit(1);
    if (error) throw new BadRequestException(error.message);
    if ((data ?? []).length) return;
    const { error: insertError } = await this.db.from('production_batch_places').insert({
      production_batch_id: batchId,
      kind: 'mobile',
      cluster_site_id: null,
    });
    if (insertError) throw new BadRequestException(insertError.message);
  }

  private assertCanView(user: AuthenticatedUser): void {
    if (!canViewNetwork(user.role)) {
      throw new ForbiddenException('Not allowed to view production batches.');
    }
  }

  private assertCanManage(user: AuthenticatedUser): void {
    if (!canAccessNetwork(user.role)) {
      throw new ForbiddenException('Not allowed to change production batches.');
    }
  }

  private readDate(value: string, run: string): string {
    const measured = value?.trim().slice(0, 10) ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(measured) || Number.isNaN(Date.parse(measured))) {
      throw new BadRequestException(`Enter the date for ${run}.`);
    }
    return measured;
  }

  private driveLink(value: string): string | null {
    const trimmed = value?.trim() ?? '';
    if (!trimmed) return null;
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    const host = url.hostname.replace(/^www\./, '');
    if (url.protocol !== 'https:' || (host !== 'drive.google.com' && host !== 'docs.google.com')) {
      return null;
    }
    return url.toString();
  }

  private rpcMessage(message: string): string {
    const cleaned = message.replace(/^.*ERROR:\s*/i, '').trim();
    return cleaned || 'The production batch could not be created.';
  }
}

type RunTotal = {
  biomass_kg: number;
  biochar_mass_kg: number;
  biochar_volume_liters: number;
  run_count: number;
};

function asFeedstockClass(value: unknown): BatchFeedstockClass | null {
  return value === 'woody' || value === 'other' ? value : null;
}

function emptyRunTotal(): RunTotal {
  return { biomass_kg: 0, biochar_mass_kg: 0, biochar_volume_liters: 0, run_count: 0 };
}

function addRunTotal(
  total: RunTotal,
  row: {
    feedstock_quantity?: unknown;
    biochar_mass_kg?: unknown;
    biochar_volume_liters?: unknown;
  },
): void {
  total.run_count += 1;
  total.biomass_kg += numberOrNull(row.feedstock_quantity) ?? 0;
  total.biochar_mass_kg += numberOrNull(row.biochar_mass_kg) ?? 0;
  total.biochar_volume_liters += numberOrNull(row.biochar_volume_liters) ?? 0;
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function dateOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  return value.slice(0, 10);
}

function daysSince(startedOn: string): number {
  const start = Date.parse(`${startedOn}T00:00:00+05:30`);
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, Math.floor((Date.now() - start) / 86_400_000));
}
