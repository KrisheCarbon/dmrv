"use server";

import { backendFetch, backendQuery } from "@/lib/backendApi";
import type { QueryResult } from "@/lib/queryResult";

export interface ProductionBatchKiln {
  id: string;
  place_id: string;
  kontikki_id: string;
  kontikki_code: string;
  kontikki_name: string;
  feedstock_id: string | null;
  feedstock_name: string;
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
  zone_site_id: string | null;
  site_name: string;
  kilns: ProductionBatchKiln[];
}

export interface ProductionBatchSummary {
  id: string;
  batch_code: string;
  zone_id: string;
  zone_name: string;
  feedstock_id: string | null;
  feedstock_name: string;
  started_on: string;
  ended_on: string | null;
  dry_biochar_tonnes: number;
  operation_model: "hub" | "mobile" | "both" | null;
  days: number;
  place_count: number;
  kiln_count: number;
}

export interface ProductionBatchDetail extends ProductionBatchSummary {
  places: ProductionBatchPlace[];
  unassigned_kilns: Array<{ id: string; kontikki_code: string; kontikki_name: string }>;
  zone_sites: Array<{ id: string; site_name: string }>;
}

export function listProductionBatches(): Promise<QueryResult<ProductionBatchSummary[]>> {
  return backendQuery<ProductionBatchSummary[]>("/production-batches");
}

export function loadProductionBatch(id: string): Promise<QueryResult<ProductionBatchDetail>> {
  return backendQuery<ProductionBatchDetail>(`/production-batches/${id}`);
}

export function createProductionBatch(payload: {
  zone_id: string;
  feedstock_id: string;
  started_on: string;
}) {
  return backendFetch<ProductionBatchDetail>("/production-batches", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function setProductionBatchModel(id: string, operation_model: "hub" | "mobile" | "both") {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/model`, {
    method: "PATCH",
    body: JSON.stringify({ operation_model }),
  });
}

export function setProductionBatchPlaces(id: string, zone_site_ids: string[]) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/places`, {
    method: "PATCH",
    body: JSON.stringify({ zone_site_ids }),
  });
}

export function assignProductionBatchKiln(id: string, place_id: string, kontikki_id: string) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/kilns`, {
    method: "POST",
    body: JSON.stringify({ place_id, kontikki_id }),
  });
}

export function saveProductionBatchKilnDensity(
  id: string,
  kilnId: string,
  payload: {
    density_run_1_kg_m3: number;
    density_run_2_kg_m3: number;
    density_run_3_kg_m3: number;
    density_run_1_on: string;
    density_run_2_on: string;
    density_run_3_on: string;
    density_video_url: string;
  },
) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/kilns/${kilnId}/density`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}
