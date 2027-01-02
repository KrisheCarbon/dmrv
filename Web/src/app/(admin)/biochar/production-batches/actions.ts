"use server";

import { backendFetch, backendQuery } from "@/lib/backendApi";
import type { QueryResult } from "@/lib/queryResult";
import type { ProductionBatchDetail, ProductionBatchSummary } from "./types";

export async function listProductionBatches(): Promise<QueryResult<ProductionBatchSummary[]>> {
  return backendQuery<ProductionBatchSummary[]>("/production-batches");
}

export async function loadProductionBatch(id: string): Promise<QueryResult<ProductionBatchDetail>> {
  return backendQuery<ProductionBatchDetail>(`/production-batches/${id}`);
}

export async function createProductionBatch(payload: {
  cluster_id: string;
  feedstock_id: string;
  feedstock_class?: "woody" | "other";
  started_on: string;
  operation_model: "hub" | "mobile" | "both";
}) {
  return backendFetch<ProductionBatchDetail>("/production-batches", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function setProductionBatchFeedstock(id: string, feedstock_id: string) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/feedstock`, {
    method: "PATCH",
    body: JSON.stringify({ feedstock_id }),
  });
}

export async function setProductionBatchFeedstockClass(
  id: string,
  feedstock_class: "woody" | "other",
) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/feedstock-class`, {
    method: "PATCH",
    body: JSON.stringify({ feedstock_class }),
  });
}

export async function setProductionBatchModel(id: string, operation_model: "hub" | "mobile" | "both") {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/model`, {
    method: "PATCH",
    body: JSON.stringify({ operation_model }),
  });
}

export async function addProductionBatchSite(
  id: string,
  payload: {
    site_name: string;
    site_location: { lat: number; lng: number; place_name?: string | null; address?: string | null };
    boundary_geojson: unknown;
    site_manager_name: string;
    site_manager_email: string;
    site_manager_mobile: string;
    partner_organization_id?: string | null;
    is_individual_contributor?: boolean;
    is_from_krishe?: boolean;
  },
) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/sites`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateProductionBatchSite(
  id: string,
  siteId: string,
  payload: {
    site_name: string;
    site_location: { lat: number; lng: number; place_name?: string | null; address?: string | null };
    boundary_geojson: unknown;
    site_manager_name: string;
    site_manager_email: string;
    site_manager_mobile: string;
    partner_organization_id?: string | null;
    is_individual_contributor?: boolean;
    is_from_krishe?: boolean;
  },
) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/sites/${siteId}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function setProductionBatchPlaces(id: string, cluster_site_ids: string[]) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/places`, {
    method: "PATCH",
    body: JSON.stringify({ cluster_site_ids }),
  });
}

export async function assignProductionBatchKiln(id: string, place_id: string, kontikki_id: string) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/kilns`, {
    method: "POST",
    body: JSON.stringify({ place_id, kontikki_id }),
  });
}

export async function removeProductionBatchKiln(id: string, kilnId: string) {
  return backendFetch<ProductionBatchDetail>(`/production-batches/${id}/kilns/${kilnId}`, {
    method: "DELETE",
  });
}

export async function saveProductionBatchKilnDensity(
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
