"use client";

import { useState } from "react";
import { downloadExcelButtonClass } from "@/components/outlineButtonClass";

export default function DownloadBiomassCollectionButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setPending(true);
    setError(null);

    try {
      const response = await fetch("/biochar/biomass-collection/download");
      if (!response.ok) {
        const message = (await response.text()).trim();
        throw new Error(message || "Download failed.");
      }

      const blob = await response.blob();
      const disposition = response.headers.get("Content-Disposition") ?? "";
      const match = /filename="([^"]+)"/.exec(disposition);
      const filename = match?.[1] ?? "biomass-collections.xlsx";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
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
        onClick={download}
        disabled={pending}
        className={downloadExcelButtonClass}
      >
        {pending ? "Preparing Excel…" : "Download Excel"}
      </button>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
    </div>
  );
}
