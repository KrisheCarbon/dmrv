"use server";

import { backendFetch, backendQuery } from "@/lib/backendApi";
import { fetchPortalProfile } from "@/lib/portalRole";
import { canReviewPyrolysisBatches } from "@krishecarbon/shared";
import type { SubmitPyrolysisBatchStatusPayload } from "@krishecarbon/shared";
import type { PyrolysisBatchDetail, PyrolysisBatchListItem } from "./productionLib";

export async function canCurrentUserReviewPyrolysisBatches() {
  const profile = await fetchPortalProfile();
  return profile ? canReviewPyrolysisBatches(profile.role) : false;
}

export async function listPyrolysisBatches() {
  return backendFetch<PyrolysisBatchListItem[]>("/pyrolysis-batches");
}

export async function getPyrolysisBatch(id: string) {
  return backendFetch<PyrolysisBatchDetail>(`/pyrolysis-batches/${id}`);
}

/** Returns the error as data so production builds still show why a delete failed. */
export async function deletePyrolysisBatch(id: string): Promise<{ error: string | null }> {
  const result = await backendQuery<void>(`/pyrolysis-batches/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  return { error: result.error };
}

export async function submitPyrolysisBatchStatus(
  id: string,
  payload: SubmitPyrolysisBatchStatusPayload,
) {
  return backendFetch<PyrolysisBatchDetail>(`/pyrolysis-batches/${id}/batch-status`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function updatePyrolysisBatchVolumePercent(
  id: string,
  volumePercent: number | null,
) {
  return backendFetch<PyrolysisBatchDetail>(`/pyrolysis-batches/${id}/volume-percent`, {
    method: "PATCH",
    body: JSON.stringify({ volume_percent: volumePercent }),
  });
}
