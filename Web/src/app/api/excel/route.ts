import ExcelJS from "exceljs";
import { fetchPortalProfile } from "@/lib/portalRole";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SHEETS = 6;
const MAX_ROWS = 20000;
const MAX_COLUMNS = 40;

type SheetBody = {
  name?: unknown;
  headers?: unknown;
  rows?: unknown;
};

function sheetName(value: unknown, index: number): string {
  const raw = typeof value === "string" ? value.trim() : "";
  const cleaned = (raw || `Sheet ${index + 1}`).replace(/[:\\/?*[\]]/g, " ").slice(0, 31);
  return cleaned.trim() || `Sheet ${index + 1}`;
}

function cell(value: unknown): string | number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value;
  return null;
}

function filenameOf(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  const cleaned = raw.replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-");
  const base = cleaned.replace(/\.xlsx$/i, "") || "export";
  return `${base}.xlsx`;
}

export async function POST(request: Request) {
  const profile = await fetchPortalProfile();
  if (!profile) {
    return new Response("You must be signed in.", { status: 401 });
  }

  let body: { filename?: unknown; sheets?: unknown };
  try {
    body = (await request.json()) as { filename?: unknown; sheets?: unknown };
  } catch {
    return new Response("The spreadsheet could not be read.", { status: 400 });
  }

  const sheets = Array.isArray(body.sheets) ? (body.sheets as SheetBody[]) : [];
  if (sheets.length === 0 || sheets.length > MAX_SHEETS) {
    return new Response("Choose a module to download.", { status: 400 });
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "KriSHE Carbon";

  for (const [index, sheetBody] of sheets.entries()) {
    const headers = Array.isArray(sheetBody.headers)
      ? sheetBody.headers.filter((item): item is string => typeof item === "string").slice(0, MAX_COLUMNS)
      : [];
    const source = Array.isArray(sheetBody.rows) ? sheetBody.rows.slice(0, MAX_ROWS) : [];
    if (headers.length === 0) {
      return new Response("The spreadsheet needs column headings.", { status: 400 });
    }

    const sheet = workbook.addWorksheet(sheetName(sheetBody.name, index));
    sheet.addRow(headers);
    for (const row of source) {
      const values = Array.isArray(row) ? row : [];
      sheet.addRow(headers.map((_, column) => cell(values[column])));
    }

    const header = sheet.getRow(1);
    header.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    header.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1A3C2A" },
    };
    header.alignment = { vertical: "middle" };
    header.height = 22;
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: headers.length },
    };
    headers.forEach((label, columnIndex) => {
      const column = sheet.getColumn(columnIndex + 1);
      column.width = Math.min(42, Math.max(14, label.length + 4));
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const filename = filenameOf(body.filename);
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
