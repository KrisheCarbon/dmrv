import ExcelJS from "exceljs";
import {
  biomassTravelSummary,
  describeFarmPhotoDistance,
  type BiomassCollectionRecord,
  type BiomassCollectionSource,
  type FieldPhotoMetadata,
} from "@krishecarbon/shared";

const IST = "Asia/Kolkata";
const FONT = "Arial";
const HEADER_FILL = "FF1A3C2A";
const TOTAL_FILL = "FFFAF7F2";
const LINK_COLOR = "FF1A3C2A";

type ExcelCell = string | number | Date | { text: string; hyperlink: string } | { formula: string } | null;

const COLLECTION_HEADERS = [
  "Collection ID",
  "Status",
  "Entered by",
  "Entered by email",
  "Operator ID",
  "Entered at (IST)",
  "Received at (IST)",
  "Updated at (IST)",
  "Loaded at (IST)",
  "Unloaded at (IST)",
  "Transit",
  "Tractor number",
  "Cluster",
  "Cluster ID",
  "Production site",
  "Production site ID",
  "Farm count",
  "Farmers",
  "Plots",
  "Acres collected",
  "Biomass (tonnes)",
  "Distance from farm (m)",
  "From farm",
  "Travelled (m)",
  "Travelled",
  "Loaded address",
  "Loaded latitude",
  "Loaded longitude",
  "Loaded GPS accuracy (m)",
  "Loaded photo captured at (IST)",
  "Loaded device time (IST)",
  "Loaded time source",
  "Loaded clock skew",
  "Loaded device clock offset (ms)",
  "Loaded photo",
  "Loaded map",
  "Loaded photo SHA-256",
  "Unloaded address",
  "Unloaded latitude",
  "Unloaded longitude",
  "Unloaded GPS accuracy (m)",
  "Unloaded photo captured at (IST)",
  "Unloaded device time (IST)",
  "Unloaded time source",
  "Unloaded clock skew",
  "Unloaded device clock offset (ms)",
  "Unloaded photo",
  "Unloaded map",
  "Unloaded photo SHA-256",
] as const;

const FARM_HEADERS = [
  "Collection ID",
  "Entered by",
  "Entered by email",
  "Entered at (IST)",
  "Loaded at (IST)",
  "Unloaded at (IST)",
  "Tractor number",
  "Cluster",
  "Production site",
  "Farmer",
  "Farm ID",
  "Plot",
  "Field ID",
  "Acres collected",
  "Plot area (acres)",
  "Biomass (tonnes)",
  "Distance from farm (m)",
  "From farm",
  "Loaded address",
  "Loaded latitude",
  "Loaded longitude",
  "Loaded GPS accuracy (m)",
  "Loaded photo captured at (IST)",
  "Loaded device time (IST)",
  "Loaded time source",
  "Loaded clock skew",
  "Loaded device clock offset (ms)",
  "Loaded photo",
  "Loaded map",
  "Loaded photo SHA-256",
] as const;

const DATE_HEADERS = new Set([
  "Entered at (IST)",
  "Updated at (IST)",
  "Loaded at (IST)",
  "Unloaded at (IST)",
  "Loaded photo captured at (IST)",
  "Loaded device time (IST)",
  "Unloaded photo captured at (IST)",
  "Unloaded device time (IST)",
]);

const DECIMAL_HEADERS = new Set([
  "Acres collected",
  "Plot area (acres)",
  "Biomass (tonnes)",
]);

const METRE_HEADERS = new Set([
  "Distance from farm (m)",
  "Travelled (m)",
  "Loaded GPS accuracy (m)",
  "Unloaded GPS accuracy (m)",
]);

const COORD_HEADERS = new Set([
  "Loaded latitude",
  "Loaded longitude",
  "Unloaded latitude",
  "Unloaded longitude",
]);

const WIDE_HEADERS = new Set([
  "Loaded address",
  "Unloaded address",
  "Loaded photo SHA-256",
  "Unloaded photo SHA-256",
  "Farmers",
  "Travelled",
  "From farm",
]);

export function biomassCollectionExportFilename(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `biomass-collections-${get("year")}-${get("month")}-${get("day")}.xlsx`;
}

export async function buildBiomassCollectionWorkbook(
  records: BiomassCollectionRecord[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "KriSHE Carbon";
  workbook.created = new Date();

  const farmRows = records.flatMap((record) => farmRowsFor(record));
  writeTable(workbook, "Collections", COLLECTION_HEADERS, records.map(collectionRow));
  writeTable(workbook, "Farms", FARM_HEADERS, farmRows, {
    totalColumns: ["Acres collected", "Biomass (tonnes)"],
  });
  writeNotes(workbook);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function collectionRow(record: BiomassCollectionRecord, index: number): ExcelCell[] {
  const excelRow = index + 2;
  const sources = record.sources ?? [];
  const loaded = record.loaded_photo_metadata;
  const unloaded = record.unloaded_photo_metadata;
  const distance = tripDistance(record);
  const travel = biomassTravelSummary({ loaded, unloaded });
  const acresCol = columnLetter(FARM_HEADERS.indexOf("Acres collected"));
  const tonnesCol = columnLetter(FARM_HEADERS.indexOf("Biomass (tonnes)"));

  return [
    record.id,
    "Submitted",
    text(record.operator_name),
    text(record.operator_email),
    record.operator_id,
    istDate(record.loaded_at),
    istDate(record.uploaded_at ?? record.created_at),
    istDate(record.updated_at),
    istDate(record.loaded_at),
    istDate(record.unloaded_at),
    transit(record),
    text(record.tractor_number),
    text(record.cluster_name),
    text(record.cluster_id),
    text(record.site_name),
    text(record.cluster_site_id),
    sources.length > 0 ? sources.length : record.farm_id ? 1 : 0,
    farmersSummary(record),
    plotsSummary(record),
    sumIfPositive("A", acresCol, excelRow),
    sumIfPositive("A", tonnesCol, excelRow),
    finite(record.loaded_distance_from_farm_m),
    distanceText(distance),
    finite(travel.distanceM),
    travel.distanceM == null ? null : travel.detail.replace(/\.$/, ""),
    text(loaded?.address),
    finite(loaded?.latitude),
    finite(loaded?.longitude),
    finite(loaded?.accuracy_m),
    istDate(loaded?.captured_at),
    istDate(loaded?.device_time_iso),
    timeSourceLabel(loaded?.time_source),
    yesNo(loaded?.clock_skew_detected),
    finite(loaded?.device_clock_offset_ms),
    link(record.loaded_photo_url, "Open photo"),
    mapLink(loaded),
    text(loaded?.sha256),
    text(unloaded?.address),
    finite(unloaded?.latitude),
    finite(unloaded?.longitude),
    finite(unloaded?.accuracy_m),
    istDate(unloaded?.captured_at),
    istDate(unloaded?.device_time_iso),
    timeSourceLabel(unloaded?.time_source),
    yesNo(unloaded?.clock_skew_detected),
    finite(unloaded?.device_clock_offset_ms),
    link(record.unloaded_photo_url, "Open photo"),
    mapLink(unloaded),
    text(unloaded?.sha256),
  ];
}

function farmRowsFor(record: BiomassCollectionRecord): ExcelCell[][] {
  const sources = record.sources ?? [];
  if (sources.length === 0) {
    return [farmRow(record, null, 0)];
  }
  return sources.map((source, index) => farmRow(record, source, index));
}

function farmRow(
  record: BiomassCollectionRecord,
  source: BiomassCollectionSource | null,
  index: number,
): ExcelCell[] {
  const photo = sourcePhoto(record, source, index);
  const metadata = photo.metadata;
  const distance = source
    ? describeFarmPhotoDistance(source.loaded_distance_from_farm_m, {
        hasGps: hasGps(metadata),
        hasBoundary: source.loaded_distance_from_farm_m != null || hasGps(metadata),
      })
    : tripDistance(record);

  return [
    record.id,
    text(record.operator_name),
    text(record.operator_email),
    istDate(record.created_at),
    istDate(record.loaded_at),
    istDate(record.unloaded_at),
    text(record.tractor_number),
    text(record.cluster_name),
    text(record.site_name),
    text(source?.farm_name ?? record.farm_name),
    text(source?.farm_id ?? record.farm_id),
    text(source?.field_code ?? record.field_code),
    text(source?.farm_field_id ?? record.farm_field_id),
    finite(source?.acres),
    finite(source?.area_acres ?? (source ? null : record.farm_area_acres)),
    finite(source?.biomass_tonnes),
    finite(source ? source.loaded_distance_from_farm_m : record.loaded_distance_from_farm_m),
    distanceText(distance),
    text(metadata?.address),
    finite(metadata?.latitude),
    finite(metadata?.longitude),
    finite(metadata?.accuracy_m),
    istDate(metadata?.captured_at),
    istDate(metadata?.device_time_iso),
    timeSourceLabel(metadata?.time_source),
    yesNo(metadata?.clock_skew_detected),
    finite(metadata?.device_clock_offset_ms),
    link(photo.url, "Open photo"),
    mapLink(metadata),
    text(metadata?.sha256),
  ];
}

function sourcePhoto(
  record: BiomassCollectionRecord,
  source: BiomassCollectionSource | null,
  index: number,
): { url: string | null; metadata: FieldPhotoMetadata | null } {
  if (!source) {
    return {
      url: record.loaded_photo_url,
      metadata: record.loaded_photo_metadata ?? null,
    };
  }
  const url = source.loaded_photo_url?.trim() || null;
  if (url) {
    return {
      url,
      metadata:
        source.loaded_photo_metadata ??
        (url === record.loaded_photo_url ? record.loaded_photo_metadata ?? null : null),
    };
  }
  const anySourcePhoto = (record.sources ?? []).some((item) => item.loaded_photo_url?.trim());
  if (!anySourcePhoto && index === 0) {
    return {
      url: record.loaded_photo_url,
      metadata: record.loaded_photo_metadata ?? null,
    };
  }
  return { url: null, metadata: source.loaded_photo_metadata ?? null };
}

function writeTable(
  workbook: ExcelJS.Workbook,
  name: string,
  headers: readonly string[],
  rows: ExcelCell[][],
  options?: { totalColumns?: string[] },
) {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.addRow([...headers]);
  for (const row of rows) {
    if (row.length !== headers.length) {
      throw new Error(`${name} row has ${row.length} cells and ${headers.length} headers.`);
    }
    sheet.addRow(row);
  }
  headers.forEach((header, index) => {
    sheet.getColumn(index + 1).width = columnWidth(header);
  });

  const lastDataRow = Math.max(rows.length + 1, 1);
  styleHeader(sheet.getRow(1));
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: lastDataRow, column: headers.length },
  };

  for (let rowIndex = 2; rowIndex <= lastDataRow; rowIndex += 1) {
    const row = sheet.getRow(rowIndex);
    row.font = { name: FONT, size: 10 };
    row.alignment = { vertical: "middle" };
    headers.forEach((header, columnIndex) => {
      const cell = row.getCell(columnIndex + 1);
      applyCellFormat(cell, header);
    });
  }

  if (options?.totalColumns && rows.length > 0) {
    const totalRowIndex = lastDataRow + 1;
    const total = sheet.getRow(totalRowIndex);
    total.getCell(1).value = "Total";
    for (const header of options.totalColumns) {
      const columnIndex = headers.indexOf(header);
      if (columnIndex < 0) continue;
      const letter = columnLetter(columnIndex);
      total.getCell(columnIndex + 1).value = {
        formula: `SUM(${letter}2:${letter}${lastDataRow})`,
      };
    }
    for (let columnNumber = 1; columnNumber <= headers.length; columnNumber += 1) {
      const cell = total.getCell(columnNumber);
      cell.font = { name: FONT, size: 10, bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TOTAL_FILL } };
      applyCellFormat(cell, headers[columnNumber - 1] ?? "");
    }
  }

  sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
}

function writeNotes(workbook: ExcelJS.Workbook) {
  const sheet = workbook.addWorksheet("Notes");
  sheet.addRow(["Topic", "What it means"]);
  const notes: [string, string][] = [
    ["Times", "Every date and time is India Standard Time (Asia/Kolkata), stored as a clock time. Excel does not shift these into another timezone."],
    ["Entered by", "First and last name of the field operator who saved the collection. The email is the login on their account."],
    ["Entered at", "When loading started on the phone."],
    ["Received at", "When the server received the collection. Older rows that have no separate receive time show the time the server saved them."],
    ["Updated at", "When the collection was last changed."],
    ["Loaded at and Unloaded at", "The loaded and unloaded times on the collection."],
    ["Photo captured at", "The time written onto the photo."],
    ["Device time", "The phone clock at the moment of capture."],
    ["Time source", "Device clock, Server, or Kiln GPS. Server means the time was anchored after login. Kiln GPS means the kiln clock."],
    ["Clock skew", "Yes when the phone clock disagreed with the trusted clock by more than 3 minutes."],
    ["Device clock offset (ms)", "Phone clock minus the trusted clock, in milliseconds, at capture."],
    ["Distance from farm (m)", "Metres from the loaded-photo GPS to the nearest edge of the farm polygon. 0 means the photo was inside the polygon. More than 1000 m is outside the 1 km check."],
    ["Travelled", "Straight-line metres between the loaded-photo GPS and the unloaded-photo GPS. It is not the road distance."],
    ["Acres collected", "Acres taken from that farm on this trip. The Collections sheet sums the matching rows on Farms. Blank when acres were not stored."],
    ["Biomass (tonnes)", "Estimated biomass from those acres. Blank when it was not entered."],
    ["Plot area (acres)", "Mapped area of the plot. This is the plot size, not the acres collected."],
    ["Farms sheet", "One row per farm in the load. A trip that stopped at several farms has several rows with the same collection id."],
    ["Photos", "Open photo opens the stored image. Open map opens that GPS point in Google Maps."],
    ["SHA-256", "Hash of the stored photo after GPS and time were written into the file."],
  ];
  for (const note of notes) sheet.addRow(note);
  styleHeader(sheet.getRow(1));
  sheet.getColumn(1).width = 32;
  sheet.getColumn(2).width = 110;
  for (let rowIndex = 2; rowIndex <= notes.length + 1; rowIndex += 1) {
    const row = sheet.getRow(rowIndex);
    row.font = { name: FONT, size: 10 };
    row.alignment = { vertical: "top", wrapText: true };
    row.height = 32;
  }
}

function styleHeader(row: ExcelJS.Row) {
  row.font = { name: FONT, size: 11, bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
  row.alignment = { vertical: "middle", wrapText: true };
  row.height = 32;
}

function applyCellFormat(cell: ExcelJS.Cell, header: string) {
  if (DATE_HEADERS.has(header) && (cell.value instanceof Date || cell.value == null)) {
    cell.numFmt = "yyyy-mm-dd hh:mm";
  } else if (DECIMAL_HEADERS.has(header)) {
    cell.numFmt = "0.00";
  } else if (METRE_HEADERS.has(header)) {
    cell.numFmt = "0.0";
  } else if (COORD_HEADERS.has(header)) {
    cell.numFmt = "0.000000";
  } else if (header.endsWith("(ms)") || header === "Farm count") {
    cell.numFmt = "#,##0";
  }

  if (cell.value && typeof cell.value === "object" && "hyperlink" in cell.value) {
    cell.font = { name: FONT, size: 10, color: { argb: LINK_COLOR }, underline: true };
  }
  if (WIDE_HEADERS.has(header)) {
    cell.alignment = { vertical: "middle", wrapText: true };
  }
}

function columnWidth(header: string): number {
  if (header.includes("SHA-256")) return 68;
  if (header.endsWith("photo") || header.endsWith("map")) return 16;
  if (WIDE_HEADERS.has(header)) return 42;
  if (header.includes("ID")) return 38;
  return Math.min(28, Math.max(16, header.length + 2));
}

function columnLetter(index: number): string {
  let n = index + 1;
  let letter = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

function sumIfPositive(idColumn: string, valueColumn: string, excelRow: number): { formula: string } {
  const id = `Farms!${idColumn}:${idColumn}`;
  const value = `Farms!${valueColumn}:${valueColumn}`;
  const key = `A${excelRow}`;
  return {
    formula: `IF(COUNTIFS(${id},${key},${value},">0")=0,"",SUMIF(${id},${key},${value}))`,
  };
}

function tripDistance(record: BiomassCollectionRecord) {
  return describeFarmPhotoDistance(record.loaded_distance_from_farm_m, {
    hasGps: hasGps(record.loaded_photo_metadata),
    hasBoundary: record.farm_has_mapped_boundary === true,
  });
}

function distanceText(summary: { short: string; detail: string; outsideLimit: boolean; distanceM: number | null }): string | null {
  if (summary.distanceM == null) return summary.short === "—" ? null : summary.short;
  const sentence = summary.detail.replace(/\.$/, "");
  return summary.outsideLimit ? `Outside 1 km. ${sentence}` : sentence;
}

function farmersSummary(record: BiomassCollectionRecord): string | null {
  const sources = record.sources ?? [];
  if (sources.length === 0) return text(record.farm_name);
  return sources
    .map((source) => {
      const name = source.farm_name?.trim() || "Farmer";
      return source.field_code?.trim() ? `${name} (${source.field_code.trim()})` : name;
    })
    .join(", ");
}

function plotsSummary(record: BiomassCollectionRecord): string | null {
  const sources = record.sources ?? [];
  if (sources.length === 0) return text(record.field_code);
  const plots = sources.map((source) => source.field_code?.trim()).filter((plot): plot is string => Boolean(plot));
  return plots.length > 0 ? plots.join(", ") : null;
}

function transit(record: BiomassCollectionRecord): string | null {
  const start = Date.parse(record.loaded_photo_metadata?.captured_at ?? record.loaded_at);
  const end = Date.parse(record.unloaded_photo_metadata?.captured_at ?? record.unloaded_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const minutes = Math.round((end - start) / 60000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/** Excel serials written by ExcelJS follow UTC. Build the instant whose UTC clock is the IST wall time. */
function istDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")));
}

function timeSourceLabel(source?: FieldPhotoMetadata["time_source"]): string | null {
  if (source === "device") return "Device clock";
  if (source === "server") return "Server";
  if (source === "gnss") return "Kiln GPS";
  return null;
}

function yesNo(value?: boolean | null): string | null {
  if (value == null) return null;
  return value ? "Yes" : "No";
}

function text(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function finite(value?: number | null): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

function hasGps(metadata?: FieldPhotoMetadata | null): boolean {
  return Number.isFinite(metadata?.latitude) && Number.isFinite(metadata?.longitude);
}

function httpUrl(value?: string | null): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function link(value: string | null | undefined, label: string): ExcelCell {
  const url = httpUrl(value);
  return url ? { text: label, hyperlink: url } : null;
}

function mapLink(metadata?: FieldPhotoMetadata | null): ExcelCell {
  if (!hasGps(metadata) || metadata == null) return null;
  return {
    text: "Open map",
    hyperlink: `https://www.google.com/maps?q=${metadata.latitude},${metadata.longitude}`,
  };
}
