"use server";

import { backendFetch, backendQuery } from "@/lib/backendApi";
import type { BiomassCollectionRecord } from "@krishecarbon/shared";

export type BiomassDropSiteOption = {
  id: string;
  site_name: string;
  cluster_name: string | null;
};

export async function listBiomassCollections() {
  return backendQuery<BiomassCollectionRecord[]>("/biomass-collections");
}

/** Every production site this person is allowed to use, including sites with no trips yet. */
export async function listBiomassDropSites() {
  return backendFetch<BiomassDropSiteOption[]>("/biomass-collections/drop-sites");
}

export async function getBiomassCollection(id: string) {
  return backendQuery<BiomassCollectionRecord>(`/biomass-collections/${id}`);
}
