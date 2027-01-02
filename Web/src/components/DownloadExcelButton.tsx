"use client";

import { useState } from "react";

export interface ExcelColumn<T> {
  label: string;
  key?: keyof T & string;
  value?: (row: T) => string | number | null | undefined;
}

export interface ExcelSheet<T = object> {
  name: string;
  columns: ExcelColumn<T>[];
  rows: readonly T[];
}

function cellValue<T>(row: T, column: ExcelColumn<T>): string | number | null {
  const raw = column.value
    ? column.value(row)
    : column.key
      ? (row as Record<string, unknown>)[column.key]
      : null;
  if (raw == null || raw === "") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "boolean") return raw ? "Yes" : "No";
  if (typeof raw === "object") return null;
  return String(raw);
}

interface DownloadExcelButtonProps<T> {
  filename: string;
  sheet?: string;
  columns?: ExcelColumn<T>[];
  rows?: readonly T[];
  sheets?: ExcelSheet<any>[];
  loadSheets?: () => Promise<ExcelSheet<any>[]>;
  /** A route that builds the whole workbook itself from this JSON body. */
  workbookRequest?: { url: string; body: unknown };
}

export default function DownloadExcelButton<T extends object>({
  filename,
  sheet = "Export",
  columns,
  rows,
  sheets,
  loadSheets,
  workbookRequest,
}: DownloadExcelButtonProps<T>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setPending(true);
    setError(null);
    try {
      let response: Response;
      if (workbookRequest) {
        response = await fetch(workbookRequest.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(workbookRequest.body),
        });
        if (response.redirected) throw new Error("You must be signed in.");
      } else {
        const prepared = loadSheets
          ? await loadSheets()
          : sheets ?? [
              {
                name: sheet,
                columns: columns ?? [],
                rows: rows ?? [],
              },
            ];
        response = await fetch("/api/excel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filename,
            sheets: prepared.map((item) => ({
              name: item.name,
              headers: item.columns.map((column) => column.label),
              rows: item.rows.map((row) =>
                item.columns.map((column) => cellValue(row, column)),
              ),
            })),
          }),
        });
      }
      if (!response.ok) {
        const message = (await response.text()).trim();
        throw new Error(message && !message.startsWith("<") ? message : "Download failed.");
      }
      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const match = /filename="([^"]+)"/.exec(disposition);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = match?.[1] ?? filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void download()}
        disabled={pending}
        className="inline-flex min-h-12 items-center rounded-xl border border-brand-dark bg-white px-4 text-sm font-medium text-brand-dark transition hover:bg-brand-surface disabled:opacity-50"
      >
        {pending ? "Preparing Excel…" : "Download Excel"}
      </button>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
    </div>
  );
}
