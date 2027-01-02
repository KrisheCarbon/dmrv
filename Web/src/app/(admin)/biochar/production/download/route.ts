import { fetchPortalProfile } from "@/lib/portalRole";
import { getPyrolysisBatch, listPyrolysisBatches } from "../actions";
import { loadKilnRunTemperatures } from "../kilnRunTemperature";
import { buildKilnRunWorkbook } from "../kilnRunWorkbook";
import {
  formatBatchLabel,
  type PyrolysisBatchDetail,
  type PyrolysisBatchListItem,
} from "../productionLib";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function numeric(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function listItemFromDetail(batch: PyrolysisBatchDetail): PyrolysisBatchListItem {
  const rainbow = batch.protocol === "rainbow";
  return {
    id: batch.id,
    batch_number: batch.batch_number ?? null,
    generated_batch_code: batch.generated_batch_code ?? null,
    kiln_run_code: batch.kiln_run_code ?? null,
    kontikki_id: batch.kontikki_id,
    kontikki_code: batch.kontikki_code,
    kiln_use: batch.kiln_use ?? null,
    session_id: batch.session_id,
    session_status: batch.session_status,
    operator_id: batch.operator_id,
    operator_name: batch.operator_name,
    cluster_id: batch.cluster_id ?? null,
    cluster_name: batch.cluster_name,
    site_name: batch.site_name ?? null,
    yield_percent: numeric(batch.yield_percent),
    volume_percent: numeric(batch.volume_percent),
    pyrolysis_completed: Boolean(batch.pyrolysis_completed),
    review_status: batch.batch_status?.status ?? "pending",
    reviewed_at: batch.batch_status?.reviewed_at ?? null,
    feedstock_name: batch.feedstock_name ?? null,
    feedstock_id: batch.feedstock_id ?? null,
    feedstock_quantity: numeric(batch.feedstock_quantity),
    avg_feedstock_size_cm: numeric(batch.avg_feedstock_size_cm),
    sample_id: batch.sample_id ?? null,
    location_lat: numeric(batch.location_lat),
    location_lng: numeric(batch.location_lng),
    location_address: batch.location_address ?? null,
    comment: batch.comment ?? null,
    reviewer_notes: batch.batch_status?.reviewer_notes ?? null,
    moisture_readings: rainbow
      ? []
      : [
          batch.moisture_reading_1,
          batch.moisture_reading_2,
          batch.moisture_reading_3,
          batch.moisture_reading_4,
          batch.moisture_reading_5,
        ].map(numeric),
    created_at: batch.created_at,
    updated_at: batch.updated_at,
    entered_at: batch.info_saved_at ?? batch.created_at ?? null,
    uploaded_at: batch.uploaded_at ?? batch.created_at ?? null,
    entered_by_name: batch.operator_name,
    temperature_flagged: batch.temperature_flagged,
    temperature_lowest_c: batch.temperature_lowest_c,
    temperature_block_message: batch.temperature_block_message,
  };
}

function filenameFor(batch: PyrolysisBatchListItem): string {
  const label = (batch.kiln_run_code?.trim() || formatBatchLabel(batch) || batch.id)
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `kiln-run-${label || batch.id}.xlsx`;
}

function fail(message: string, status: number) {
  return new Response(message, { status, headers: { "Cache-Control": "no-store" } });
}

/** Body is `{ ids: string[] }` for the listed runs, or `{ id: string }` for one run. */
export async function POST(request: Request) {
  const profile = await fetchPortalProfile();
  if (!profile) return fail("You must be signed in.", 401);

  let body: { ids?: unknown; id?: unknown };
  try {
    body = (await request.json()) as { ids?: unknown; id?: unknown };
  } catch {
    return fail("Choose the kiln runs to download.", 400);
  }

  try {
    let batches: PyrolysisBatchListItem[];
    let filename = "production.xlsx";
    let preloaded: Map<string, PyrolysisBatchDetail> | undefined;

    if (typeof body.id === "string") {
      if (!BATCH_ID.test(body.id)) return fail("This kiln run has no id.", 400);
      const detail = await getPyrolysisBatch(body.id);
      const item = listItemFromDetail(detail);
      batches = [item];
      filename = filenameFor(item);
      preloaded = new Map([[item.id, detail]]);
    } else if (Array.isArray(body.ids)) {
      const wanted = new Set(body.ids.filter((id): id is string => typeof id === "string"));
      const listed = wanted.size > 0 ? await listPyrolysisBatches() : [];
      batches = listed.filter((batch) => wanted.has(batch.id));
    } else {
      return fail("Choose the kiln runs to download.", 400);
    }

    const temperatures = await loadKilnRunTemperatures(batches, preloaded);
    const workbook = await buildKilnRunWorkbook(batches, temperatures);
    // A streamed body is not held to the buffered response size limit.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const size = 256 * 1024;
        for (let offset = 0; offset < workbook.length; offset += size) {
          controller.enqueue(new Uint8Array(workbook.subarray(offset, offset + size)));
        }
        controller.close();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Download failed.";
    return fail(message, message === "You must be signed in." ? 401 : 500);
  }
}
