import type { LocationValue, UserProfile, VillageLocationValue } from "./index";

/** Loose row type for database query results until generated types are added. */
export type DbRow = Record<string, unknown>;

export interface ArtisanPro extends DbRow {
  id: string;
  name?: string;
  artisan_pro_code?: string;
  dmrv_id?: string;
}

export interface ArtisanProFeedstock extends DbRow {
  feedstock_name: string;
}

export interface ArtisanProVillage extends DbRow {
  id: string;
  village_name: string;
  location?: LocationValue | null;
}

export interface ArtisanProDetail extends ArtisanPro {
  gps_location?: LocationValue | null;
  estimated_production_m3_year?: string | number;
  real_production_last_year_m3?: string | number;
  proper_end_use_confirmed?: boolean;
  first_internal_inspection?: string;
  last_internal_inspection?: string;
  last_supervisor_name?: string;
  last_unannounced_inspection?: string;
  artisan_pro_feedstocks?: ArtisanProFeedstock[];
  artisan_pro_villages?: ArtisanProVillage[];
  kontikkis?: { id: string; kontikki_code: string }[];
}

export interface ArtisanProTableRow extends DbRow {
  id: string;
  code: string;
  name: string;
  villages: number;
  kontikkis: number;
  production: string | number;
}

export interface KontikkiOperatorAssignment extends DbRow {
  operator_id: string;
  users?: {
    id: string;
    full_name?: string;
    role?: string;
  };
}

export interface Kontikki extends DbRow {
  id: string;
  kontikki_code?: string;
  kontikki_name?: string | null;
  module_id?: string | null;
  port_id?: string | null;
  status?: KontikkiStatus;
  use_model?: "hub" | "mobile" | null;
  use_history?: Array<{ use: "hub" | "mobile"; from: string; to: string | null }>;
  kp_number?: string | null;
  zone_id?: string | null;
  zone_site_id?: string | null;
  zone_site?:
    | { id: string; site_name?: string | null }
    | { id: string; site_name?: string | null }[]
    | null;
  artisan_pro?: { id: string; name: string } | { id: string; name: string }[];
  kontikki_operators?: KontikkiOperatorAssignment[];
}

export type KontikkiStatus = "active" | "inactive";

export interface KontikkiDetail extends Kontikki {
  top_diameter_cm?: string | number;
  bottom_diameter_cm?: string | number;
  depth_cm?: string | number;
  capacity?: number | string | null;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_run_1_on?: string | null;
  density_run_2_on?: string | null;
  density_run_3_on?: string | null;
  density_video_url?: string | null;
  density_measured_on?: string | null;
  biochar_bulk_density_kg_m3?: number | null;
  top_photo_urls?: string[] | null;
  bottom_photo_urls?: string[] | null;
  top_photo_url?: string;
  side_photo_url?: string;
  plan_pdf_url?: string;
  artisan_pro?: { id: string; name: string };
  zone?: {
    id: string;
    name: string;
    zone_code?: string;
    registry?: string | null;
    zone_sites?: Array<{ id: string; site_name?: string | null }> | null;
  };
}

export interface KontikkiTableRow extends DbRow {
  id: string;
  kontikki_code: string;
  kontikki_name: string;
  module_id: string;
  port_id: string;
  zone: string;
  zone_id: string | null;
  site_name: string;
  capacity: string;
  bulk_density: string;
  operators: string;
  status: string;
  use_model: string;
  density_run_1?: number | null;
  density_run_2?: number | null;
  density_run_3?: number | null;
  density_run_1_on?: string | null;
  density_run_2_on?: string | null;
  density_run_3_on?: string | null;
  density_video?: string | null;
}

export interface ClusterPerson {
  id: string;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  role: string;
}

export interface ClusterVillage extends DbRow {
  id: string;
  village_name: string;
  mandal?: string | null;
  district?: string | null;
  state?: string | null;
}

export interface ClusterDetail extends DbRow {
  id: string;
  name: string;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  villages: ClusterVillage[];
  supervisors: ClusterPerson[];
  climapreneurs: ClusterPerson[];
}

export interface ClusterFormOptions {
  supervisors: ClusterPerson[];
  climapreneurs: ClusterPerson[];
}

export interface ClusterTableRow extends DbRow {
  id: string;
  name: string;
  villages: string;
  villageCount: number;
  supervisors: string;
  climapreneurs: string;
}

export interface Farmer extends DbRow {
  id: string;
  name?: string;
  biomass?: unknown;
}

export interface FarmerTableRow extends DbRow {
  id: string;
  name: string;
  mobile: string;
  address: string;
  landSize: number;
  biomass: number;
  enteredBy?: string | null;
  started?: string | null;
  received?: string | null;
}

/** Full row from the public.farms table. */
export interface FarmDetail extends DbRow {
  id: string;
  farmer_name: string;
  farmer_code?: string | null;
  father_spouse_name?: string | null;
  agri_id?: string | null;
  mobile_number: string | null;
  latitude: number;
  longitude: number;
  address: string;
  village?: string | null;
  mandal?: string | null;
  district?: string | null;
  state?: string | null;
  cluster_id?: string | null;
  cluster_village_id?: string | null;
  cluster?: { id: string; name: string } | null;
  total_land_size: number;
  owned_land_size?: number | null;
  leased_land_size?: number | null;
  crops: FarmerCrop[];
  interested_in_biochar: boolean;
  prior_biochar_exp: boolean;
  prior_biochar_acreage: number | null;
  estimated_biomass: number;
  farmer_photo_url?: string | null;
  created_by: string;
  assigned_to: string;
  created_at?: string;
  updated_at?: string;
  uploaded_at?: string | null;
  entered_by_name?: string | null;
  /** True when a biomass trip names this farmer. */
  has_biomass?: boolean;
}

export interface FarmerCrop {
  crop: string;
  acreage: number;
  sowing_date: string;
  estimated_harvest_date: string;
  /** Tonnes/acre used to estimate biomass for this crop. */
  biomass_rate?: number;
}

export interface Partner extends DbRow {
  id: string;
  name?: string;
}

export interface PartnerOrg extends Partner {
  org_name: string;
  cin_number?: string | null;
  base_location?: string;
  farmer_base?: number;
  status?: string;
  last_modified_at?: string;
  states_of_operation?: string[];
  crop_types?: string[];
  bank_account_holders_name?: string;
  bank_account_number?: string;
  bank_ifsc?: string;
  bank_name?: string;
  bank_branch?: string;
  bank_address?: string;
  pan_card_url?: string | null;
  mou_url?: string | null;
}

export interface Supervisor extends DbRow {
  id: string;
  full_name?: string;
  email?: string;
  phone?: string;
  status?: string;
}

export interface ClimapreneurBankAccount extends DbRow {
  id: string;
  user_id: string;
  account_holder_name: string;
  account_number: string;
  ifsc_code: string;
  bank_name: string;
  branch: string;
  bank_address: string;
  upi_id?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface Climapreneur extends DbRow {
  id: string;
  email: string;
  phone?: string | null;
  full_name?: string | null;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  status?: string | null;
  created_at?: string;
  bank_account?: ClimapreneurBankAccount | null;
  has_bank_account: boolean;
}

export interface ClimapreneurTableRow extends DbRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: string;
  bankDetails: string;
  raw: Climapreneur;
}

export interface TrainingRecord extends DbRow {
  id: string;
  supervisor_id: string;
  zone_id?: string | null;
  zone_site_id?: string | null;
  certificate_url: string;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  supervisor?: {
    id: string;
    full_name?: string | null;
  } | null;
  zone?: {
    id: string;
    name?: string | null;
  } | null;
  zone_site?: {
    id: string;
    site_name?: string | null;
  } | null;
}

export interface TrainingSupervisorOption {
  id: string;
  full_name: string;
}

export interface TrainingLocationOption {
  type: "zone" | "site";
  id: string;
  label: string;
}

export interface TrainingFormOptions {
  supervisors: TrainingSupervisorOption[];
  locations: TrainingLocationOption[];
}

export interface TrainingTableRow extends DbRow {
  id: string;
  supervisor: string;
  location: string;
  date: string;
  raw: TrainingRecord;
}

export type ZoneClass = "artisan_pro" | "csink" | "not_registered";

export type ZoneRegistry = "csi" | "rainbow" | "both";

export type ZoneStatus = "active" | "inactive";

export type ZoneSiteModel = "hub" | "mobile" | "both";

export interface ZoneSite extends DbRow {
  id: string;
  zone_id?: string;
  site_name?: string | null;
  site_model?: ZoneSiteModel;
  site_location?: LocationValue | null;
  boundary_geojson?: string | Record<string, unknown> | null;
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
  site_manager_name?: string | null;
  site_manager_email?: string | null;
  site_manager_mobile?: string | null;
  zone_site_villages?: Array<{
    cluster_village_id: string;
    cluster_villages?: {
      id: string;
      village_name?: string | null;
      cluster_id?: string | null;
    } | null;
  }>;
  partner_organizations?: {
    id: string;
    org_name: string;
  } | null;
}

export interface ZoneSupervisorAssignment extends DbRow {
  supervisor_id: string;
  users?: {
    id: string;
    full_name?: string;
    email?: string;
    phone?: string;
  };
}

export interface ZoneClusterAssignment extends DbRow {
  cluster_id: string;
  model?: "hub" | "mobile" | null;
  clusters?:
    | {
        id: string;
        name?: string;
      }
    | {
        id: string;
        name?: string;
      }[]
    | null;
}

export interface ZoneKontikkiRow extends DbRow {
  id: string;
  kontikki_code?: string;
  kontikki_name?: string | null;
  status?: string;
  module_id?: string | null;
  port_id?: string | null;
  kontikki_operators?: KontikkiOperatorAssignment[];
}

export interface Zone extends DbRow {
  id: string;
  zone_code?: string;
  registry_zone_id?: string | null;
  registry?: ZoneRegistry | null;
  name?: string;
  zone_class?: ZoneClass;
  status?: ZoneStatus;
  contact_name?: string;
  email?: string;
  mobile_number?: string;
  production_started_on?: string | null;
  zone_location?: LocationValue | null;
  operation_model?: ZoneSiteModel | null;
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
  partner_organizations?: {
    id: string;
    org_name: string;
  } | null;
  contract_url?: string | null;
  training_cert_url?: string | null;
  other_document_url?: string | null;
  other_document_urls?: string[] | null;
}

export interface ZoneDetail extends Zone {
  zone_sites?: ZoneSite[];
  zone_supervisors?: ZoneSupervisorAssignment[];
  zone_clusters?: ZoneClusterAssignment[];
  kontikkis?: ZoneKontikkiRow[];
}

export interface ZoneTableRow extends DbRow {
  id: string;
  code: string;
  registryId: string;
  name: string;
  zone_class: string;
  contact_name: string;
  mobile_number: string;
  models: string;
  sites: number;
}

export interface AffiliationFields {
  partner_organization_id: string;
  is_individual_contributor: boolean;
  is_from_krishe: boolean;
}

export interface ZoneSiteDraft extends AffiliationFields {
  clientId: string;
  /** Persisted zone_sites.id. Absent until the site has been saved. */
  id?: string;
  site_name: string;
  site_location: LocationValue | null;
  boundaryPoints: { latitude: number; longitude: number }[];
  site_manager_name: string;
  site_manager_email: string;
  site_manager_mobile: string;
  villageIds: string[];
}

export interface UserTableRow extends DbRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  status: string;
  raw: UserProfile;
}

export type FeedstockLabStatus =
  | "estimated"
  | "waiting_for_results"
  | "analysis_completed"
  | "superseded";

export type MethaneCompensationStrategy =
  | "offsetting_from_scp_fraction"
  | "csi_approved_avoidance_of_ghg";

export interface FeedstockZoneRef extends DbRow {
  id: string;
  name?: string;
  zone_code?: string | null;
  registry?: string | null;
}

export interface FeedstockDetail extends DbRow {
  id: string;
  name?: string | null;
  biomass_type: string;
  zone_id: string;
  carbon_content_percent?: number | null;
  hc_ratio?: number | null;
  lab_status?: FeedstockLabStatus | null;
  lab_submission_date?: string | null;
  lab_analysis_date?: string | null;
  biomass_preparation_instruction?: string | null;
  methane_compensation_strategy?: MethaneCompensationStrategy | null;
  lab_report_doc_url?: string | null;
  lab_report_image_url?: string | null;
  ghg_avoidance_approval_doc_url?: string | null;
  ghg_avoidance_approval_image_url?: string | null;
  zone?:
    | FeedstockZoneRef
    | FeedstockZoneRef[]
    | null;
  created_at?: string;
  updated_at?: string;
}

export interface FeedstockTableRow extends DbRow {
  id: string;
  name: string;
  biomass_type: string;
  zone: string;
  zone_id: string;
  lab_status: string;
  carbon_content: string;
}

export interface KilnTemperatureReading {
  time_offset_seconds: number;
  temperature: number;
  recorded_at: string;
  top_c?: number | null;
  middle_c?: number | null;
  bottom_c?: number | null;
  kiln_state?: string | null;
  top_valid?: boolean | null;
  middle_valid?: boolean | null;
  bottom_valid?: boolean | null;
  top_open?: boolean | null;
  middle_open?: boolean | null;
  bottom_open?: boolean | null;
  top_rate?: number | null;
  middle_rate?: number | null;
  bottom_rate?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  satellites?: number | null;
  utc_epoch?: number | null;
  uptime_s?: number | null;
}

export interface KilnBatchSummary extends DbRow {
  id: string;
  batch_name: string;
  kiln_id: string;
  kontikki_id: string | null;
  kontikki_code: string | null;
  latitude: number;
  longitude: number;
  start_time_utc: string;
  duration_seconds: number;
  ended_at: string;
  source_filename: string;
  created_at: string;
}

export interface KilnBatchDetail extends KilnBatchSummary {
  readings: KilnTemperatureReading[];
}

export interface KilnBatchTableRow extends DbRow {
  id: string;
  batch_name: string;
  kontikki_code: string;
  kiln_id: string;
  start_time: string;
  duration: string;
  data_points: string;
}
