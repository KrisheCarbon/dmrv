"use server";

import type { FarmUpsertPayload, PagedResult } from "@krishecarbon/shared";
import { backendFetch, backendQuery } from "@/lib/backendApi";
import type { FarmDetail } from "@/types";

export async function listFarms() {
  return backendQuery<FarmDetail[]>("/farms");
}

export async function listFarmsPage(params: {
  page: number;
  pageSize: number;
  sort?: string | null;
  dir?: "asc" | "desc";
  filters?: Record<string, string>;
  selected?: Record<string, string[] | null>;
  /** farmer, farms, samples, reports. Several of the last three mean all of them. */
  record?: string;
}): Promise<{ data: PagedResult<FarmDetail> | null; error: string | null }> {
  const selected = Object.fromEntries(
    Object.entries(params.selected ?? {}).filter(([, values]) => Array.isArray(values)),
  );
  const filters: Record<string, string> = {};
  for (const [key, value] of Object.entries(params.filters ?? {})) {
    const trimmed = value?.trim();
    if (trimmed) filters[key] = trimmed;
  }
  return backendQuery<PagedResult<FarmDetail>>("/farms/page", {
    method: "POST",
    body: JSON.stringify({
      page: params.page,
      pageSize: params.pageSize,
      sort: params.sort ?? undefined,
      dir: params.dir,
      record: params.record,
      ...filters,
      selected: Object.keys(selected).length > 0 ? selected : undefined,
    }),
  });
}

export async function listFarmFilterValues(record?: string) {
  const search = record ? `?record=${encodeURIComponent(record)}` : "";
  return backendQuery<{
    name: string[];
    mobile: string[];
    location: string[];
    state: string[];
  }>(`/farms/filter-values${search}`);
}

export async function getFarm(id: string) {
  return backendQuery<FarmDetail>(`/farms/${id}`);
}

export async function createFarm(
  payload: FarmUpsertPayload,
): Promise<FarmDetail> {
  return backendFetch<FarmDetail>("/farms", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateFarm(
  id: string,
  payload: FarmUpsertPayload,
): Promise<FarmDetail> {
  return backendFetch<FarmDetail>(`/farms/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function deleteFarm(id: string): Promise<void> {
  await backendFetch<void>(`/farms/${id}`, {
    method: "DELETE",
  });
}
