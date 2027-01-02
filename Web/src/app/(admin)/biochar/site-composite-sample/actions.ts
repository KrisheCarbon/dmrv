"use server";

import { backendQuery } from "@/lib/backendApi";
import type { SiteCompositeBatchCard, SiteCompositeSamplePhotoInput } from "@krishecarbon/shared";

export async function listSiteCompositeSamples() {
  return backendQuery<SiteCompositeBatchCard[]>("/site-composite-samples");
}

export async function createSiteCompositeSample(payload: {
  production_batch_id: string;
  cluster_site_id: string | null;
  collected_at: string;
  latitude: number;
  longitude: number;
  sample_qr_code: string;
  photos: SiteCompositeSamplePhotoInput[];
}) {
  return backendQuery<SiteCompositeBatchCard>("/site-composite-samples", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
