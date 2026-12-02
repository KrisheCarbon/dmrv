"use server";

import { backendFetch } from "@/lib/backendApi";
import type { KontikkiDetail } from "@/types";

export interface KontikkiSavePayload {
  kontikki_code: string;
  kontikki_name?: string | null;
  module_id?: string | null;
  zone_id: string;
  zone_site_id?: string | null;
  status: "active" | "inactive";
  use_model: "hub" | "mobile";
  top_diameter_cm: number;
  bottom_diameter_cm: number;
  depth_cm: number;
  capacity: number;
  operator_ids?: string[];
  plan_pdf_url?: string | null;
  top_photo_urls?: string[];
  bottom_photo_urls?: string[];
}

export type KontikkiUpdatePayload = Partial<KontikkiSavePayload>;

export async function listKontikkis(zoneId?: string) {
  const query = zoneId
    ? `?zone_id=${encodeURIComponent(zoneId)}`
    : "";
  return backendFetch<KontikkiDetail[]>(`/kontikkis${query}`);
}

export async function getKontikki(id: string) {
  return backendFetch<KontikkiDetail>(`/kontikkis/${id}`);
}

export async function createKontikki(payload: KontikkiSavePayload) {
  return backendFetch<KontikkiDetail>("/kontikkis", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateKontikki(id: string, payload: KontikkiUpdatePayload) {
  return backendFetch<KontikkiDetail>(`/kontikkis/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteKontikki(id: string) {
  await backendFetch<void>(`/kontikkis/${id}`, {
    method: "DELETE",
  });
}
