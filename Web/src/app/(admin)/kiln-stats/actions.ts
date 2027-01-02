"use server";

import { backendQuery } from "@/lib/backendApi";
import type { KilnRunStats } from "./stats-types";

export async function getKilnRunStats() {
  return backendQuery<KilnRunStats>("/map-stats/kiln-runs");
}
