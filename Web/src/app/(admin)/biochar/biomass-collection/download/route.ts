import { listBiomassCollections } from "../actions";
import {
  biomassCollectionExportFilename,
  buildBiomassCollectionWorkbook,
} from "../biomassCollectionWorkbook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const records = await listBiomassCollections();
    const body = await buildBiomassCollectionWorkbook(records);
    const filename = biomassCollectionExportFilename();
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Download failed.";
    const status = message === "You must be signed in." ? 401 : 500;
    return new Response(message, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
