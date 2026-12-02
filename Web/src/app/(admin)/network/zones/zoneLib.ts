import {
  boundaryPointsToGeojson,
  parseBoundaryGeojson,
} from "@krishecarbon/shared";
import type {
  AffiliationFields,
  ZoneClass,
  ZoneStatus,
  LocationValue,
  ZoneRegistry,
  ZoneSite,
  ZoneSiteDraft,
  ZoneSiteModel,
} from "@/types";

// --- Affiliation ---

export const EMPTY_AFFILIATION: AffiliationFields = {
  partner_organization_id: "",
  is_individual_contributor: false,
  is_from_krishe: false,
};

export function affiliationToSelectValue(fields: AffiliationFields): string {
  if (fields.is_individual_contributor) return "individual";
  if (fields.is_from_krishe) return "krishe";
  return fields.partner_organization_id || "";
}

export function selectValueToAffiliation(value: string): AffiliationFields {
  if (value === "individual") {
    return {
      partner_organization_id: "",
      is_individual_contributor: true,
      is_from_krishe: false,
    };
  }
  if (value === "krishe") {
    return {
      partner_organization_id: "",
      is_individual_contributor: false,
      is_from_krishe: true,
    };
  }
  return {
    partner_organization_id: value,
    is_individual_contributor: false,
    is_from_krishe: false,
  };
}

export function isAffiliationComplete(fields: AffiliationFields): boolean {
  if (fields.is_individual_contributor || fields.is_from_krishe) return true;
  return Boolean(fields.partner_organization_id);
}

export function resolveAffiliationLabel(
  fields: AffiliationFields & {
    partner_organizations?:
      | { org_name?: string }
      | { org_name?: string }[]
      | null;
  },
): string {
  if (fields.is_individual_contributor) return "Individual contributor";
  if (fields.is_from_krishe) return "From Krishe";
  const partner = fields.partner_organizations;
  const orgName = Array.isArray(partner)
    ? partner[0]?.org_name
    : partner?.org_name;
  return orgName?.trim() || "—";
}

export function resolveSiteAffiliation(site: {
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
  partner_organizations?:
    | { org_name?: string }
    | { org_name?: string }[]
    | null;
}): string {
  if (site.is_from_krishe) return "From Krishe";
  if (site.is_individual_contributor) return "Individual contributor";
  const partner = site.partner_organizations;
  const orgName = Array.isArray(partner)
    ? partner[0]?.org_name
    : partner?.org_name;
  return orgName?.trim() || "—";
}

export function zoneRequiresSites(operationModel?: string | null): boolean {
  return operationModel === "hub" || operationModel === "both";
}

export function affiliationToDb(fields: AffiliationFields) {
  return {
    partner_organization_id:
      fields.is_individual_contributor || fields.is_from_krishe
        ? null
        : fields.partner_organization_id || null,
    is_individual_contributor: fields.is_individual_contributor,
    is_from_krishe: fields.is_from_krishe,
  };
}

export function affiliationFromZone(row: {
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
}): AffiliationFields {
  return {
    partner_organization_id: row.partner_organization_id ?? "",
    is_individual_contributor: Boolean(row.is_individual_contributor),
    is_from_krishe: Boolean(row.is_from_krishe),
  };
}

// --- Sites ---

export function createEmptySiteDraft(): ZoneSiteDraft {
  return {
    clientId: crypto.randomUUID(),
    site_name: "",
    site_location: null,
    boundaryPoints: [],
    site_manager_name: "",
    site_manager_email: "",
    site_manager_mobile: "",
    villageIds: [],
    ...EMPTY_AFFILIATION,
  };
}

export function siteToDraft(site: ZoneSite): ZoneSiteDraft {
  return {
    clientId: site.id,
    id: site.id,
    site_name: site.site_name ?? "",
    site_location: site.site_location ?? null,
    boundaryPoints: parseBoundaryGeojson(site.boundary_geojson),
    site_manager_name: site.site_manager_name ?? "",
    site_manager_email: site.site_manager_email ?? "",
    site_manager_mobile: site.site_manager_mobile ?? "",
    villageIds: (site.zone_site_villages ?? [])
      .map((row) => row.cluster_village_id)
      .filter((id): id is string => Boolean(id)),
    partner_organization_id: site.partner_organization_id ?? "",
    is_individual_contributor: site.is_individual_contributor ?? false,
    is_from_krishe: site.is_from_krishe ?? false,
  };
}

// --- Validation ---

export function isLocationComplete(
  location: LocationValue | null | undefined,
): boolean {
  return Boolean(location?.lat && location?.lng);
}

export function isSiteComplete(site: ZoneSiteDraft): boolean {
  return (
    Boolean(site.site_name.trim()) &&
    site.boundaryPoints.length >= 3 &&
    isLocationComplete(site.site_location) &&
    Boolean(site.site_manager_name.trim()) &&
    Boolean(site.site_manager_email.trim()) &&
    Boolean(site.site_manager_mobile.trim()) &&
    isAffiliationComplete(site)
  );
}

export function validateZoneCore(input: {
  name: string;
  contactName: string;
  email: string;
  mobileNumber: string;
  productionStartedOn: string;
  zoneLocation: LocationValue | null;
  affiliation: AffiliationFields;
  operationModel: ZoneSiteModel | "";
  registry: ZoneRegistry | "";
}): string | null {
  if (!input.name.trim()) return "Zone name is required.";
  if (!input.contactName.trim()) return "Contact name is required.";
  if (!input.email.trim()) return "Email is required.";
  if (!input.mobileNumber.trim()) return "Mobile number is required.";
  if (!input.registry) return "Select a registry: CSI or Rainbow.";
  if (
    (input.registry === "rainbow" || input.registry === "both") &&
    !input.productionStartedOn
  ) {
    return "Production start date is required for Rainbow.";
  }
  if (!isLocationComplete(input.zoneLocation)) {
    return "Zone location is required.";
  }
  if (!isAffiliationComplete(input.affiliation)) {
    return "Affiliation is required.";
  }
  if (!input.operationModel) {
    return "Select an operating model: Hub, Mobile, or Both.";
  }
  return null;
}

export function validateZoneSites(
  sites: ZoneSiteDraft[],
): string | null {
  if (sites.length === 0) return "Add at least one project site.";
  const incomplete = sites.find((site) => !isSiteComplete(site));
  if (incomplete) {
    return "Each project site needs a name, a drawn boundary, a location, site manager details, and affiliation.";
  }
  return null;
}

// --- Display formatters ---

export function formatZoneClass(value?: string) {
  if (value === "artisan_pro") return "Artisan Pro";
  if (value === "csink") return "CSink";
  if (value === "not_registered") return "Not Registered";
  return value ?? "—";
}

export function formatZoneRegistry(value?: string | null) {
  if (value === "csi") return "CSI";
  if (value === "rainbow") return "Rainbow";
  if (value === "both") return "CSI + Rainbow";
  return value ?? "—";
}

export function formatSiteModel(value?: string) {
  if (value === "hub") return "Hub";
  if (value === "mobile") return "Mobile";
  if (value === "both") return "Hub + Mobile";
  return value ?? "—";
}

export function resolveSupervisorNames(
  assignments:
    | Array<{
        users?: { full_name?: string } | { full_name?: string }[] | null;
      }>
    | null
    | undefined,
): string {
  if (!assignments?.length) return "None";
  const names = assignments
    .map((row) => {
      const user = Array.isArray(row.users) ? row.users[0] : row.users;
      return user?.full_name?.trim();
    })
    .filter((name): name is string => Boolean(name));
  return names.length ? names.join(", ") : "None";
}

export function resolveKontikkiOperators(
  assignments:
    | Array<{
        users?: { full_name?: string } | { full_name?: string }[] | null;
      }>
    | null
    | undefined,
): string {
  if (!assignments?.length) return "—";
  const names = assignments
    .map((row) => {
      const user = Array.isArray(row.users) ? row.users[0] : row.users;
      return user?.full_name?.trim();
    })
    .filter((name): name is string => Boolean(name));
  return names.length ? names.join(", ") : "—";
}

export function extractSupervisorIds(
  assignments:
    | Array<{
        supervisor_id?: string;
        users?: { id?: string } | { id?: string }[] | null;
      }>
    | null
    | undefined,
): string[] {
  if (!assignments?.length) return [];
  return assignments
    .map((row) => {
      if (row.supervisor_id) return row.supervisor_id;
      const user = Array.isArray(row.users) ? row.users[0] : row.users;
      return user?.id;
    })
    .filter((id): id is string => Boolean(id));
}

export type ZoneClusterSide = "hub" | "mobile";

export interface ZoneClusterAssignmentInput {
  cluster_id: string;
  model: ZoneClusterSide;
}

export function splitClusterAssignments(
  assignments:
    | Array<{
        cluster_id?: string;
        model?: string | null;
        clusters?: { id?: string } | { id?: string }[] | null;
      }>
    | null
    | undefined,
  operationModel?: string | null,
): { hub: string[]; mobile: string[] } {
  const hub: string[] = [];
  const mobile: string[] = [];
  for (const row of assignments ?? []) {
    const cluster = Array.isArray(row.clusters) ? row.clusters[0] : row.clusters;
    const id = row.cluster_id || cluster?.id;
    if (!id) continue;
    const side =
      row.model === "mobile" || row.model === "hub"
        ? row.model
        : operationModel === "mobile"
          ? "mobile"
          : "hub";
    (side === "mobile" ? mobile : hub).push(id);
  }
  return { hub, mobile };
}

export function validateZoneClusters(
  operationModel: ZoneSiteModel,
  hubClusterIds: string[],
  mobileClusterIds: string[],
): string | null {
  const hub = operationModel === "mobile" ? [] : uniqueIds(hubClusterIds);
  const mobile = operationModel === "hub" ? [] : uniqueIds(mobileClusterIds);
  if (hub.some((id) => mobile.includes(id))) {
    return "A cluster assigned to the hub cannot also be assigned to mobile.";
  }
  if (operationModel === "hub" && hub.length === 0) {
    return "Choose at least one cluster for the hub.";
  }
  if (operationModel === "mobile" && mobile.length === 0) {
    return "Choose at least one cluster for mobile.";
  }
  if (operationModel === "both" && hub.length + mobile.length === 0) {
    return "Choose which clusters are hub and which are mobile.";
  }
  return null;
}

function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
}

export function extractClusterIds(
  assignments:
    | Array<{
        cluster_id?: string;
        clusters?: { id?: string } | { id?: string }[] | null;
      }>
    | null
    | undefined,
): string[] {
  if (!assignments?.length) return [];
  return assignments
    .map((row) => {
      if (row.cluster_id) return row.cluster_id;
      const cluster = Array.isArray(row.clusters) ? row.clusters[0] : row.clusters;
      return cluster?.id;
    })
    .filter((id): id is string => Boolean(id));
}

// --- API payload ---

export interface ZoneSitePayload {
  id?: string;
  site_name: string;
  site_location: LocationValue;
  boundary_geojson: Record<string, unknown> | null;
  site_manager_name: string;
  site_manager_email: string;
  site_manager_mobile: string;
  village_ids?: string[];
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
}

export interface ZoneSavePayload {
  registry_zone_id?: string | null;
  registry: ZoneRegistry;
  name: string;
  zone_class: string;
  status: ZoneStatus;
  zone_location: LocationValue;
  contact_name?: string | null;
  email?: string | null;
  mobile_number?: string | null;
  production_started_on?: string | null;
  operation_model: ZoneSiteModel;
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
  contract_url?: string | null;
  training_cert_url?: string | null;
  other_document_url?: string | null;
  other_document_urls?: string[] | null;
  sites?: ZoneSitePayload[];
  supervisor_ids?: string[];
  cluster_assignments?: ZoneClusterAssignmentInput[];
}

function siteDraftToPayload(site: ZoneSiteDraft): ZoneSitePayload {
  return {
    ...(site.id ? { id: site.id } : {}),
    site_name: site.site_name.trim(),
    site_location: site.site_location!,
    boundary_geojson: JSON.parse(
      boundaryPointsToGeojson(site.boundaryPoints) ?? "null",
    ) as Record<string, unknown> | null,
    site_manager_name: site.site_manager_name.trim(),
    site_manager_email: site.site_manager_email.trim(),
    site_manager_mobile: site.site_manager_mobile.trim(),
    village_ids: uniqueIds(site.villageIds),
    partner_organization_id:
      site.is_individual_contributor || site.is_from_krishe
        ? null
        : site.partner_organization_id || null,
    is_individual_contributor: site.is_individual_contributor,
    is_from_krishe: site.is_from_krishe,
  };
}

export function buildZoneSavePayload(input: {
  registryZoneId: string;
  registry: ZoneRegistry;
  name: string;
  zoneClass: ZoneClass;
  status: ZoneStatus;
  zoneLocation: LocationValue;
  contactName: string;
  email: string;
  mobileNumber: string;
  productionStartedOn: string;
  affiliation: AffiliationFields;
  operationModel: ZoneSiteModel;
  confirmedSites: ZoneSiteDraft[];
  supervisorIds: string[];
  hubClusterIds: string[];
  mobileClusterIds: string[];
  contractUrl?: string | null;
  trainingCertUrl?: string | null;
  otherDocumentUrl?: string | null;
  otherDocumentUrls?: string[] | null;
}): ZoneSavePayload {
  const payload: ZoneSavePayload = {
    registry_zone_id: input.registryZoneId.trim() || null,
    registry: input.registry,
    name: input.name.trim(),
    zone_class: input.zoneClass,
    status: input.status,
    zone_location: input.zoneLocation,
    contact_name: input.contactName.trim(),
    email: input.email.trim(),
    mobile_number: input.mobileNumber.trim(),
    production_started_on: input.productionStartedOn || null,
    operation_model: input.operationModel,
    supervisor_ids: input.supervisorIds,
    cluster_assignments: [
      ...(input.operationModel === "mobile" ? [] : uniqueIds(input.hubClusterIds)).map(
        (cluster_id) => ({ cluster_id, model: "hub" as const }),
      ),
      ...(input.operationModel === "hub" ? [] : uniqueIds(input.mobileClusterIds)).map(
        (cluster_id) => ({ cluster_id, model: "mobile" as const }),
      ),
    ],
    ...affiliationToDb(input.affiliation),
  };

  if (input.operationModel === "mobile") {
    payload.sites = [];
  } else if (input.confirmedSites.length > 0) {
    payload.sites = input.confirmedSites.map(siteDraftToPayload);
  }
  if (input.contractUrl !== undefined) payload.contract_url = input.contractUrl;
  if (input.trainingCertUrl !== undefined) {
    payload.training_cert_url = input.trainingCertUrl;
  }
  if (input.otherDocumentUrl !== undefined) {
    payload.other_document_url = input.otherDocumentUrl;
  }
  if (input.otherDocumentUrls !== undefined) {
    payload.other_document_urls = input.otherDocumentUrls;
  }

  return payload;
}

export function normalizeOtherDocumentPaths(zone: {
  other_document_urls?: string[] | null;
  other_document_url?: string | null;
}): string[] {
  if (zone.other_document_urls?.length) {
    return zone.other_document_urls.filter(Boolean);
  }
  if (zone.other_document_url) {
    return [zone.other_document_url];
  }
  return [];
}
