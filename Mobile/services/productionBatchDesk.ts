import AsyncStorage from "@react-native-async-storage/async-storage";
import { backendFetch } from "./backendApi";

export interface KilnFeedstock {
  production_batch_id: string;
  batch_code: string;
  feedstock_id: string;
  feedstock_name: string;
  feedstock_class?: "woody" | "other" | null;
}

const CACHE_PREFIX = "kiln-feedstock:";

function cacheKey(kontikkiId: string): string {
  return `${CACHE_PREFIX}${kontikkiId}`;
}

async function readCachedKilnFeedstock(kontikkiId: string): Promise<KilnFeedstock | null> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(kontikkiId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as KilnFeedstock;
    if (!parsed?.feedstock_id && !parsed?.feedstock_name) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeCachedKilnFeedstock(
  kontikkiId: string,
  assigned: KilnFeedstock | null,
): Promise<void> {
  try {
    if (!assigned) {
      await AsyncStorage.removeItem(cacheKey(kontikkiId));
      return;
    }
    await AsyncStorage.setItem(cacheKey(kontikkiId), JSON.stringify(assigned));
  } catch {
    // Cache is only for the next offline open.
  }
}

/** The feedstock of the open production batch this kiln is assigned to. */
export async function fetchKilnFeedstock(kontikkiId: string): Promise<KilnFeedstock | null> {
  try {
    const assigned = await backendFetch<KilnFeedstock | null>(
      `/production-batches/kiln-feedstock?kontikki_id=${encodeURIComponent(kontikkiId)}`,
    );
    await writeCachedKilnFeedstock(kontikkiId, assigned);
    return assigned;
  } catch (error) {
    const cached = await readCachedKilnFeedstock(kontikkiId);
    if (cached) return cached;
    throw error;
  }
}
