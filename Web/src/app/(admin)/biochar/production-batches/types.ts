export interface ProductionBatchKiln {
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

export interface ProductionBatchPlace {
  id: string;
  kind: "hub" | "mobile";
  cluster_site_id: string | null;
  site_name: string;
  kilns: ProductionBatchKiln[];
}

export interface ProductionBatchSummary {
  id: string;
  batch_code: string;
  cluster_id: string;
  cluster_name: string;
  feedstock_id: string | null;
  feedstock_name: string;
  feedstock_class: "woody" | "other" | null;
  started_on: string;
  ended_on: string | null;
  dry_biochar_tonnes: number;
  biomass_kg: number;
  biochar_mass_kg: number;
  biochar_volume_liters: number;
  yield_ratio?: number | null;
  yield_run_count?: number;
  yield_ready?: boolean;
  backtracked_biomass_kg?: number | null;
  operation_model: "hub" | "mobile" | "both" | null;
  days: number;
  place_count: number;
  kiln_count: number;
  site_name: string;
}

export interface ProductionBatchDetail extends ProductionBatchSummary {
  places: ProductionBatchPlace[];
  unassigned_kilns: Array<{
    id: string;
    kontikki_code: string;
    kontikki_name: string;
    use_model: "hub" | "mobile" | null;
  }>;
  cluster_sites: BatchSite[];
}

export interface BatchSite {
  id: string;
  site_name: string;
  site_manager_name: string | null;
  site_manager_email: string | null;
  site_manager_mobile: string | null;
  site_location: { place_name?: string | null; lat?: number; lng?: number; address?: string | null } | null;
  boundary_geojson: unknown;
  partner_organization_id: string | null;
  is_individual_contributor: boolean;
  is_from_krishe: boolean;
}
