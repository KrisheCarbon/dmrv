"use server";

import { backendFetch } from "@/lib/backendApi";
import type { SiteCompositeBatchCard, SiteCompositeSamplePhotoInput } from "@krishecarbon/shared";

export async function listSiteCompositeSamples() {
  return backendFetch<SiteCompositeBatchCard[]>("/site-composite-samples");
}

export async function createSiteCompositeSample(payload: {
  production_batch_id: string;
  collected_at: string;
  latitude: number;
  longitude: number;
  photos: SiteCompositeSamplePhotoInput[];
}) {
  return backendFetch<SiteCompositeBatchCard>("/site-composite-samples", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
