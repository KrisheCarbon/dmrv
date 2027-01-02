import { backendFetch } from "./backendApi";

export interface KilnFeedstock {
  production_batch_id: string;
  batch_code: string;
  feedstock_id: string;
  feedstock_name: string;
  feedstock_class?: "woody" | "other" | null;
}

/** The feedstock of the open production batch this kiln is assigned to. */
export function fetchKilnFeedstock(kontikkiId: string): Promise<KilnFeedstock | null> {
  return backendFetch<KilnFeedstock | null>(
    `/production-batches/kiln-feedstock?kontikki_id=${encodeURIComponent(kontikkiId)}`,
  );
}
