import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canAccessMobileApp,
  canAccessNetwork,
  canAccessWebPortal,
  contactEmail,
  parseBoundaryGeojson,
  polygonAreaAcres,
  type ApplicationFarmerOption,
  type ApplicationFarmFieldOption,
  type BiomassFarmOption,
  type GeoPoint,
  type UserRole,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import { fetchAllPages } from '../database/fetch-all-pages';
import { fetchAllPagesOmittingMissing } from '../database/missing-column';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  assignedFieldClusterIds,
  farmVisibilityFilter,
  seesEveryFarm,
} from '../farms/farm-visibility';

export interface MobileNetworkPerson {
  id: string;
  full_name: string;
  role: string;
  email?: string | null;
  phone?: string | null;
  cluster_ids?: string[];
}

export interface MobileNetworkVillage {
  id: string;
  village_name: string;
  mandal?: string | null;
  district?: string | null;
  state?: string | null;
}

export interface MobileNetworkCluster {
  id: string;
  name: string;
  registry?: string | null;
  villages?: MobileNetworkVillage[];
}

/** A dropping site recorded on a cluster. Biomass is unloaded at one of these. */
export interface MobileNetworkSite {
  id: string;
  site_name: string;
  cluster_id: string;
  cluster_name: string | null;
}

export interface MobileNetworkKontikki {
  id: string;
  kontikki_code: string;
  module_id?: string | null;
  status: string;
  capacity?: number | null;
  cluster_id?: string | null;
  use_model?: 'hub' | 'mobile' | null;
  cluster?: MobileNetworkCluster | null;
  operators?: MobileNetworkPerson[];
}

export interface MobileNetworkFeedstock {
  id: string;
  name?: string | null;
  biomass_type: string;
  lab_status: string;
  cluster_id: string;
  cluster?: MobileNetworkCluster | null;
}

export interface MobileNetworkFarm {
  id: string;
  farmer_name: string;
  address?: string | null;
  mobile_number?: string | null;
  village?: string | null;
  cluster_name?: string | null;
}

export interface MobileNetworkOverview {
  role: string;
  clusters: MobileNetworkCluster[];
  sites: MobileNetworkSite[];
  kontikkis: MobileNetworkKontikki[];
  supervisors: MobileNetworkPerson[];
  climapreneurs: MobileNetworkPerson[];
  feedstock: MobileNetworkFeedstock[];
}

/** Basics the phone keeps on device. Full records are fetched when one is opened. */
export interface MobileDirectoryFarmer {
  id: string;
  farmer_name: string;
  village: string | null;
  district: string | null;
  mobile_number: string | null;
  created_by: string | null;
  cluster_id: string | null;
}

export interface MobileDirectoryFarm {
  id: string;
  farmer_id: string;
  area: number | null;
}

export interface MobileDirectoryKontikki {
  id: string;
  kontikki_code: string | null;
  registry_name: string | null;
  volume: number | null;
  use_model: 'hub' | 'mobile' | null;
}

export interface MobileDirectory {
  farmers: MobileDirectoryFarmer[];
  farms: MobileDirectoryFarm[];
  kontikkis: MobileDirectoryKontikki[];
}

const CLUSTER_SELECT = `
  id,
  name,
  registry
`;

const KONTIKKI_SELECT = `
  id,
  kontikki_code,
  module_id,
  status,
  capacity,
  use_model,
  cluster_id,
  cluster:clusters (
    id,
    name,
    registry
  ),
  kontikki_operators (
    operator_id,
    users (
      id,
      full_name,
      role,
      email,
      phone
    )
  )
`;

const FARM_LIST_SELECT =
  'id, farmer_name, address, mobile_number, village, cluster_id, cluster:clusters(id, name)';

@Injectable()
export class MobileNetworkService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  /** Onboarded farms that have a mapped plot, scoped the same way as the network overview. */
  async listMappedFarms(user: AuthenticatedUser): Promise<BiomassFarmOption[]> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view network assignments');
    }

    const farms = await this.farmsForUser(user);
    const boundaries = await this.boundariesForFarms(farms.map((farm) => farm.id));

    return farms.flatMap((farm) => {
      const rings = boundaries.get(farm.id) ?? [];
      if (rings.length === 0) return [];
      return [
        {
          id: farm.id,
          farmer_name: farm.farmer_name,
          village: farm.village ?? null,
          cluster_name: farm.cluster_name ?? null,
          boundaries: rings,
        },
      ];
    });
  }

  /** Names of farmers in this person's clusters who have a mapped farm. No plot geometry. */
  async listFarmerNames(user: AuthenticatedUser): Promise<
    Array<{
      id: string;
      farmer_name: string;
      village: string | null;
      cluster_name: string | null;
    }>
  > {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view network assignments');
    }

    const [farms, mapped] = await Promise.all([
      this.farmsForPicker(user),
      this.mappedFarmIdSet(),
    ]);
    return farms
      .filter((farm) => mapped.has(farm.id))
      .map((farm) => ({
        id: farm.id,
        farmer_name: farm.farmer_name,
        village: farm.village ?? null,
        cluster_name: farm.cluster_name ?? null,
      }));
  }

  /** Mapped plots for one farmer, after that farmer has been chosen. */
  async listFarmerFields(
    user: AuthenticatedUser,
    farmId: string,
  ): Promise<ApplicationFarmFieldOption[]> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view network assignments');
    }

    const visible = await this.pickerCanSeeFarm(user, farmId);
    if (!visible) {
      throw new ForbiddenException('That farmer is not in your clusters.');
    }
    const fields = await this.fetchApplicationFields([farmId]);
    return fields.get(farmId) ?? [];
  }

  /**
   * Every production site on the clusters this person can work.
   * A supervisor assigned to a cluster gets all of that cluster's sites,
   * not only the site that matches their cluster.
   */
  async listDropSites(user: AuthenticatedUser): Promise<MobileNetworkSite[]> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view network assignments');
    }
    const clusterIds = await this.clusterIdsForUser(user);
    return this.fetchSites(clusterIds ?? undefined);
  }

  /** Onboarded farmers and each mapped plot, for biomass collection and biochar application. */
  async listApplicationFarms(user: AuthenticatedUser): Promise<ApplicationFarmerOption[]> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view network assignments');
    }

    const farms = await this.farmsForUser(user);
    const fieldsByFarm = await this.fetchApplicationFields(farms.map((farm) => farm.id));

    return farms.flatMap((farm) => {
      const fields = fieldsByFarm.get(farm.id) ?? [];
      if (fields.length === 0) return [];
      return [
        {
          id: farm.id,
          farmer_name: farm.farmer_name,
          village: farm.village ?? null,
          cluster_name: farm.cluster_name ?? null,
          fields,
        },
      ];
    });
  }

  async getOverview(user: AuthenticatedUser): Promise<MobileNetworkOverview> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view network assignments');
    }

    if (canAccessNetwork(user.role)) {
      return this.getAdminOverview(user.role);
    }

    if (user.role === 'supervisor') {
      return this.getSupervisorOverview(user);
    }

    if (user.role === 'climapreneur') {
      return this.getClimapreneurOverview(user);
    }

    throw new ForbiddenException('Not allowed to view network assignments');
  }

  /**
   * The short list the phone stores and refreshes. Farmer name, village,
   * district, and mobile; each plot's id and area; each kontikki's id,
   * registry, and volume. No addresses, photos, or boundaries.
   */
  async getDirectory(user: AuthenticatedUser): Promise<MobileDirectory> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to view network assignments');
    }

    const farmers = await this.fetchDirectoryFarmers(user);
    const [farms, kontikkis] = await Promise.all([
      this.fetchDirectoryFarms(
        canAccessWebPortal(user.role) ? null : farmers.map((farmer) => farmer.id),
      ),
      this.fetchDirectoryKontikkis(user),
    ]);

    return { farmers, farms, kontikkis };
  }

  private async fetchDirectoryFarmers(
    user: AuthenticatedUser,
  ): Promise<MobileDirectoryFarmer[]> {
    const seeAll = seesEveryFarm(user.role);
    const visibility = seeAll
      ? ''
      : farmVisibilityFilter(
          user.id,
          await assignedFieldClusterIds(this.db, user),
        );
    const rows = await fetchAllPages<{
      id: string;
      farmer_name: string | null;
      village: string | null;
      district: string | null;
      mobile_number: string | null;
      created_by: string | null;
      cluster_id: string | null;
    }>((from, to) => {
      let query = this.db
        .from('farms')
        .select('id, farmer_name, village, district, mobile_number, created_by, cluster_id')
        .order('farmer_name', { ascending: true })
        .range(from, to);

      if (!seeAll) {
        query = query.or(visibility);
      }

      return query;
    });

    return rows.map((row) => ({
      id: row.id,
      farmer_name: row.farmer_name?.trim() || 'Unnamed farmer',
      village: row.village ?? null,
      district: row.district ?? null,
      mobile_number: row.mobile_number ?? null,
      created_by: row.created_by ?? null,
      cluster_id: row.cluster_id ?? null,
    }));
  }

  /** Plot id, the farmer it belongs to, and area. No boundary. */
  private async fetchDirectoryFarms(
    farmerIds: string[] | null,
  ): Promise<MobileDirectoryFarm[]> {
    if (farmerIds && farmerIds.length === 0) return [];
    if (farmerIds && farmerIds.length > 200) {
      const pages: MobileDirectoryFarm[] = [];
      for (let index = 0; index < farmerIds.length; index += 200) {
        pages.push(
          ...(await this.fetchDirectoryFarms(farmerIds.slice(index, index + 200))),
        );
      }
      return pages;
    }

    const rows = await fetchAllPages<{
      id: string;
      farm_id: string;
      calculated_area: number | null;
    }>((from, to) => {
      let query = this.db
        .from('farm_fields')
        .select('id, farm_id, calculated_area')
        .order('id', { ascending: true })
        .range(from, to);
      if (farmerIds) query = query.in('farm_id', farmerIds);
      return query;
    });

    return rows.map((row) => ({
      id: row.id,
      farmer_id: row.farm_id,
      area: row.calculated_area == null ? null : Number(row.calculated_area),
    }));
  }

  private async fetchDirectoryKontikkis(
    user: AuthenticatedUser,
  ): Promise<MobileDirectoryKontikki[]> {
    if (canAccessNetwork(user.role)) {
      return this.queryDirectoryKontikkis();
    }
    if (user.role === 'supervisor') {
      const clusterIds = (await this.clusterIdsForUser(user)) ?? [];
      return this.queryDirectoryKontikkis(clusterIds);
    }
    if (user.role === 'climapreneur') {
      const kontikkiIds = await this.fetchKontikkiIdsForClimapreneur(user);
      return this.queryDirectoryKontikkis(undefined, kontikkiIds);
    }
    return [];
  }

  private async queryDirectoryKontikkis(
    clusterIds?: string[],
    kontikkiIds?: string[],
  ): Promise<MobileDirectoryKontikki[]> {
    if (kontikkiIds && kontikkiIds.length === 0) return [];
    if (!kontikkiIds && clusterIds && clusterIds.length === 0) return [];

    const rows = await fetchAllPages<Record<string, unknown>>((from, to) => {
      let query = this.db
        .from('kontikkis')
        .select(
          `
          id,
          kontikki_code,
          capacity,
          use_model,
          cluster:clusters ( registry )
        `,
        )
        .order('id', { ascending: true })
        .range(from, to);

      if (kontikkiIds) query = query.in('id', kontikkiIds);
      else if (clusterIds) query = query.in('cluster_id', clusterIds);

      return query;
    });

    return rows.map((row) => {
      const clusterRaw = row.cluster;
      const cluster = Array.isArray(clusterRaw) ? clusterRaw[0] : clusterRaw;
      const registry =
        cluster && typeof cluster === 'object'
          ? ((cluster as { registry?: string | null }).registry ?? null)
          : null;
      const capacity = row.capacity;
      const useModel = row.use_model === 'mobile' || row.use_model === 'hub' ? row.use_model : null;
      return {
        id: row.id as string,
        kontikki_code: (row.kontikki_code as string | null) ?? null,
        registry_name: registry,
        volume: capacity == null ? null : Number(capacity),
        use_model: useModel,
      };
    });
  }

  private async getAdminOverview(role: string): Promise<MobileNetworkOverview> {
    const [clusters, sites, kontikkis, supervisors, climapreneurs, feedstock] =
      await Promise.all([
        this.fetchClusters(),
        this.fetchSites(),
        this.fetchKontikkis(),
        this.fetchUsersByRole('supervisor'),
        this.fetchUsersByRole('climapreneur'),
        this.fetchFeedstock(),
      ]);

    const clusterIds = clusters.map((cluster) => cluster.id);
    const [clustersWithVillages, supervisorsWithClusters, climapreneursWithClusters] =
      await Promise.all([
        this.attachVillages(clusters),
        this.attachClusterIds(supervisors, 'supervisor', clusterIds),
        this.attachClusterIds(climapreneurs, 'climapreneur', clusterIds),
      ]);

    return {
      role,
      clusters: clustersWithVillages,
      sites,
      kontikkis,
      supervisors: supervisorsWithClusters,
      climapreneurs: climapreneursWithClusters,
      feedstock,
    };
  }

  private async getSupervisorOverview(
    user: AuthenticatedUser,
  ): Promise<MobileNetworkOverview> {
    const clusterIds = await this.clusterIdsForUser(user);
    return this.buildScopedOverview(user.role, clusterIds ?? []);
  }

  private async getClimapreneurOverview(
    user: AuthenticatedUser,
  ): Promise<MobileNetworkOverview> {
    const kontikkiIds = await this.fetchKontikkiIdsForClimapreneur(user);
    const clusterIds = await this.clusterIdsForUser(user);
    return this.buildKontikkiScopedOverview(user.role, kontikkiIds, clusterIds ?? []);
  }

  /**
   * Clusters a field user can work with. Null means every cluster.
   * A supervisor or climapreneur reaches the clusters they are assigned to,
   * plus the cluster of any kontikki assigned to them directly.
   */
  async clusterIdsForUser(user: AuthenticatedUser): Promise<string[] | null> {
    if (canAccessNetwork(user.role)) return null;
    if (user.role !== 'supervisor' && user.role !== 'climapreneur') return [];

    const assigned = await this.fetchAssignedClusterIds(user);
    const fromKontikkis = await this.fetchClusterIdsForAssignedKontikkis(user.id);
    return this.uniqueIds([...assigned, ...fromKontikkis]);
  }

  /**
   * A climapreneur can run every kontikki in the clusters they are on.
   * A leftover per-kiln assignment still counts.
   */
  private async fetchKontikkiIdsForClimapreneur(
    user: AuthenticatedUser,
  ): Promise<string[]> {
    const clusterIds = await this.fetchAssignedClusterIds(user);
    const clusterKontikkis =
      clusterIds.length === 0 ? [] : await this.fetchKontikkis(clusterIds);
    const operatorIds = await this.fetchKontikkiIdsForOperator(user.id);
    return this.uniqueIds([
      ...clusterKontikkis.map((kontikki) => kontikki.id),
      ...operatorIds,
    ]);
  }

  private async buildScopedOverview(
    role: string,
    clusterIds: string[],
  ): Promise<MobileNetworkOverview> {
    const clusters = await this.attachVillages(await this.fetchClusters(clusterIds));
    const sites = await this.fetchSites(clusterIds);
    const kontikkis = await this.fetchKontikkis(clusterIds);
    const climapreneurs = await this.fetchPeopleForClusters(
      clusterIds,
      'climapreneur',
    );
    const supervisors =
      role === 'supervisor'
        ? []
        : await this.fetchPeopleForClusters(clusterIds, 'supervisor');
    const feedstock = await this.fetchFeedstock(clusterIds);

    return {
      role,
      clusters,
      sites,
      kontikkis,
      supervisors,
      climapreneurs:
        climapreneurs.length > 0 ? climapreneurs : this.collectOperators(kontikkis),
      feedstock,
    };
  }

  private async buildKontikkiScopedOverview(
    role: string,
    kontikkiIds: string[],
    clusterIds: string[],
  ): Promise<MobileNetworkOverview> {
    const kontikkis = await this.fetchKontikkis(undefined, kontikkiIds);
    const clusters = await this.attachVillages(await this.fetchClusters(clusterIds));
    const sites = await this.fetchSites(clusterIds);
    const climapreneurs = await this.fetchPeopleForClusters(
      clusterIds,
      'climapreneur',
    );
    const supervisors = await this.fetchPeopleForClusters(clusterIds, 'supervisor');
    const feedstock = await this.fetchFeedstock(clusterIds);

    return {
      role,
      clusters,
      sites,
      kontikkis,
      supervisors,
      climapreneurs:
        climapreneurs.length > 0 ? climapreneurs : this.collectOperators(kontikkis),
      feedstock,
    };
  }

  private async fetchKontikkiIdsForOperator(
    operatorId: string,
  ): Promise<string[]> {
    const { data, error } = await this.db
      .from('kontikki_operators')
      .select('kontikki_id')
      .eq('operator_id', operatorId);

    if (error) throw new BadRequestException(error.message);
    return (data ?? []).map((row) => row.kontikki_id as string);
  }

  private uniqueIds(ids: Array<string | null | undefined>): string[] {
    return [...new Set(ids.filter((id): id is string => Boolean(id)))];
  }

  private async fetchClusterIdsForAssignedKontikkis(
    operatorId: string,
  ): Promise<string[]> {
    const kontikkiIds = await this.fetchKontikkiIdsForOperator(operatorId);
    if (kontikkiIds.length === 0) return [];

    const { data, error } = await this.db
      .from('kontikkis')
      .select('cluster_id')
      .in('id', kontikkiIds);

    if (error) throw new BadRequestException(error.message);
    return this.uniqueIds(
      (data ?? []).map((row) => row.cluster_id as string | null),
    );
  }

  private async fetchSites(clusterIds?: string[]): Promise<MobileNetworkSite[]> {
    if (clusterIds && clusterIds.length === 0) return [];

    const rows = await fetchAllPages<Record<string, unknown>>((from, to) => {
      let query = this.db
        .from('cluster_sites')
        .select(
          `
          id,
          site_name,
          cluster_id,
          cluster:clusters ( name )
        `,
        )
        .order('site_name', { ascending: true })
        .range(from, to);

      if (clusterIds) query = query.in('cluster_id', clusterIds);
      return query;
    });

    return rows.flatMap((row) => {
      const id = row.id as string | null;
      const clusterId = row.cluster_id as string | null;
      const siteName = (row.site_name as string | null)?.trim() || "Unnamed site";
      if (!id || !clusterId) return [];
      const clusterRaw = row.cluster as
        | { name?: string | null }
        | Array<{ name?: string | null }>
        | null;
      const cluster = Array.isArray(clusterRaw) ? clusterRaw[0] : clusterRaw;
      return [
        {
          id,
          site_name: siteName,
          cluster_id: clusterId,
          cluster_name: cluster?.name?.trim() || null,
        },
      ];
    });
  }

  private async fetchClusters(ids?: string[]): Promise<MobileNetworkCluster[]> {
    if (ids && ids.length === 0) return [];

    return fetchAllPages<MobileNetworkCluster>((from, to) => {
      let query = this.db
        .from('clusters')
        .select(CLUSTER_SELECT)
        .order('name', { ascending: true })
        .range(from, to);

      if (ids) {
        query = query.in('id', ids);
      }

      return query;
    });
  }

  private async attachVillages(
    clusters: MobileNetworkCluster[],
  ): Promise<MobileNetworkCluster[]> {
    if (clusters.length === 0) return [];

    const rows = await fetchAllPages<{
      id: string;
      cluster_id: string;
      village_name: string | null;
      mandal: string | null;
      district: string | null;
      state: string | null;
    }>((from, to) =>
      this.db
        .from('cluster_villages')
        .select('id, cluster_id, village_name, mandal, district, state')
        .in(
          'cluster_id',
          clusters.map((cluster) => cluster.id),
        )
        .order('village_name', { ascending: true })
        .range(from, to),
    );

    const villagesByCluster = new Map<string, MobileNetworkVillage[]>();
    for (const row of rows) {
      const villageName = row.village_name?.trim();
      if (!row.id || !row.cluster_id || !villageName) continue;
      const list = villagesByCluster.get(row.cluster_id) ?? [];
      list.push({
        id: row.id,
        village_name: villageName,
        mandal: row.mandal ?? null,
        district: row.district ?? null,
        state: row.state ?? null,
      });
      villagesByCluster.set(row.cluster_id, list);
    }

    return clusters.map((cluster) => ({
      ...cluster,
      villages: villagesByCluster.get(cluster.id) ?? [],
    }));
  }

  private async fetchPeopleForClusters(
    clusterIds: string[],
    role: 'supervisor' | 'climapreneur',
  ): Promise<MobileNetworkPerson[]> {
    if (clusterIds.length === 0) return [];
    const people = await this.fetchUsersByIds(
      await this.personIdsForClusters(clusterIds, role),
    );
    return this.attachClusterIds(people, role, clusterIds);
  }

  private async attachClusterIds(
    people: MobileNetworkPerson[],
    role: 'supervisor' | 'climapreneur',
    clusterIds: string[],
  ): Promise<MobileNetworkPerson[]> {
    if (people.length === 0 || clusterIds.length === 0) {
      return people.map((person) => ({ ...person, cluster_ids: person.cluster_ids ?? [] }));
    }

    const table =
      role === 'supervisor' ? 'cluster_supervisors' : 'cluster_climapreneurs';
    const column = role === 'supervisor' ? 'supervisor_id' : 'climapreneur_id';
    const { data, error } = await this.db
      .from(table)
      .select(`cluster_id, ${column}`)
      .in('cluster_id', clusterIds);

    if (error) throw new BadRequestException(error.message);

    const clustersByPerson = new Map<string, string[]>();
    for (const row of data ?? []) {
      const personId = row[column] as string | null;
      const clusterId = row.cluster_id as string | null;
      if (!personId || !clusterId) continue;
      const list = clustersByPerson.get(personId) ?? [];
      if (!list.includes(clusterId)) list.push(clusterId);
      clustersByPerson.set(personId, list);
    }

    return people.map((person) => ({
      ...person,
      cluster_ids: clustersByPerson.get(person.id) ?? [],
    }));
  }

  private async personIdsForClusters(
    clusterIds: string[],
    role: 'supervisor' | 'climapreneur',
  ): Promise<string[]> {
    const table =
      role === 'supervisor' ? 'cluster_supervisors' : 'cluster_climapreneurs';
    const column = role === 'supervisor' ? 'supervisor_id' : 'climapreneur_id';
    const { data, error } = await this.db
      .from(table)
      .select(column)
      .in('cluster_id', clusterIds);

    if (error) throw new BadRequestException(error.message);
    return this.uniqueIds((data ?? []).map((row) => row[column] as string | null));
  }

  private async fetchKontikkis(
    clusterIds?: string[],
    kontikkiIds?: string[],
  ): Promise<MobileNetworkKontikki[]> {
    if (kontikkiIds && kontikkiIds.length === 0) return [];
    if (!kontikkiIds && clusterIds && clusterIds.length === 0) return [];

    const rows = await fetchAllPages<Record<string, unknown>>((from, to) => {
      let query = this.db
        .from('kontikkis')
        .select(KONTIKKI_SELECT)
        .order('kontikki_code', { ascending: true })
        .range(from, to);

      if (kontikkiIds) {
        query = query.in('id', kontikkiIds);
      } else if (clusterIds) {
        query = query.in('cluster_id', clusterIds);
      }

      return query;
    });

    return rows.map((row) => this.mapKontikki(row));
  }

  private mapKontikki(row: Record<string, unknown>): MobileNetworkKontikki {
    const clusterRaw = row.cluster;
    const cluster = Array.isArray(clusterRaw)
      ? (clusterRaw[0] as MobileNetworkCluster | undefined) ?? null
      : (clusterRaw as MobileNetworkCluster | null);

    const operatorRows = Array.isArray(row.kontikki_operators)
      ? (row.kontikki_operators as Array<{
          users?: MobileNetworkPerson | MobileNetworkPerson[] | null;
        }>)
      : [];

    const operators: MobileNetworkPerson[] = operatorRows
      .map((assignment) => {
        const user = Array.isArray(assignment.users)
          ? assignment.users[0]
          : assignment.users;
        if (!user?.id) return null;
        return {
          id: user.id,
          full_name: user.full_name?.trim() || 'Unnamed',
          role: user.role || 'climapreneur',
          email: contactEmail(user.email),
          phone: user.phone ?? null,
        };
      })
      .filter((person): person is NonNullable<typeof person> => person !== null);

    return {
      id: row.id as string,
      kontikki_code: row.kontikki_code as string,
      module_id: (row.module_id as string | null) ?? null,
      status: row.status as string,
      capacity: (row.capacity as number | null) ?? null,
      use_model: row.use_model === 'mobile' || row.use_model === 'hub' ? row.use_model : null,
      cluster_id: (row.cluster_id as string | null) ?? null,
      cluster,
      operators,
    };
  }

  private collectOperators(
    kontikkis: MobileNetworkKontikki[],
  ): MobileNetworkPerson[] {
    const byId = new Map<string, MobileNetworkPerson>();
    for (const kontikki of kontikkis) {
      for (const operator of kontikki.operators ?? []) {
        if (operator.role === 'supervisor') continue;
        byId.set(operator.id, operator);
      }
    }
    return [...byId.values()].sort((a, b) =>
      a.full_name.localeCompare(b.full_name),
    );
  }

  private async fetchUsersByRole(role: UserRole): Promise<MobileNetworkPerson[]> {
    const rows = await fetchAllPages<Record<string, unknown>>((from, to) =>
      this.db
        .from('users')
        .select('id, full_name, role, email, phone')
        .eq('role', role)
        .order('full_name', { ascending: true })
        .range(from, to),
    );

    return rows.map((row) => ({
      id: row.id as string,
      full_name: (row.full_name as string | null)?.trim() || 'Unnamed',
      role: row.role as string,
      email: contactEmail(row.email as string | null),
      phone: (row.phone as string | null) ?? null,
    }));
  }

  private async fetchUsersByIds(ids: string[]): Promise<MobileNetworkPerson[]> {
    if (ids.length === 0) return [];

    const { data, error } = await this.db
      .from('users')
      .select('id, full_name, role, email, phone')
      .in('id', ids)
      .order('full_name', { ascending: true });

    if (error) throw new BadRequestException(error.message);

    return (data ?? []).map((row) => ({
      id: row.id as string,
      full_name: (row.full_name as string | null)?.trim() || 'Unnamed',
      role: row.role as string,
      email: contactEmail(row.email as string | null),
      phone: (row.phone as string | null) ?? null,
    }));
  }

  /**
   * Farmers a supervisor or climapreneur can pick in biomass collection.
   * Cluster links alone hide people who are only assigned to a cluster, which
   * is why the same farmer list showed up for some accounts and not others.
   */
  private async farmsForUser(user: AuthenticatedUser): Promise<MobileNetworkFarm[]> {
    if (canAccessNetwork(user.role)) {
      return this.fetchAllFarms();
    }

    if (user.role !== 'supervisor' && user.role !== 'climapreneur') {
      throw new ForbiddenException('Not allowed to view network assignments');
    }

    const [throughClusters, assignedClusterIds, ownFarms] = await Promise.all([
      this.farmsThroughClusters(user),
      this.fetchAssignedClusterIds(user),
      this.fetchFarmsOwnedBy(user.id),
    ]);
    const clusterFarms = await this.fetchFarms(assignedClusterIds);
    return this.uniqueFarms([...throughClusters, ...clusterFarms, ...ownFarms]);
  }

  private async farmsThroughClusters(
    user: AuthenticatedUser,
  ): Promise<MobileNetworkFarm[]> {
    if (user.role === 'supervisor') {
      const clusterIds = (await this.clusterIdsForUser(user)) ?? [];
      return this.fetchFarmsForClusters(clusterIds);
    }

    const clusterIds = (await this.clusterIdsForUser(user)) ?? [];
    return this.fetchFarmsForClusters(clusterIds);
  }

  /** Clusters this person is assigned to, the same link used when onboarding a farmer. */
  private async fetchAssignedClusterIds(user: AuthenticatedUser): Promise<string[]> {
    const table =
      user.role === 'supervisor' ? 'cluster_supervisors' : 'cluster_climapreneurs';
    const column = user.role === 'supervisor' ? 'supervisor_id' : 'climapreneur_id';
    const { data, error } = await this.db
      .from(table)
      .select('cluster_id')
      .eq(column, user.id);

    if (error) throw new BadRequestException(error.message);
    return this.uniqueIds((data ?? []).map((row) => row.cluster_id as string | null));
  }

  private uniqueFarms(farms: MobileNetworkFarm[]): MobileNetworkFarm[] {
    const byId = new Map<string, MobileNetworkFarm>();
    for (const farm of farms) byId.set(farm.id, farm);
    return [...byId.values()].sort((a, b) =>
      a.farmer_name.localeCompare(b.farmer_name),
    );
  }

  async boundariesForFarms(farmIds: string[]): Promise<Map<string, GeoPoint[][]>> {
    const ids = [...new Set(farmIds.filter(Boolean))];
    const boundaries = new Map<string, GeoPoint[][]>();
    const chunkSize = 80;

    for (let offset = 0; offset < ids.length; offset += chunkSize) {
      const chunk = ids.slice(offset, offset + chunkSize);
      const rows = await fetchAllPages<Record<string, unknown>>((from, to) =>
        this.db
          .from('farm_fields')
          .select('farm_id, boundary_geojson')
          .eq('status', 'active')
          .in('farm_id', chunk)
          .range(from, to),
      );

      for (const row of rows) {
        const farmId = row.farm_id as string | null;
        if (!farmId) continue;
        const ring = parseBoundaryGeojson(
          row.boundary_geojson as string | Record<string, unknown> | null,
        );
        if (ring.length < 3) continue;
        const list = boundaries.get(farmId) ?? [];
        list.push(ring);
        boundaries.set(farmId, list);
      }
    }

    return boundaries;
  }

  /** Farmers in the clusters this person is assigned to, plus farms they onboarded. */
  private async farmsForPicker(user: AuthenticatedUser): Promise<MobileNetworkFarm[]> {
    if (canAccessNetwork(user.role)) return this.fetchAllFarms();
    if (user.role !== 'supervisor' && user.role !== 'climapreneur') {
      throw new ForbiddenException('Not allowed to view network assignments');
    }
    const [clusterFarms, ownFarms] = await Promise.all([
      this.fetchFarms(await this.fetchAssignedClusterIds(user)),
      this.fetchFarmsOwnedBy(user.id),
    ]);
    return this.uniqueFarms([...clusterFarms, ...ownFarms]);
  }

  private async pickerCanSeeFarm(user: AuthenticatedUser, farmId: string): Promise<boolean> {
    if (canAccessNetwork(user.role)) return true;
    const { data, error } = await this.db
      .from('farms')
      .select('id, cluster_id, created_by, assigned_to')
      .eq('id', farmId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) return false;
    if (data.created_by === user.id || data.assigned_to === user.id) return true;
    const clusters = await this.fetchAssignedClusterIds(user);
    return Boolean(data.cluster_id && clusters.includes(data.cluster_id as string));
  }

  /** Farm ids that have a mapped boundary. One pass of ids, not the polygon itself. */
  private async mappedFarmIdSet(): Promise<Set<string>> {
    const found = new Set<string>();
    const rows = await fetchAllPages<{ farm_id: string | null }>((from, to) =>
      this.db
        .from('farm_fields')
        .select('farm_id')
        .eq('status', 'active')
        .not('boundary_geojson', 'is', null)
        .range(from, to),
    );
    for (const row of rows) {
      if (row.farm_id) found.add(row.farm_id);
    }
    return found;
  }

  private async fetchApplicationFields(
    farmIds: string[],
  ): Promise<Map<string, ApplicationFarmFieldOption[]>> {
    const ids = [...new Set(farmIds.filter(Boolean))];
    const fields = new Map<string, ApplicationFarmFieldOption[]>();
    const chunkSize = 80;

    for (let offset = 0; offset < ids.length; offset += chunkSize) {
      const chunk = ids.slice(offset, offset + chunkSize);
      const rows = await fetchAllPages<Record<string, unknown>>((from, to) =>
        this.db
          .from('farm_fields')
          .select('id, farm_id, field_code, boundary_geojson')
          .eq('status', 'active')
          .in('farm_id', chunk)
          .order('field_code', { ascending: true })
          .range(from, to),
      );

      for (const row of rows) {
        const farmId = row.farm_id as string | null;
        const fieldId = row.id as string | null;
        if (!farmId || !fieldId) continue;
        const boundary = parseBoundaryGeojson(
          row.boundary_geojson as string | Record<string, unknown> | null,
        );
        if (boundary.length < 3) continue;
        const list = fields.get(farmId) ?? [];
        list.push({
          id: fieldId,
          field_code: (row.field_code as string | null)?.trim() || 'Farm',
          boundary,
          area_acres: polygonAreaAcres(boundary),
        });
        fields.set(farmId, list);
      }
    }

    return fields;
  }

  private async fetchFarmsForClusters(
    clusterIds: string[],
  ): Promise<MobileNetworkFarm[]> {
    if (clusterIds.length === 0) return [];
    return this.fetchFarms(clusterIds);
  }

  private async fetchAllFarms(): Promise<MobileNetworkFarm[]> {
    return this.fetchFarms();
  }

  private async fetchFarmsOwnedBy(userId: string): Promise<MobileNetworkFarm[]> {
    const rows = await fetchAllPages<Record<string, unknown>>((from, to) =>
      this.db
        .from('farms')
        .select(FARM_LIST_SELECT)
        .or(`created_by.eq.${userId},assigned_to.eq.${userId}`)
        .order('farmer_name', { ascending: true })
        .range(from, to),
    );
    return rows.map((row) => this.mapFarm(row));
  }

  private async fetchFarms(clusterIds?: string[]): Promise<MobileNetworkFarm[]> {
    if (clusterIds && clusterIds.length === 0) return [];

    const rows = await fetchAllPages<Record<string, unknown>>((from, to) => {
      let query = this.db
        .from('farms')
        .select(FARM_LIST_SELECT)
        .order('farmer_name', { ascending: true })
        .range(from, to);

      if (clusterIds) {
        query = query.in('cluster_id', clusterIds);
      }

      return query;
    });

    return rows.map((row) => this.mapFarm(row));
  }

  private mapFarm(row: Record<string, unknown>): MobileNetworkFarm {
    const clusterRaw = row.cluster as
      | { id?: string; name?: string | null }
      | Array<{ id?: string; name?: string | null }>
      | null
      | undefined;
    const cluster = Array.isArray(clusterRaw) ? clusterRaw[0] : clusterRaw;
    return {
      id: row.id as string,
      farmer_name: (row.farmer_name as string | null)?.trim() || 'Unnamed farm',
      address: (row.address as string | null) ?? null,
      mobile_number: (row.mobile_number as string | null) ?? null,
      village: (row.village as string | null) ?? null,
      cluster_name: cluster?.name?.trim() || null,
    };
  }

  private async fetchFeedstock(
    clusterIds?: string[],
  ): Promise<MobileNetworkFeedstock[]> {
    if (clusterIds && clusterIds.length === 0) return [];

    const feedstockSelect = `
        id,
        name,
        biomass_type,
        lab_status,
        cluster_id,
        cluster:clusters (
          id,
          name,
          registry
        )
      `;
    const rows = await fetchAllPagesOmittingMissing<Record<string, unknown>>(
      feedstockSelect,
      (select, from, to) => {
      let query = this.db
        .from('feedstocks')
        .select(select)
        .is('deleted_at', null)
        .order('biomass_type', { ascending: true })
        .range(from, to);

      if (clusterIds) {
        query = query.in('cluster_id', clusterIds);
      }

      return query;
    });

    return rows.map((row) => {
      const clusterRaw = row.cluster;
      const cluster = Array.isArray(clusterRaw)
        ? (clusterRaw[0] as MobileNetworkCluster | undefined) ?? null
        : (clusterRaw as MobileNetworkCluster | null);

      return {
        id: row.id as string,
        name: (row.name as string | null) ?? null,
        biomass_type: row.biomass_type as string,
        lab_status: row.lab_status as string,
        cluster_id: row.cluster_id as string,
        cluster,
      };
    });
  }
}
