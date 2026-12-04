import type { ExcelColumn } from "@/components/DownloadExcelButton";

/** Date and time in India, so a sync delay is visible in the sheet. */
export function excelWhen(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

/** Who started the record, when they started it, and when the server received it. */
export function excelEntryColumns<T>(read: {
  by: (row: T) => string | null | undefined;
  started: (row: T) => string | null | undefined;
  received: (row: T) => string | null | undefined;
}): ExcelColumn<T>[] {
  return [
    { label: "Entered by", value: (row) => read.by(row)?.trim() || null },
    { label: "Started", value: (row) => excelWhen(read.started(row)) },
    { label: "Server received", value: (row) => excelWhen(read.received(row)) },
  ];
}
