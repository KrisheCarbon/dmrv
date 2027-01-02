"use server";

import { backendFetch, backendQuery } from "@/lib/backendApi";
import type { KontikkiDetail } from "@/types";

export interface KontikkiSavePayload {
  kontikki_code: string;
  kontikki_name?: string | null;
  module_id?: string | null;
  port_id?: string | null;
  cluster_id: string;
  cluster_site_id?: string | null;
  status: "active" | "inactive";
  use_model: "hub" | "mobile";
  top_diameter_cm: number;
  bottom_diameter_cm: number;
  depth_cm: number;
  capacity: number;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_run_1_on?: string | null;
  density_run_2_on?: string | null;
  density_run_3_on?: string | null;
  density_video_url?: string | null;
  operator_ids?: string[];
  plan_pdf_url?: string | null;
  top_photo_urls?: string[];
  bottom_photo_urls?: string[];
}

export type KontikkiUpdatePayload = Partial<KontikkiSavePayload>;

export async function listKontikkis(clusterId?: string) {
  const query = clusterId
    ? `?cluster_id=${encodeURIComponent(clusterId)}`
    : "";
  return backendFetch<KontikkiDetail[]>(`/kontikkis${query}`);
}

export async function getKontikki(id: string) {
  return backendFetch<KontikkiDetail>(`/kontikkis/${id}`);
}

export async function createKontikki(payload: KontikkiSavePayload) {
  return backendQuery<KontikkiDetail>("/kontikkis", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateKontikki(id: string, payload: KontikkiUpdatePayload) {
  return backendQuery<KontikkiDetail>(`/kontikkis/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteKontikki(id: string) {
  await backendFetch<void>(`/kontikkis/${id}`, {
    method: "DELETE",
  });
}
