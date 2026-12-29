import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canManageZones,
  canViewNetwork,
  isDmrvViewer,
  withoutPeopleForDmrvViewer,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';
import { normalizeSiteBoundary } from './site-boundary';
import {
  blockedSiteRemovalMessage,
  isBiomassSiteReferenceError,
  planSiteSync,
} from './site-sync';

export type ZoneSiteModel = 'hub' | 'mobile' | 'both';
export type ZoneClass = 'artisan_pro' | 'csink' | 'not_registered';
export type ZoneRegistry = 'csi' | 'rainbow' | 'both';
export type ZoneStatus = 'active' | 'inactive';

const ZONE_REGISTRIES: ZoneRegistry[] = ['csi', 'rainbow', 'both'];
const ASSIGNABLE_REGISTRIES: ZoneRegistry[] = ['csi', 'rainbow'];

function normalizeRegistry(
  value: string | null | undefined,
): ZoneRegistry | null {
  if (!value) return null;
  if (ZONE_REGISTRIES.includes(value as ZoneRegistry)) {
    return value as ZoneRegistry;
  }
  throw new BadRequestException('Registry must be CSI or Rainbow.');
}

function requireAssignableRegistry(
  value: string | null | undefined,
): ZoneRegistry {
  const registry = normalizeRegistry(value);
  if (!registry || !ASSIGNABLE_REGISTRIES.includes(registry)) {
    throw new BadRequestException(
      'Select CSI or Rainbow. This cannot be changed later because the two registries use different production data.',
    );
  }
  return registry;
}

export interface AffiliationPayload {
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
}

export interface LocationPayload {
  lat: number;
  lng: number;
  place_name?: string | null;
  address?: string | null;
  source?: string;
}

export interface ZoneSitePayload extends AffiliationPayload {
  id?: string | null;
  site_name: string;
  site_location: LocationPayload;
  boundary_geojson?: Record<string, unknown> | string | null;
  site_manager_name: string;
  site_manager_email: string;
  site_manager_mobile: string;
  village_ids?: string[];
}

export interface ZoneClusterAssignmentInput {
  cluster_id: string;
  model: 'hub' | 'mobile';
}

function hubClusterIds(assignments: ZoneClusterAssignmentInput[]): string[] {
  return assignments
    .filter((row) => row.model === 'hub')
    .map((row) => row.cluster_id);
}

export interface CreateZonePayload {
  registry_zone_id?: string | null;
  registry?: ZoneRegistry | null;
  name: string;
  zone_class?: ZoneClass;
  status?: ZoneStatus;
  zone_location: LocationPayload;
  contact_name?: string | null;
  email?: string | null;
  mobile_number?: string | null;
  production_started_on?: string | null;
  operation_model?: ZoneSiteModel | null;
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
  contract_url?: string | null;
  training_cert_url?: string | null;
  other_document_url?: string | null;
  other_document_urls?: string[] | null;
  sites?: ZoneSitePayload[];
  supervisor_ids?: string[];
  cluster_ids?: string[];
  cluster_assignments?: ZoneClusterAssignmentInput[];
}

export interface UpdateZonePayload extends Partial<CreateZonePayload> {
  contract_url?: string | null;
  training_cert_url?: string | null;
  other_document_url?: string | null;
  other_document_urls?: string[] | null;
}

const ZONE_SELECT = `
  *,
  partner_organizations (
    id,
    org_name
  ),
  zone_sites (
    id,
    site_name,
    site_model,
    site_location,
    boundary_geojson,
    partner_organization_id,
    is_individual_contributor,
    is_from_krishe,
    site_manager_name,
    site_manager_email,
    site_manager_mobile,
    partner_organizations (
      id,
      org_name
    )
  )
`;

@Injectable()
export class ZonesService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  private assertCanManage(user: AuthenticatedUser): void {
    if (!canManageZones(user.role)) {
      throw new ForbiddenException('Not allowed to manage zones');
    }
  }

  private affiliationToDb(fields: AffiliationPayload) {
    const isIndividual = Boolean(fields.is_individual_contributor);
    const isKrishe = Boolean(fields.is_from_krishe);
    return {
      partner_organization_id:
        isIndividual || isKrishe
          ? null
          : (fields.partner_organization_id ?? null),
      is_individual_contributor: isIndividual,
      is_from_krishe: isKrishe,
    };
  }

  private generateZoneCode(): string {
    return `BP-${Date.now().toString(36).toUpperCase()}`;
  }

  private assertCanView(user: AuthenticatedUser): void {
    if (!canViewNetwork(user.role)) {
      throw new ForbiddenException('Not allowed to view this record');
    }
  }

  private forViewer<T>(user: AuthenticatedUser, value: T): T {
    return isDmrvViewer(user.role) ? withoutPeopleForDmrvViewer(value) : value;
  }

  async findAll(user: AuthenticatedUser) {
    this.assertCanView(user);

    const { data, error } = await this.db
      .from('zones')
      .select(
        `
        id,
        zone_code,
        registry_zone_id,
        registry,
        name,
        zone_class,
        status,
        contact_name,
        mobile_number,
        operation_model,
        zone_sites ( id, site_name )
      `,
      )
      .order('created_at', { ascending: false });

    if (error) throw new BadRequestException(error.message);
    return this.forViewer(user, data ?? []);
  }

  async listClusterClaims(user: AuthenticatedUser) {
    this.assertCanView(user);

    const { data, error } = await this.db
      .from('zone_clusters')
      .select('cluster_id, zone_id, model');

    if (error) throw new BadRequestException(error.message);

    const links = data ?? [];
    const zoneIds = [
      ...new Set(links.map((row) => row.zone_id as string).filter(Boolean)),
    ];
    const names = new Map<string, string>();
    if (zoneIds.length > 0) {
      const { data: zones, error: zonesError } = await this.db
        .from('zones')
        .select('id, name')
        .in('id', zoneIds);
      if (zonesError) throw new BadRequestException(zonesError.message);
      for (const zone of zones ?? []) {
        names.set(zone.id as string, (zone.name as string) || 'Unnamed zone');
      }
    }

    return links.map((row) => ({
      cluster_id: row.cluster_id as string,
      zone_id: row.zone_id as string,
      zone_name: names.get(row.zone_id as string) ?? 'Unnamed zone',
      model: row.model === 'mobile' ? 'mobile' : 'hub',
    }));
  }

  async findById(user: AuthenticatedUser, id: string) {
    this.assertCanView(user);

    const { data, error } = await this.db
      .from('zones')
      .select(ZONE_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('Zone not found');
    return this.forViewer(user, await this.attachAssignments(data, id));
  }

  private async attachAssignments<T extends Record<string, unknown>>(
    zone: T,
    zoneId: string,
  ): Promise<T> {
    const withSupervisors = await this.attachSupervisors(zone, zoneId);
    const withClusters = await this.attachClusters(withSupervisors, zoneId);
    const withVillages = await this.attachSiteVillages(withClusters);
    return this.attachKontikkis(withVillages, zoneId);
  }

  private async attachSupervisors<T extends Record<string, unknown>>(
    zone: T,
    zoneId: string,
  ): Promise<T> {
    const { data: links, error } = await this.db
      .from('zone_supervisors')
      .select('supervisor_id')
      .eq('zone_id', zoneId);

    if (error) throw new BadRequestException(error.message);

    if (!links?.length) {
      return { ...zone, zone_supervisors: [] };
    }

    const supervisorIds = links.map((row) => row.supervisor_id as string);
    const { data: users, error: usersError } = await this.db
      .from('users')
      .select('id, full_name, email, phone')
      .in('id', supervisorIds);

    if (usersError) throw new BadRequestException(usersError.message);

    const usersById = new Map(
      (users ?? []).map((row) => [row.id as string, row]),
    );

    return {
      ...zone,
      zone_supervisors: links.map((row) => ({
        supervisor_id: row.supervisor_id,
        users: usersById.get(row.supervisor_id as string) ?? null,
      })),
    };
  }

  private async attachClusters<T extends Record<string, unknown>>(
    zone: T,
    zoneId: string,
  ): Promise<T> {
    const { data: links, error } = await this.db
      .from('zone_clusters')
      .select('cluster_id, model')
      .eq('zone_id', zoneId);

    if (error) throw new BadRequestException(error.message);

    if (!links?.length) {
      return { ...zone, zone_clusters: [] };
    }

    const clusterIds = links.map((row) => row.cluster_id as string);
    const { data: clusters, error: clustersError } = await this.db
      .from('clusters')
      .select('id, name')
      .in('id', clusterIds)
      .order('name', { ascending: true });

    if (clustersError) throw new BadRequestException(clustersError.message);

    const clustersById = new Map(
      (clusters ?? []).map((row) => [row.id as string, row]),
    );

    return {
      ...zone,
      zone_clusters: links.map((row) => ({
        cluster_id: row.cluster_id,
        model: row.model === 'mobile' ? 'mobile' : 'hub',
        clusters: clustersById.get(row.cluster_id as string) ?? null,
      })),
    };
  }

  private async attachKontikkis<T extends Record<string, unknown>>(
    zone: T,
    zoneId: string,
  ): Promise<T> {
    const { data: kontikkis, error } = await this.db
      .from('kontikkis')
      .select('id, kontikki_code, kontikki_name, status, module_id, port_id')
      .eq('zone_id', zoneId)
      .order('kontikki_code', { ascending: true });

    if (error) throw new BadRequestException(error.message);
    if (!kontikkis?.length) {
      return { ...zone, kontikkis: [] };
    }

    const kontikkiIds = kontikkis.map((row) => row.id as string);
    const { data: links, error: linkError } = await this.db
      .from('kontikki_operators')
      .select('kontikki_id, operator_id')
      .in('kontikki_id', kontikkiIds);

    if (linkError) throw new BadRequestException(linkError.message);

    const operatorIds = [
      ...new Set((links ?? []).map((row) => row.operator_id as string)),
    ];
    const usersById = new Map<string, Record<string, unknown>>();
    if (operatorIds.length > 0) {
      const { data: users, error: usersError } = await this.db
        .from('users')
        .select('id, full_name, role')
        .in('id', operatorIds);
      if (usersError) throw new BadRequestException(usersError.message);
      for (const user of users ?? []) {
        usersById.set(user.id as string, user);
      }
    }

    const operatorsByKontikki = new Map<
      string,
      Array<{ operator_id: string; users: Record<string, unknown> | null }>
    >();
    for (const link of links ?? []) {
      const kontikkiId = link.kontikki_id as string;
      const current = operatorsByKontikki.get(kontikkiId) ?? [];
      current.push({
        operator_id: link.operator_id as string,
        users: usersById.get(link.operator_id as string) ?? null,
      });
      operatorsByKontikki.set(kontikkiId, current);
    }

    return {
      ...zone,
      kontikkis: kontikkis.map((row) => ({
        ...row,
        kontikki_operators: operatorsByKontikki.get(row.id as string) ?? [],
      })),
    };
  }

  async create(user: AuthenticatedUser, payload: CreateZonePayload) {
    this.assertCanManage(user);

    const { data, error } = await this.db
      .from('zones')
      .insert({
        zone_code: this.generateZoneCode(),
        registry_zone_id: payload.registry_zone_id?.trim() || null,
        registry: requireAssignableRegistry(payload.registry),
        name: payload.name.trim(),
        zone_class: payload.zone_class ?? 'artisan_pro',
        status: payload.status ?? 'active',
        zone_location: payload.zone_location,
        contact_name: payload.contact_name?.trim() || null,
        email: payload.email?.trim() || null,
        mobile_number: payload.mobile_number?.trim() || null,
        production_started_on: payload.production_started_on || null,
        operation_model: payload.operation_model ?? null,
        contract_url: payload.contract_url ?? null,
        training_cert_url: payload.training_cert_url ?? null,
        other_document_url: payload.other_document_url ?? null,
        other_document_urls: payload.other_document_urls ?? [],
        ...this.affiliationToDb(payload),
      })
      .select('id')
      .single();

    if (error) throw new BadRequestException(error.message);

    const id = data.id as string;

    try {
      if (payload.operation_model) {
        const assignments = this.normalizeClusterAssignments(
          payload.operation_model,
          payload.cluster_assignments,
          payload.cluster_ids,
        );
        this.assertAssignmentShape(payload.operation_model, assignments);
        await this.assertClustersFree(id, assignments);
        await this.syncClusterRows(id, assignments);

        if (payload.sites?.length) {
          await this.insertSites(
            id,
            payload.operation_model,
            payload.sites,
            hubClusterIds(assignments),
          );
        }
      } else if (
        (payload.cluster_assignments?.length ?? 0) > 0 ||
        (payload.cluster_ids?.length ?? 0) > 0 ||
        (payload.sites?.length ?? 0) > 0
      ) {
        throw new BadRequestException(
          'Sites and the operating model belong on the production batch.',
        );
      }

      if (payload.supervisor_ids !== undefined) {
        await this.syncSupervisorRows(id, payload.supervisor_ids);
      }

      return this.findById(user, id);
    } catch (err) {
      await this.db.from('zones').delete().eq('id', id);
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Failed to create zone',
      );
    }
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    payload: UpdateZonePayload,
  ) {
    this.assertCanManage(user);
    const existing = await this.ensureZoneExists(id);

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (payload.registry_zone_id !== undefined) {
      updates.registry_zone_id =
        payload.registry_zone_id?.trim() || null;
    }
    if (payload.registry !== undefined) {
      const nextRegistry = normalizeRegistry(payload.registry);
      if (existing.registry) {
        if (nextRegistry && nextRegistry !== existing.registry) {
          throw new BadRequestException(
            'Zone registry cannot be changed after it is set. CSI and Rainbow use different production tables.',
          );
        }
      } else {
        updates.registry = requireAssignableRegistry(payload.registry);
      }
    }
    if (payload.name !== undefined) updates.name = payload.name.trim();
    if (payload.zone_class !== undefined) {
      updates.zone_class = payload.zone_class;
    }
    if (payload.status !== undefined) {
      updates.status = payload.status;
    }
    if (payload.zone_location !== undefined) {
      updates.zone_location = payload.zone_location;
    }
    if (payload.contact_name !== undefined) {
      updates.contact_name = payload.contact_name?.trim() || null;
    }
    if (payload.email !== undefined) {
      updates.email = payload.email?.trim() || null;
    }
    if (payload.mobile_number !== undefined) {
      updates.mobile_number = payload.mobile_number?.trim() || null;
    }
    if (payload.production_started_on !== undefined) {
      updates.production_started_on = payload.production_started_on || null;
    }
    if (payload.operation_model !== undefined) {
      updates.operation_model = payload.operation_model;
    }
    if (
      payload.partner_organization_id !== undefined ||
      payload.is_individual_contributor !== undefined ||
      payload.is_from_krishe !== undefined
    ) {
      Object.assign(updates, this.affiliationToDb(payload));
    }
    if (payload.contract_url !== undefined) {
      updates.contract_url = payload.contract_url;
    }
    if (payload.training_cert_url !== undefined) {
      updates.training_cert_url = payload.training_cert_url;
    }
    if (payload.other_document_url !== undefined) {
      updates.other_document_url = payload.other_document_url;
    }
    if (payload.other_document_urls !== undefined) {
      updates.other_document_urls = payload.other_document_urls;
    }

    const { error } = await this.db
      .from('zones')
      .update(updates)
      .eq('id', id);

    if (error) throw new BadRequestException(error.message);

    if (payload.supervisor_ids !== undefined) {
      await this.syncSupervisorRows(id, payload.supervisor_ids);
    }

    const touchesClusters =
      payload.cluster_assignments !== undefined ||
      payload.cluster_ids !== undefined ||
      payload.operation_model !== undefined;
    let assignments: ZoneClusterAssignmentInput[] | null = null;
    if (touchesClusters) {
      const operationModel =
        payload.operation_model ?? (await this.getOperationModel(id));
      assignments =
        payload.cluster_assignments !== undefined ||
        payload.cluster_ids !== undefined
          ? this.normalizeClusterAssignments(
              operationModel,
              payload.cluster_assignments,
              payload.cluster_ids,
            )
          : await this.currentClusterAssignments(id);
      this.assertAssignmentShape(operationModel, assignments);
      await this.assertClustersFree(id, assignments);
      await this.syncClusterRows(id, assignments);
    }

    if (payload.sites !== undefined) {
      const operationModel =
        payload.operation_model ?? (await this.getOperationModel(id));
      const hubIds = hubClusterIds(
        assignments ?? (await this.currentClusterAssignments(id)),
      );
      await this.syncSites(id, operationModel, payload.sites, hubIds);
    }

    return this.findById(user, id);
  }

  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanManage(user);

    const { error } = await this.db
      .from('zones')
      .delete()
      .eq('id', id);

    if (error) throw new BadRequestException(error.message);
  }

  private async getOperationModel(id: string): Promise<ZoneSiteModel> {
    const { data, error } = await this.db
      .from('zones')
      .select('operation_model')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data?.operation_model) {
      throw new BadRequestException('Zone operation model is missing.');
    }

    return data.operation_model as ZoneSiteModel;
  }

  private requireSiteBoundary(value: unknown): Record<string, unknown> {
    const boundary = normalizeSiteBoundary(value);
    if (!boundary) {
      throw new BadRequestException(
        'Draw the project site boundary. A site needs at least three corners.',
      );
    }
    return boundary;
  }

  private siteColumns(site: ZoneSitePayload) {
    return {
      site_name: site.site_name.trim(),
      site_model: 'hub',
      site_location: site.site_location,
      boundary_geojson: this.requireSiteBoundary(site.boundary_geojson),
      site_manager_name: site.site_manager_name.trim(),
      site_manager_email: site.site_manager_email.trim(),
      site_manager_mobile: site.site_manager_mobile.trim(),
      ...this.affiliationToDb(site),
    };
  }

  private async insertSites(
    zoneId: string,
    operationModel: ZoneSiteModel,
    sites: ZoneSitePayload[],
    hubIds: string[],
  ): Promise<void> {
    if (!sites.length) return;
    if (operationModel === 'mobile') {
      throw new BadRequestException(
        'Mobile zones do not register project sites.',
      );
    }
    if (!hubIds.length) {
      throw new BadRequestException(
        'Choose the hub clusters before registering sites.',
      );
    }

    for (const site of sites) {
      const { data, error } = await this.db
        .from('zone_sites')
        .insert({
          zone_id: zoneId,
          ...this.siteColumns(site),
        })
        .select('id')
        .single();
      if (error) throw new BadRequestException(error.message);
      await this.syncSiteVillages(
        data.id as string,
        site.village_ids ?? [],
        hubIds,
      );
    }
  }

  private async syncSites(
    zoneId: string,
    operationModel: ZoneSiteModel,
    sites: ZoneSitePayload[],
    hubIds: string[],
  ): Promise<void> {
    if (operationModel === 'mobile' && sites.length > 0) {
      throw new BadRequestException(
        'Mobile zones do not register project sites.',
      );
    }
    if (sites.length > 0 && !hubIds.length) {
      throw new BadRequestException(
        'Choose the hub clusters before registering sites.',
      );
    }
    const { data, error } = await this.db
      .from('zone_sites')
      .select('id, site_name')
      .eq('zone_id', zoneId);

    if (error) throw new BadRequestException(error.message);

    const existing = (data ?? []) as Array<{
      id: string;
      site_name: string | null;
    }>;
    const plan = planSiteSync(existing, sites);
    await this.assertSitesCanBeRemoved(plan.deleteIds, existing);

    for (const update of plan.updates) {
      const { error: updateError } = await this.db
        .from('zone_sites')
        .update(this.siteColumns(update.site))
        .eq('id', update.id)
        .eq('zone_id', zoneId);

      if (updateError) throw new BadRequestException(updateError.message);
      await this.syncSiteVillages(
        update.id,
        update.site.village_ids ?? [],
        hubIds,
      );
    }

    await this.insertSites(zoneId, operationModel, plan.inserts, hubIds);

    if (!plan.deleteIds.length) return;

    const { error: deleteError } = await this.db
      .from('zone_sites')
      .delete()
      .in('id', plan.deleteIds)
      .eq('zone_id', zoneId);

    if (deleteError) {
      throw new BadRequestException(
        isBiomassSiteReferenceError(deleteError.message)
          ? blockedSiteRemovalMessage([])
          : deleteError.message,
      );
    }
  }

  private async assertSitesCanBeRemoved(
    siteIds: string[],
    existing: Array<{ id: string; site_name: string | null }>,
  ): Promise<void> {
    if (!siteIds.length) return;

    const { data, error } = await this.db
      .from('biomass_collections')
      .select('zone_site_id')
      .in('zone_site_id', siteIds);

    if (error) throw new BadRequestException(error.message);

    const usedIds = new Set(
      (data ?? [])
        .map((row) => row.zone_site_id as string | null)
        .filter((id): id is string => Boolean(id)),
    );
    if (!usedIds.size) return;

    const names = existing
      .filter((site) => usedIds.has(site.id))
      .map((site) => site.site_name?.trim() || 'Unnamed site');

    throw new BadRequestException(blockedSiteRemovalMessage(names));
  }

  private async syncSupervisorRows(
    zoneId: string,
    supervisorIds: string[],
  ): Promise<void> {
    const { error: deleteError } = await this.db
      .from('zone_supervisors')
      .delete()
      .eq('zone_id', zoneId);

    if (deleteError) throw new BadRequestException(deleteError.message);

    if (supervisorIds.length > 0) {
      const { error: insertError } = await this.db
        .from('zone_supervisors')
        .insert(
          supervisorIds.map((supervisor_id) => ({
            zone_id: zoneId,
            supervisor_id,
          })),
        );

      if (insertError) throw new BadRequestException(insertError.message);
    }
  }

  private normalizeClusterAssignments(
    operationModel: ZoneSiteModel,
    assignments: ZoneClusterAssignmentInput[] | undefined,
    clusterIds: string[] | undefined,
  ): ZoneClusterAssignmentInput[] {
    const source =
      assignments ??
      (clusterIds ?? []).map((cluster_id) => ({
        cluster_id,
        model:
          operationModel === 'mobile'
            ? ('mobile' as const)
            : ('hub' as const),
      }));

    const byCluster = new Map<string, 'hub' | 'mobile'>();
    for (const row of source) {
      const clusterId = row.cluster_id?.trim();
      if (!clusterId) continue;
      if (row.model !== 'hub' && row.model !== 'mobile') {
        throw new BadRequestException(
          'Each cluster is either hub or mobile.',
        );
      }
      const previous = byCluster.get(clusterId);
      if (previous && previous !== row.model) {
        throw new BadRequestException(
          'A cluster assigned to the hub cannot also be assigned to mobile.',
        );
      }
      byCluster.set(clusterId, row.model);
    }

    return [...byCluster.entries()].map(([cluster_id, model]) => ({
      cluster_id,
      model,
    }));
  }

  private assertAssignmentShape(
    operationModel: ZoneSiteModel,
    assignments: ZoneClusterAssignmentInput[],
  ): void {
    const hub = assignments.filter((row) => row.model === 'hub');
    const mobile = assignments.filter((row) => row.model === 'mobile');
    if (operationModel === 'hub' && mobile.length) {
      throw new BadRequestException(
        'This zone is hub only. Move every cluster onto the hub.',
      );
    }
    if (operationModel === 'mobile' && hub.length) {
      throw new BadRequestException(
        'This zone is mobile only. Move every cluster onto mobile.',
      );
    }
    if (operationModel === 'hub' && !hub.length) {
      throw new BadRequestException('Choose at least one cluster for the hub.');
    }
    if (operationModel === 'mobile' && !mobile.length) {
      throw new BadRequestException('Choose at least one cluster for mobile.');
    }
    if (operationModel === 'both' && !hub.length && !mobile.length) {
      throw new BadRequestException(
        'Choose which clusters are hub and which are mobile.',
      );
    }
  }

  private async currentClusterAssignments(
    zoneId: string,
  ): Promise<ZoneClusterAssignmentInput[]> {
    const { data, error } = await this.db
      .from('zone_clusters')
      .select('cluster_id, model')
      .eq('zone_id', zoneId);
    if (error) throw new BadRequestException(error.message);
    return (data ?? []).map((row) => ({
      cluster_id: row.cluster_id as string,
      model: row.model === 'mobile' ? 'mobile' : 'hub',
    }));
  }

  private async assertClustersFree(
    zoneId: string,
    assignments: ZoneClusterAssignmentInput[],
  ): Promise<void> {
    const ids = assignments.map((row) => row.cluster_id);
    if (!ids.length) return;

    const { data: clusters, error } = await this.db
      .from('clusters')
      .select('id, name')
      .in('id', ids);
    if (error) throw new BadRequestException(error.message);
    if ((clusters ?? []).length !== ids.length) {
      throw new BadRequestException(
        'One or more selected clusters were not found.',
      );
    }

    const { data: taken, error: takenError } = await this.db
      .from('zone_clusters')
      .select('cluster_id, zone_id')
      .in('cluster_id', ids)
      .neq('zone_id', zoneId);
    if (takenError) throw new BadRequestException(takenError.message);
    if (!taken?.length) return;

    const names = new Map(
      (clusters ?? []).map((row) => [
        row.id as string,
        (row.name as string)?.trim() || 'Unnamed cluster',
      ]),
    );
    const zoneIds = [...new Set(taken.map((row) => row.zone_id as string))];
    const { data: zones, error: zonesError } = await this.db
      .from('zones')
      .select('id, name')
      .in('id', zoneIds);
    if (zonesError) throw new BadRequestException(zonesError.message);
    const zoneNames = new Map(
      (zones ?? []).map((row) => [
        row.id as string,
        (row.name as string)?.trim() || 'another zone',
      ]),
    );
    const first = taken[0];
    throw new BadRequestException(
      `${names.get(first.cluster_id as string) ?? 'A cluster'} is already assigned to ${zoneNames.get(first.zone_id as string) ?? 'another zone'}.`,
    );
  }

  private async syncSiteVillages(
    siteId: string,
    villageIds: string[],
    hubIds: string[],
  ): Promise<void> {
    const uniqueIds = [...new Set(villageIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueIds.length > 0) {
      const { data, error } = await this.db
        .from('cluster_villages')
        .select('id, cluster_id, village_name')
        .in('id', uniqueIds);
      if (error) throw new BadRequestException(error.message);
      const villages = data ?? [];
      if (villages.length !== uniqueIds.length) {
        throw new BadRequestException(
          'One or more selected villages were not found.',
        );
      }
      const hub = new Set(hubIds);
      const outside = villages.find(
        (village) => !hub.has(village.cluster_id as string),
      );
      if (outside) {
        throw new BadRequestException(
          `${(outside.village_name as string)?.trim() || 'A village'} is not in a hub cluster for this zone.`,
        );
      }
    }

    const { error: deleteError } = await this.db
      .from('zone_site_villages')
      .delete()
      .eq('zone_site_id', siteId);
    if (deleteError) throw new BadRequestException(deleteError.message);

    if (!uniqueIds.length) return;
    const { error: insertError } = await this.db
      .from('zone_site_villages')
      .insert(
        uniqueIds.map((cluster_village_id) => ({
          zone_site_id: siteId,
          cluster_village_id,
        })),
      );
    if (insertError) throw new BadRequestException(insertError.message);
  }

  private async attachSiteVillages<T extends Record<string, unknown>>(
    zone: T,
  ): Promise<T> {
    const sites = Array.isArray(zone.zone_sites)
      ? (zone.zone_sites as Array<Record<string, unknown>>)
      : [];
    if (!sites.length) return zone;

    const siteIds = sites
      .map((site) => site.id as string | undefined)
      .filter((id): id is string => Boolean(id));
    if (!siteIds.length) return zone;

    const { data: links, error } = await this.db
      .from('zone_site_villages')
      .select('zone_site_id, cluster_village_id')
      .in('zone_site_id', siteIds);
    if (error) throw new BadRequestException(error.message);
    if (!links?.length) {
      return {
        ...zone,
        zone_sites: sites.map((site) => ({ ...site, zone_site_villages: [] })),
      };
    }

    const villageIds = [
      ...new Set(links.map((row) => row.cluster_village_id as string)),
    ];
    const { data: villages, error: villagesError } = await this.db
      .from('cluster_villages')
      .select('id, village_name, cluster_id')
      .in('id', villageIds);
    if (villagesError) throw new BadRequestException(villagesError.message);
    const villagesById = new Map(
      (villages ?? []).map((row) => [row.id as string, row]),
    );

    return {
      ...zone,
      zone_sites: sites.map((site) => ({
        ...site,
        zone_site_villages: links
          .filter((row) => row.zone_site_id === site.id)
          .map((row) => ({
            cluster_village_id: row.cluster_village_id,
            cluster_villages:
              villagesById.get(row.cluster_village_id as string) ?? null,
          })),
      })),
    };
  }

  private async syncClusterRows(
    zoneId: string,
    assignments: ZoneClusterAssignmentInput[],
  ): Promise<void> {
    const { error: deleteError } = await this.db
      .from('zone_clusters')
      .delete()
      .eq('zone_id', zoneId);

    if (deleteError) throw new BadRequestException(deleteError.message);

    if (assignments.length > 0) {
      const { error: insertError } = await this.db
        .from('zone_clusters')
        .insert(
          assignments.map((row) => ({
            zone_id: zoneId,
            cluster_id: row.cluster_id,
            model: row.model,
          })),
        );

      if (insertError) throw new BadRequestException(insertError.message);
    }
  }

  private async ensureZoneExists(id: string): Promise<{
    id: string;
    registry: ZoneRegistry | null;
  }> {
    const { data, error } = await this.db
      .from('zones')
      .select('id, registry')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('Zone not found');
    return {
      id: data.id as string,
      registry: (data.registry as ZoneRegistry | null) ?? null,
    };
  }
}
