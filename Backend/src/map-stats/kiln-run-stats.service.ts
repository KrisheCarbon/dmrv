import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import { canAccessWebPortal, isDmrvViewer } from '@krishecarbon/shared';
import type { AuthenticatedUser } from '../auth/auth.types';
import { fetchAllPages } from '../database/fetch-all-pages';
import { DATABASE_CLIENT } from '../database/database.module';
import { SensorReadingsService } from '../sensor-readings/sensor-readings.service';
import {
  evaluateKilnRunSensor,
  kilnRunSensorWindow,
  sensorDeviceCandidates,
  type SensorReadingRow,
} from './kiln-run-sensor';
import type {
  KilnRunMetricSet,
  KilnRunPersonStats,
  KilnRunSiteStats,
  KilnRunStats,
} from './kiln-run-stats.types';

interface UserRow {
  id: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  role: string;
  status: string | null;
}

interface NamedRow {
  id: string;
  name: string | null;
}

interface SiteRow {
  id: string;
  site_name: string | null;
  zone_id?: string | null;
  cluster_id?: string | null;
}

interface ZoneClusterRow {
  zone_id: string;
  cluster_id: string;
}

interface ClusterLinkRow {
  cluster_id: string;
  climapreneur_id: string;
}

interface KontikkiRow {
  id: string;
  zone_id?: string | null;
  cluster_id?: string | null;
  zone_site_id?: string | null;
  cluster_site_id?: string | null;
  module_id: string | null;
  port_id: string | null;
  kontikki_code: string | null;
}

interface KontikkiOperatorRow {
  kontikki_id: string;
  operator_id: string;
}

interface SessionRow {
  id: string;
  operator_id: string | null;
}

interface BatchRow {
  id: string;
  session_id: string;
  kontikki_id: string | null;
  kontikki_code: string | null;
  submission_status: string | null;
  zone_id?: string | null;
  cluster_id?: string | null;
  zone_name?: string | null;
  cluster_name?: string | null;
  kiln_run_code?: string | null;
  created_at?: string | null;
  info_saved_at?: string | null;
  kiln_photo_metadata?: unknown;
  quench_photos?: unknown;
  quench_start_photo_metadata?: unknown;
  quench_end_photo_metadata?: unknown;
  quench_video_metadata?: unknown;
}

interface PackedBagRow {
  id: string;
  pyrolysis_batch_id: string | null;
}

interface MixingBagRow {
  packed_bag_id: string | null;
  pyrolysis_batch_id: string | null;
}

interface MixingLinkRow {
  mixing_entry_id: string;
  pyrolysis_batch_id: string | null;
}

interface ApplicationRow {
  id: string;
  mixing_entry_id: string | null;
}

interface ApplicationLinkRow {
  application_entry_id: string;
  pyrolysis_batch_id: string | null;
}

interface RunFlags {
  packed: boolean;
  delivered: boolean;
  mixed: boolean;
  applied: boolean;
  withSensorData: boolean;
  sensorAcceptable: boolean;
}

const UNASSIGNED_SITE = '__unassigned__';
const SENSOR_RULE =
  'A run is 100% acceptable when sensor data shows the kiln reached 350°C and stayed at or above 350°C until quenching.';
const READINGS_PER_REQUEST = 1000;
const MAX_SENSOR_PAGES = 8;
const SENSOR_CONCURRENCY = 6;

function emptyMetrics(): KilnRunMetricSet {
  return {
    climapreneurs: 0,
    kilnRuns: 0,
    packed: 0,
    delivered: 0,
    mixed: 0,
    applied: 0,
    withSensorData: 0,
    sensorAcceptable: 0,
  };
}

function personName(row: UserRow): string {
  const full = row.full_name?.trim();
  if (full) return full;
  const joined = [row.first_name, row.last_name]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join(' ');
  return joined || 'Unnamed';
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function addRun(metrics: KilnRunMetricSet, flags: RunFlags) {
  metrics.kilnRuns += 1;
  if (flags.packed) metrics.packed += 1;
  if (flags.delivered) metrics.delivered += 1;
  if (flags.mixed) metrics.mixed += 1;
  if (flags.applied) metrics.applied += 1;
  if (flags.withSensorData) metrics.withSensorData += 1;
  if (flags.sensorAcceptable) metrics.sensorAcceptable += 1;
}

@Injectable()
export class KilnRunStatsService {
  private readonly logger = new Logger(KilnRunStatsService.name);

  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
    private readonly sensors: SensorReadingsService,
  ) {}

  async kilnRunStats(user: AuthenticatedUser): Promise<KilnRunStats> {
    if (!canAccessWebPortal(user.role) || isDmrvViewer(user.role)) {
      throw new ForbiddenException('Not allowed to view kiln run stats');
    }

    const [
      users,
      clusters,
      zones,
      sites,
      zoneClusters,
      climapreneurLinks,
      kontikkis,
      kontikkiOperators,
      sessions,
      batches,
      packedBags,
      mixingLinks,
      mixingBagLinks,
      applicationEntries,
      applicationLinks,
    ] = await Promise.all([
      this.optionalPages<UserRow>('users', (from, to) =>
        this.db
          .from('users')
          .select('id, full_name, first_name, last_name, role, status')
          .range(from, to),
      ),
      this.optionalPages<NamedRow>('clusters', (from, to) =>
        this.db.from('clusters').select('id, name').range(from, to),
      ),
      this.optionalPages<NamedRow>('zones', (from, to) =>
        this.db.from('zones').select('id, name').range(from, to),
      ),
      this.loadSites(),
      this.optionalPages<ZoneClusterRow>('zone_clusters', (from, to) =>
        this.db.from('zone_clusters').select('zone_id, cluster_id').range(from, to),
      ),
      this.optionalPages<ClusterLinkRow>('cluster_climapreneurs', (from, to) =>
        this.db
          .from('cluster_climapreneurs')
          .select('cluster_id, climapreneur_id')
          .range(from, to),
      ),
      this.loadKontikkis(),
      this.optionalPages<KontikkiOperatorRow>('kontikki_operators', (from, to) =>
        this.db.from('kontikki_operators').select('kontikki_id, operator_id').range(from, to),
      ),
      this.optionalPages<SessionRow>('rainbow_pyrolysis_sessions', (from, to) =>
        this.db.from('rainbow_pyrolysis_sessions').select('id, operator_id').range(from, to),
      ),
      this.loadBatches(),
      this.optionalPages<PackedBagRow>('packed_biochar_bags', (from, to) =>
        this.db.from('packed_biochar_bags').select('id, pyrolysis_batch_id').range(from, to),
      ),
      this.optionalPages<MixingLinkRow>('rainbow_mixing_pyrolysis_links', (from, to) =>
        this.db
          .from('rainbow_mixing_pyrolysis_links')
          .select('mixing_entry_id, pyrolysis_batch_id')
          .range(from, to),
      ),
      this.optionalPages<MixingBagRow>('rainbow_mixing_bag_links', (from, to) =>
        this.db
          .from('rainbow_mixing_bag_links')
          .select('packed_bag_id, pyrolysis_batch_id')
          .range(from, to),
      ),
      this.optionalPages<ApplicationRow>('application_entries', (from, to) =>
        this.db.from('application_entries').select('id, mixing_entry_id').range(from, to),
      ),
      this.optionalPages<ApplicationLinkRow>('application_pyrolysis_links', (from, to) =>
        this.db
          .from('application_pyrolysis_links')
          .select('application_entry_id, pyrolysis_batch_id')
          .range(from, to),
      ),
    ]);

    const submitted = batches.filter((row) => row.submission_status === 'submitted');
    const sensorByRun = await this.sensorVerdicts(submitted, kontikkis);

    return this.assemble({
      users,
      clusters,
      zones,
      sites,
      zoneClusters,
      climapreneurLinks,
      kontikkis,
      kontikkiOperators,
      sessions,
      batches: submitted,
      packedBags,
      mixingLinks,
      mixingBagLinks,
      applicationEntries,
      applicationLinks,
      sensorByRun,
    });
  }

  private async loadSites(): Promise<SiteRow[]> {
    const clusterSites = await this.optionalPages<SiteRow>('cluster_sites', (from, to) =>
      this.db.from('cluster_sites').select('id, site_name, cluster_id').range(from, to),
    );
    if (clusterSites.length > 0) return clusterSites;
    return this.optionalPages<SiteRow>('zone_sites', (from, to) =>
      this.db.from('zone_sites').select('id, site_name, zone_id').range(from, to),
    );
  }

  private async loadKontikkis(): Promise<KontikkiRow[]> {
    const clusterKilns = await this.optionalPages<KontikkiRow>('kontikkis-cluster', (from, to) =>
      this.db
        .from('kontikkis')
        .select('id, cluster_id, cluster_site_id, module_id, port_id, kontikki_code')
        .range(from, to),
    );
    if (clusterKilns.length > 0) return clusterKilns;
    return this.optionalPages<KontikkiRow>('kontikkis-zone', (from, to) =>
      this.db
        .from('kontikkis')
        .select('id, zone_id, zone_site_id, module_id, port_id, kontikki_code')
        .range(from, to),
    );
  }

  private async loadBatches(): Promise<BatchRow[]> {
    const photoFields =
      'id, session_id, kontikki_id, kontikki_code, submission_status, kiln_run_code, created_at, info_saved_at, kiln_photo_metadata, quench_photos, quench_start_photo_metadata, quench_end_photo_metadata, quench_video_metadata';
    const clusterRows = await this.optionalPages<BatchRow>(
      'rainbow_pyrolysis_batches-cluster',
      (from, to) =>
        this.db
          .from('rainbow_pyrolysis_batches')
          .select(`${photoFields}, cluster_id, cluster_name`)
          .range(from, to),
    );
    if (clusterRows.length > 0) return clusterRows;
    const zoneRows = await this.optionalPages<BatchRow>('rainbow_pyrolysis_batches-zone', (from, to) =>
      this.db
        .from('rainbow_pyrolysis_batches')
        .select(`${photoFields}, zone_id, zone_name`)
        .range(from, to),
    );
    if (clusterRows.length > 0) return clusterRows;
    return this.optionalPages<BatchRow>('rainbow_pyrolysis_batches-basic', (from, to) =>
      this.db.from('rainbow_pyrolysis_batches').select(photoFields).range(from, to),
    );
  }

  private async optionalPages<T>(
    label: string,
    run: (
      from: number,
      to: number,
    ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  ): Promise<T[]> {
    try {
      return await fetchAllPages(run);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Kiln stats skipped ${label}: ${message}`);
      return [];
    }
  }

  private async sensorVerdicts(
    batches: BatchRow[],
    kontikkis: KontikkiRow[],
  ): Promise<Map<string, { hasSensorData: boolean; acceptable: boolean }>> {
    const verdicts = new Map<string, { hasSensorData: boolean; acceptable: boolean }>();
    const kilnById = new Map(kontikkis.map((row) => [row.id, row]));
    const windows = new Map<string, NonNullable<ReturnType<typeof kilnRunSensorWindow>>>();

    for (const batch of batches) {
      const window = kilnRunSensorWindow(batch as unknown as Record<string, unknown>);
      if (!window) continue;
      windows.set(batch.id, window);
    }

    if (windows.size === 0) {
      return verdicts;
    }

    let deviceIds: string[] = [];
    try {
      const listed = await this.sensors.listSensors();
      deviceIds = listed.sensors
        .map((sensor) => sensor.device_id)
        .filter((id): id is string => Boolean(id?.trim()));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Kiln stats could not list sensors: ${message}`);
      return verdicts;
    }

    const readingsByWindow = new Map<string, SensorReadingRow[]>();

    await mapPool(batches, SENSOR_CONCURRENCY, async (batch) => {
      const window = windows.get(batch.id);
      if (!window) {
        verdicts.set(batch.id, { hasSensorData: false, acceptable: false });
        return;
      }
      const kiln = batch.kontikki_id ? kilnById.get(batch.kontikki_id) : undefined;
      const hardwareId = kiln?.module_id?.trim() || '';
      if (!hardwareId) {
        verdicts.set(batch.id, { hasSensorData: false, acceptable: false });
        return;
      }
      const from = new Date(window.fromMs).toISOString();
      const to = new Date(window.toMs).toISOString();
      const candidates = sensorDeviceCandidates(hardwareId, deviceIds);
      let readings: SensorReadingRow[] = [];
      for (const deviceId of candidates) {
        const cacheKey = `${deviceId}|${from}|${to}`;
        if (!readingsByWindow.has(cacheKey)) {
          readingsByWindow.set(cacheKey, await this.loadDeviceReadings(deviceId, from, to));
        }
        const loaded = readingsByWindow.get(cacheKey) ?? [];
        if (loaded.length > 0) {
          readings = loaded;
          break;
        }
      }
      verdicts.set(batch.id, evaluateKilnRunSensor(readings, window, kiln?.port_id ?? null));
    });

    return verdicts;
  }

  private async loadDeviceReadings(
    deviceId: string,
    from: string,
    to: string,
  ): Promise<SensorReadingRow[]> {
    const readings: SensorReadingRow[] = [];
    const seen = new Set<string>();
    let offset = 0;
    try {
      for (let page = 0; page < MAX_SENSOR_PAGES; page += 1) {
        const batch = await this.sensors.readings(
          deviceId,
          READINGS_PER_REQUEST,
          from,
          to,
          offset,
        );
        const rows = batch.readings ?? [];
        let added = 0;
        for (const reading of rows) {
          if (seen.has(reading.id)) continue;
          seen.add(reading.id);
          readings.push({
            id: reading.id,
            device_id: reading.device_id,
            received_at: reading.received_at,
            payload: reading.payload ?? {},
          });
          added += 1;
        }
        const total = Number.isFinite(batch.total) ? batch.total : readings.length;
        if (rows.length === 0 || added === 0 || readings.length >= total) break;
        offset += rows.length;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Kiln stats could not read sensor ${deviceId}: ${message}`);
    }
    return readings;
  }

  private assemble(input: {
    users: UserRow[];
    clusters: NamedRow[];
    zones: NamedRow[];
    sites: SiteRow[];
    zoneClusters: ZoneClusterRow[];
    climapreneurLinks: ClusterLinkRow[];
    kontikkis: KontikkiRow[];
    kontikkiOperators: KontikkiOperatorRow[];
    sessions: SessionRow[];
    batches: BatchRow[];
    packedBags: PackedBagRow[];
    mixingLinks: MixingLinkRow[];
    mixingBagLinks: MixingBagRow[];
    applicationEntries: ApplicationRow[];
    applicationLinks: ApplicationLinkRow[];
    sensorByRun: Map<string, { hasSensorData: boolean; acceptable: boolean }>;
  }): KilnRunStats {
    const people = input.users.filter((row) => row.status !== 'disabled');
    const byId = new Map(people.map((row) => [row.id, row]));
    const clusterName = new Map(
      input.clusters.map((row) => [row.id, row.name?.trim() || 'Unnamed cluster']),
    );
    const zoneName = new Map(
      input.zones.map((row) => [row.id, row.name?.trim() || 'Unnamed zone']),
    );
    const siteById = new Map(input.sites.map((row) => [row.id, row]));
    const kilnById = new Map(input.kontikkis.map((row) => [row.id, row]));
    const operatorBySession = new Map(
      input.sessions.map((row) => [row.id, row.operator_id]),
    );

    const clustersByZone = new Map<string, Set<string>>();
    for (const link of input.zoneClusters) {
      const set = clustersByZone.get(link.zone_id) ?? new Set<string>();
      set.add(link.cluster_id);
      clustersByZone.set(link.zone_id, set);
    }

    const climapreneursByCluster = new Map<string, Set<string>>();
    for (const link of input.climapreneurLinks) {
      const person = byId.get(link.climapreneur_id);
      if (!person || person.role !== 'climapreneur') continue;
      const set = climapreneursByCluster.get(link.cluster_id) ?? new Set<string>();
      set.add(link.climapreneur_id);
      climapreneursByCluster.set(link.cluster_id, set);
    }

    const operatorsByKiln = new Map<string, Set<string>>();
    for (const link of input.kontikkiOperators) {
      const set = operatorsByKiln.get(link.kontikki_id) ?? new Set<string>();
      set.add(link.operator_id);
      operatorsByKiln.set(link.kontikki_id, set);
    }

    const packedRuns = new Set(
      input.packedBags
        .map((row) => row.pyrolysis_batch_id)
        .filter((id): id is string => Boolean(id)),
    );
    const packedBagById = new Map(input.packedBags.map((row) => [row.id, row]));
    const deliveredRuns = new Set<string>();
    for (const link of input.mixingBagLinks) {
      if (link.pyrolysis_batch_id) deliveredRuns.add(link.pyrolysis_batch_id);
      const bag = link.packed_bag_id ? packedBagById.get(link.packed_bag_id) : undefined;
      if (bag?.pyrolysis_batch_id) deliveredRuns.add(bag.pyrolysis_batch_id);
    }

    const mixedRuns = new Set(
      input.mixingLinks
        .map((row) => row.pyrolysis_batch_id)
        .filter((id): id is string => Boolean(id)),
    );
    for (const id of deliveredRuns) mixedRuns.add(id);

    const mixingIdsByRun = new Map<string, Set<string>>();
    for (const link of input.mixingLinks) {
      if (!link.pyrolysis_batch_id) continue;
      const set = mixingIdsByRun.get(link.pyrolysis_batch_id) ?? new Set<string>();
      set.add(link.mixing_entry_id);
      mixingIdsByRun.set(link.pyrolysis_batch_id, set);
    }
    const appliedMixing = new Set(
      input.applicationEntries
        .map((row) => row.mixing_entry_id)
        .filter((id): id is string => Boolean(id)),
    );
    const appliedRuns = new Set(
      input.applicationLinks
        .map((row) => row.pyrolysis_batch_id)
        .filter((id): id is string => Boolean(id)),
    );
    for (const [runId, mixingIds] of mixingIdsByRun) {
      if ([...mixingIds].some((id) => appliedMixing.has(id))) appliedRuns.add(runId);
    }

    const siteMeta = new Map<
      string,
      { name: string; zoneName: string; zoneId: string | null; clusterIds: Set<string> }
    >();
    const ensureSite = (id: string, name: string, zoneId: string | null, zoneLabel: string) => {
      const current = siteMeta.get(id);
      if (current) return current;
      const clusterIds = new Set<string>();
      if (zoneId) {
        for (const clusterId of clustersByZone.get(zoneId) ?? []) clusterIds.add(clusterId);
      }
      const created = { name, zoneName: zoneLabel, zoneId, clusterIds };
      siteMeta.set(id, created);
      return created;
    };

    for (const site of input.sites) {
      const zoneId = site.zone_id ?? site.cluster_id ?? null;
      const zoneLabel =
        (site.zone_id ? zoneName.get(site.zone_id) : null) ??
        (site.cluster_id ? clusterName.get(site.cluster_id) : null) ??
        '—';
      ensureSite(site.id, site.site_name?.trim() || 'Unnamed site', zoneId, zoneLabel);
    }

    const siteForRun = (batch: BatchRow): string => {
      const kiln = batch.kontikki_id ? kilnById.get(batch.kontikki_id) : undefined;
      const siteId = kiln?.zone_site_id ?? kiln?.cluster_site_id ?? null;
      if (siteId && siteById.has(siteId)) return siteId;
      const zoneId = kiln?.zone_id ?? kiln?.cluster_id ?? batch.zone_id ?? batch.cluster_id ?? null;
      if (zoneId) {
        const label =
          zoneName.get(zoneId) ??
          clusterName.get(zoneId) ??
          batch.zone_name?.trim() ??
          batch.cluster_name?.trim() ??
          'Unassigned site';
        ensureSite(`zone:${zoneId}`, label, zoneId, label);
        return `zone:${zoneId}`;
      }
      ensureSite(UNASSIGNED_SITE, 'Unassigned site', null, '—');
      return UNASSIGNED_SITE;
    };

    const flagsFor = (batch: BatchRow): RunFlags => {
      const sensor = input.sensorByRun.get(batch.id);
      return {
        packed: packedRuns.has(batch.id),
        delivered: deliveredRuns.has(batch.id),
        mixed: mixedRuns.has(batch.id),
        applied: appliedRuns.has(batch.id),
        withSensorData: sensor?.hasSensorData === true,
        sensorAcceptable: sensor?.acceptable === true,
      };
    };

    const overall = emptyMetrics();
    const siteMetrics = new Map<string, KilnRunMetricSet>();
    const sitePeople = new Map<string, Set<string>>();
    const personMetrics = new Map<string, KilnRunMetricSet>();
    const personSites = new Map<string, Set<string>>();
    const overallPeople = new Set<string>();

    const rememberPerson = (siteId: string, personId: string | null | undefined) => {
      if (!personId || !byId.has(personId)) return;
      const set = sitePeople.get(siteId) ?? new Set<string>();
      set.add(personId);
      sitePeople.set(siteId, set);
      overallPeople.add(personId);
    };

    for (const site of input.sites) {
      const meta = siteMeta.get(site.id);
      if (!meta) continue;
      for (const clusterId of meta.clusterIds) {
        for (const personId of climapreneursByCluster.get(clusterId) ?? []) {
          rememberPerson(site.id, personId);
        }
      }
    }

    for (const kiln of input.kontikkis) {
      const siteId = kiln.zone_site_id ?? kiln.cluster_site_id;
      if (!siteId) continue;
      for (const operatorId of operatorsByKiln.get(kiln.id) ?? []) {
        const person = byId.get(operatorId);
        if (person?.role === 'climapreneur') rememberPerson(siteId, operatorId);
      }
    }

    for (const batch of input.batches) {
      const siteId = siteForRun(batch);
      const flags = flagsFor(batch);
      addRun(overall, flags);
      const metrics = siteMetrics.get(siteId) ?? emptyMetrics();
      addRun(metrics, flags);
      siteMetrics.set(siteId, metrics);

      const operatorId = operatorBySession.get(batch.session_id) ?? null;
      if (operatorId && byId.get(operatorId)?.role === 'climapreneur') {
        rememberPerson(siteId, operatorId);
        const person = personMetrics.get(operatorId) ?? emptyMetrics();
        addRun(person, flags);
        personMetrics.set(operatorId, person);
        const sites = personSites.get(operatorId) ?? new Set<string>();
        sites.add(siteMeta.get(siteId)?.name ?? 'Unassigned site');
        personSites.set(operatorId, sites);
      }
    }

    for (const [siteId, peopleIds] of sitePeople) {
      const metrics = siteMetrics.get(siteId) ?? emptyMetrics();
      metrics.climapreneurs = peopleIds.size;
      siteMetrics.set(siteId, metrics);
    }
    overall.climapreneurs = overallPeople.size;

    const sites: KilnRunSiteStats[] = [...siteMetrics.entries()]
      .map(([id, metrics]) => {
        const meta = siteMeta.get(id);
        const names = [...(sitePeople.get(id) ?? [])]
          .map((personId) => personName(byId.get(personId)!))
          .sort((a, b) => a.localeCompare(b));
        return {
          id,
          name: meta?.name ?? 'Unassigned site',
          zoneName: meta?.zoneName ?? '—',
          climapreneurNames: names,
          ...metrics,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const climapreneurs: KilnRunPersonStats[] = [...personMetrics.entries()]
      .map(([id, metrics]) => {
        const person = byId.get(id);
        return {
          id,
          name: person ? personName(person) : 'Unnamed',
          status: person?.status ?? 'active',
          sites: [...(personSites.get(id) ?? [])].sort((a, b) => a.localeCompare(b)),
          ...metrics,
          climapreneurs: 1,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      overall,
      sites,
      climapreneurs,
      sensorRule: SENSOR_RULE,
    };
  }
}
