export type SampleRemainderSource = "site_pile" | "retention";

export interface SampleRemainderApplicationRecord {
  id: string;
  weight_kg: number;
  farmer_name: string;
  farm_id: string;
  applied_on: string;
  notes: string | null;
  signed_url: string | null;
}

/** Biochar set aside for sampling. It is not a packed bag and it is not a mixing entry. */
export interface SampleRemainderStock {
  source: SampleRemainderSource;
  stock_id: string;
  production_batch_id: string;
  batch_code: string;
  cluster_name: string;
  site_name: string | null;
  weighed_kg: number | null;
  applied_kg: number;
  remaining_kg: number | null;
  eligible: boolean;
  blocked_reason: string | null;
  applications: SampleRemainderApplicationRecord[];
}

export type ReadResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function readRemainderKilograms(value: unknown): ReadResult<number> {
  const number = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
  if (!Number.isFinite(number) || number <= 0 || number > 100000) {
    return { ok: false, error: "Enter the weight in kilograms." };
  }
  return { ok: true, value: Math.round(number * 1000) / 1000 };
}

/**
 * Site-pile leftovers can be applied once the lab report is on the batch.
 * The retention pile also waits until two years after the sample was taken.
 */
export function remainderBlockReason(input: {
  source: SampleRemainderSource;
  reportUploaded: boolean;
  retentionUntil: string | null;
  today: string;
  weighedKg: number | null;
  appliedKg: number;
}): string | null {
  if (!input.reportUploaded) {
    return "Upload the lab report for this batch before this biochar is applied.";
  }
  if (
    input.source === "retention" &&
    input.retentionUntil &&
    input.today < input.retentionUntil
  ) {
    return `This is the retention sample. Keep it in storage until ${input.retentionUntil}.`;
  }
  if (input.weighedKg == null) {
    return "Weigh what is left before it is applied.";
  }
  const remaining = input.weighedKg - input.appliedKg;
  if (remaining <= 0) {
    return "This pile has already been applied.";
  }
  return null;
}

export function remainderRemainingKg(weighedKg: number | null, appliedKg: number): number | null {
  if (weighedKg == null) return null;
  return Math.max(0, Math.round((weighedKg - appliedKg) * 1000) / 1000);
}
