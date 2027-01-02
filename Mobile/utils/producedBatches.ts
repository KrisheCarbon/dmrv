import { sampleQrCodesMatch } from "@krishecarbon/shared";

export type ScannableProducedBatch = {
  id: string;
  batch_number?: string | null;
  sample_qr_code?: string | null;
  generated_batch_code?: string | null;
  production_batch_code?: string | null;
};

/** The sticker value operators see after a scan. */
export function producedBatchStoredId(batch: ScannableProducedBatch): string {
  return (
    batch.sample_qr_code?.trim() ||
    batch.generated_batch_code?.trim() ||
    batch.production_batch_code?.trim() ||
    batch.batch_number?.trim() ||
    batch.id
  );
}

/** Match a scanned sticker to a completed kiln run. */
export function matchProducedBatch<T extends ScannableProducedBatch>(
  batches: T[],
  raw: string,
): T | null {
  const code = raw.trim();
  if (!code) return null;
  return (
    batches.find((batch) =>
      [
        batch.sample_qr_code,
        batch.generated_batch_code,
        batch.production_batch_code,
        batch.batch_number,
        batch.id,
      ].some((value) => sampleQrCodesMatch(value, code)),
    ) ?? null
  );
}
