"use server";

import { backendFetch } from "@/lib/backendApi";
import type { BiomassCollectionRecord } from "@krishecarbon/shared";

export type BiomassDropSiteOption = {
  id: string;
  site_name: string;
  producer_name: string | null;
};

export async function listBiomassCollections() {
  return backendFetch<BiomassCollectionRecord[]>("/biomass-collections");
}

/** Every production site this person is allowed to use, including sites with no trips yet. */
export async function listBiomassDropSites() {
  return backendFetch<BiomassDropSiteOption[]>("/biomass-collections/drop-sites");
}

export async function getBiomassCollection(id: string) {
  return backendFetch<BiomassCollectionRecord>(`/biomass-collections/${id}`);
}
