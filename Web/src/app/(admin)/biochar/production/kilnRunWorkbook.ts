import { PassThrough } from "node:stream";
import ExcelJS from "exceljs";
import { excelWhen } from "@/lib/excelEntry";
import type { KilnRunTemperature } from "./kilnRunTemperature";
import {
  formatBatchLabel,
  formatKilnRunDate,
  formatReviewStatus,
  type PyrolysisBatchListItem,
} from "./productionLib";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
/** Excel holds 1,048,576 rows; leave room for the header. */
const ROWS_PER_SHEET = 1_000_000;

type Cell = string | number | Date | null | undefined;
type Column<T> = { label: string; value: (row: T) => Cell; format?: string; width?: number };

function clean(value: Cell): string | number | Date | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return value;
}

/** ExcelJS writes dates as UTC, so shift by the India offset to show the IST clock. */
function istDate(ms: number): Date {
  return new Date(ms + IST_OFFSET_MS);
}

function openSheet<T>(
  workbook: ExcelJS.stream.xlsx.WorkbookWriter,
  name: string,
  columns: Column<T>[],
) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map((column) => ({
    width: column.width ?? Math.min(42, Math.max(14, column.label.length + 4)),
    style: column.format ? { numFmt: column.format } : {},
  }));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  const header = sheet.addRow(columns.map((column) => column.label));
  header.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1A3C2A" } };
  header.alignment = { vertical: "middle" };
  header.height = 22;
  header.commit();
  return {
    add(row: T) {
      sheet.addRow(columns.map((column) => clean(column.value(row)))).commit();
    },
    close() {
      sheet.commit();
    },
  };
}

function writeSheet<T>(
  workbook: ExcelJS.stream.xlsx.WorkbookWriter,
  name: string,
  columns: Column<T>[],
  rows: T[],
) {
  const sheet = openSheet(workbook, name, columns);
  for (const row of rows) sheet.add(row);
  sheet.close();
}

export async function buildKilnRunWorkbook(
  batches: PyrolysisBatchListItem[],
  temperatures: Map<string, KilnRunTemperature>,
): Promise<Buffer> {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  const finished = new Promise<void>((resolve, reject) => {
    stream.on("end", resolve);
    stream.on("error", reject);
  });
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream,
    useStyles: true,
    useSharedStrings: false,
  });
  workbook.creator = "KriSHE Carbon";

  const temperatureOf = (row: PyrolysisBatchListItem) => temperatures.get(row.id);
  writeSheet<PyrolysisBatchListItem>(
    workbook,
    "Kiln runs",
    [
      { label: "Kiln run ID", value: (row) => row.kiln_run_code },
      { label: "Date", value: (row) => formatKilnRunDate(row) },
      { label: "Batch", value: (row) => formatBatchLabel(row) },
      { label: "Kontikki", value: (row) => row.kontikki_code },
      {
        label: "Line",
        value: (row) => (row.kiln_use === "mobile" ? "Mobile" : row.kiln_use === "hub" ? "Hub" : null),
      },
      { label: "Cluster", value: (row) => row.cluster_name },
      { label: "Site name", value: (row) => row.site_name },
      { label: "Operator", value: (row) => row.operator_name },
      { label: "Session", value: (row) => row.session_status },
      {
        label: "Status",
        value: (row) => (row.temperature_flagged ? "Flagged" : formatReviewStatus(row.review_status)),
      },
      { label: "Volume %", value: (row) => row.volume_percent },
      { label: "Feedstock", value: (row) => row.feedstock_name },
      { label: "Feedstock kg", value: (row) => row.feedstock_quantity },
      { label: "Average size (cm)", value: (row) => row.avg_feedstock_size_cm },
      { label: "Sample id", value: (row) => row.sample_id },
      { label: "Location", value: (row) => row.location_address },
      { label: "Comment", value: (row) => row.comment },
      { label: "Reviewer notes", value: (row) => row.reviewer_notes },
      { label: "Temperature flagged", value: (row) => (row.temperature_flagged ? "Yes" : "No") },
      { label: "Lowest temperature (°C)", value: (row) => row.temperature_lowest_c },
      { label: "Temperature note", value: (row) => row.temperature_block_message },
      { label: "Recorded", value: (row) => excelWhen(row.created_at) },
      { label: "Entered by", value: (row) => (row.entered_by_name ?? row.operator_name)?.trim() },
      { label: "Started", value: (row) => excelWhen(row.entered_at ?? row.created_at) },
      { label: "Server received", value: (row) => excelWhen(row.uploaded_at ?? row.created_at) },
      { label: "Temperature readings", value: (row) => temperatureOf(row)?.readingCount ?? 0 },
      { label: "Temperature data", value: (row) => temperatureOf(row)?.status, width: 42 },
      { label: "Record id", value: (row) => row.id, width: 38 },
    ],
    batches,
  );

  const hasClusters = [...temperatures.values()].some((run) =>
    run.traces.some((trace) =>
      trace.readings.some((reading) => reading.top != null || reading.middle != null || reading.bottom != null),
    ),
  );

  type TemperatureRow = {
    batch: PyrolysisBatchListItem;
    label: string;
    source: string;
    sensor: string | null;
    probe: string;
    atMs: number;
    elapsedMinutes: number;
    celsius: number;
    top?: number | null;
    middle?: number | null;
    bottom?: number | null;
  };
  const temperatureColumns: Column<TemperatureRow>[] = [
    { label: "Kiln run ID", value: (row) => row.batch.kiln_run_code },
    { label: "Date", value: (row) => formatKilnRunDate(row.batch) },
    { label: "Batch", value: (row) => row.label, width: 24 },
    { label: "Kontikki", value: (row) => row.batch.kontikki_code },
    { label: "Source", value: (row) => row.source, width: 18 },
    { label: "Sensor", value: (row) => row.sensor, width: 22 },
    { label: "Probe", value: (row) => row.probe },
    { label: "Time (IST)", value: (row) => istDate(row.atMs), format: "yyyy-mm-dd hh:mm:ss", width: 22 },
    { label: "Elapsed (min)", value: (row) => row.elapsedMinutes, format: "0.00" },
    { label: "Temperature (°C)", value: (row) => row.celsius, format: "0.0#" },
    ...(hasClusters
      ? ([
          { label: "Top (°C)", value: (row) => row.top, format: "0.0#" },
          { label: "Middle (°C)", value: (row) => row.middle, format: "0.0#" },
          { label: "Bottom (°C)", value: (row) => row.bottom, format: "0.0#" },
        ] satisfies Column<TemperatureRow>[])
      : []),
    { label: "Record id", value: (row) => row.batch.id, width: 38 },
  ];

  let part = 1;
  let written = 0;
  let temperatureSheet = openSheet(workbook, "Temperature", temperatureColumns);
  for (const batch of batches) {
    const label = formatBatchLabel(batch);
    for (const trace of temperatureOf(batch)?.traces ?? []) {
      const start = trace.readings[0]?.atMs ?? 0;
      for (const reading of trace.readings) {
        if (written === ROWS_PER_SHEET) {
          temperatureSheet.close();
          part += 1;
          written = 0;
          temperatureSheet = openSheet(workbook, `Temperature ${part}`, temperatureColumns);
        }
        temperatureSheet.add({
          batch,
          label,
          source: trace.source,
          sensor: trace.sensor,
          probe: trace.probe,
          atMs: reading.atMs,
          elapsedMinutes: Math.round(((reading.atMs - start) / 60_000) * 100) / 100,
          celsius: reading.celsius,
          top: reading.top,
          middle: reading.middle,
          bottom: reading.bottom,
        });
        written += 1;
      }
    }
  }
  temperatureSheet.close();

  const moisture = batches.flatMap((batch) =>
    (batch.moisture_readings ?? []).map((reading, index) => ({
      batch: formatBatchLabel(batch),
      kontikki: batch.kontikki_code,
      slot: index + 1,
      reading,
    })),
  );
  writeSheet(
    workbook,
    "Moisture",
    [
      { label: "Batch", value: (row) => row.batch },
      { label: "Kontikki", value: (row) => row.kontikki },
      { label: "Reading", value: (row) => row.slot },
      { label: "Moisture %", value: (row) => row.reading },
    ],
    moisture,
  );

  await workbook.commit();
  await finished;
  return Buffer.concat(chunks);
}
