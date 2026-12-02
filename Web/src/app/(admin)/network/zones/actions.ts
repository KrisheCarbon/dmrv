"use server";

import { backendFetch, backendQuery } from "@/lib/backendApi";
import type { ZoneDetail } from "@/types";
import type { ZoneSavePayload } from "./zoneLib";

export type { ZoneSavePayload, ZoneSitePayload } from "./zoneLib";

export interface ZoneClusterClaim {
  cluster_id: string;
  zone_id: string;
  zone_name: string;
  model: "hub" | "mobile";
}

export async function listZones() {
  return backendQuery<ZoneDetail[]>("/zones");
}

export async function listZoneClusterClaims() {
  return backendQuery<ZoneClusterClaim[]>("/zones/cluster-claims");
}

export async function getZone(id: string) {
  return backendQuery<ZoneDetail>(`/zones/${id}`);
}

export async function createZone(payload: ZoneSavePayload) {
  return backendFetch<ZoneDetail>("/zones", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateZone(
  id: string,
  payload: Partial<ZoneSavePayload>,
) {
  return backendQuery<ZoneDetail>(`/zones/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteZone(id: string) {
  await backendFetch<void>(`/zones/${id}`, {
    method: "DELETE",
  });
}
