"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { PackedBagRecord } from "@krishecarbon/shared";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import DataTable from "@/components/table/DataTable";
import BiocharRightDrawer, { BIOCHAR_DRAWER_OFFSET_CLASS } from "../BiocharRightDrawer";
import MixingPhotoThumb from "../mixing/MixingPhotoThumb";
import { formatFieldCaptureDateTime } from "@/lib/fieldCaptureTime";
import { listPackedBags } from "./actions";

function protocolLabel(value: string | null | undefined) {
  if (value === "rainbow") return "Rainbow";
  if (value === "csi") return "CSI";
  return value?.trim() || "—";
}

function formatKg(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return `${value.toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg`;
}

export default function PackingPage() {
  const [bags, setBags] = useState<PackedBagRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setBags(await listPackedBags());
    } catch (err) {
      setBags([]);
      setError(err instanceof Error ? err.message : "Could not load packed bags.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(
    () =>
      bags.map((bag) => ({
        id: bag.id,
        packed_at: formatFieldCaptureDateTime(bag.packed_at),
        qr_code: bag.qr_code,
        weight: formatKg(bag.weight_kg),
        weight_kg: bag.weight_kg,
        kiln_run_id: bag.batch_number?.trim() || "—",
        production_batch: bag.production_batch_label?.trim() || "—",
        kontikki_code: bag.kontikki_code?.trim() || "—",
        protocol: protocolLabel(bag.protocol),
        batch_number: bag.batch_number?.trim() || "—",
        operator_name: bag.operator_name?.trim() || "—",
      })),
    [bags],
  );

  const selected = bags.find((bag) => bag.id === selectedId) ?? null;
  const totalKg = bags.reduce((sum, bag) => sum + (Number.isFinite(bag.weight_kg) ? bag.weight_kg : 0), 0);

  return (
    <div
      className={`space-y-4 transition-[margin] duration-300 ease-out ${
        selectedId ? BIOCHAR_DRAWER_OFFSET_CLASS : ""
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">Packing</h1>
          <p className="mt-1 max-w-3xl text-sm text-neutral-500">
            Bags packed after a kiln run, with the kiln run ID, QR, weight, production batch, and photos.
            {bags.length > 0
              ? ` ${bags.length.toLocaleString("en-IN")} bags, ${formatKg(totalKg)} in total.`
              : ""}
          </p>
        </div>
        <DownloadExcelButton
          filename="packed-bags.xlsx"
          sheet="Packing"
          columns={[
            { label: "Packed", key: "packed_at" },
            { label: "Bag QR", key: "qr_code" },
            { label: "Weight (kg)", key: "weight_kg" },
            { label: "Kiln run ID", key: "kiln_run_id" },
            { label: "Production batch", key: "production_batch" },
            { label: "Kontikki", key: "kontikki_code" },
            { label: "Protocol", key: "protocol" },
            { label: "Batch number", key: "batch_number" },
            { label: "Packed by", key: "operator_name" },
          ]}
          rows={rows}
        />
      </div>

      {error ? (
        <div className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {error}
        </div>
      ) : null}

      <DataTable
        loading={loading}
        emptyText="No bags packed yet."
        selectedRowId={selectedId}
        onRowClick={(row) => setSelectedId(String(row.id))}
        columns={[
          { key: "packed_at", label: "Packed" },
          { key: "qr_code", label: "Bag QR" },
          { key: "weight", label: "Weight" },
          { key: "kiln_run_id", label: "Kiln run ID" },
          { key: "production_batch", label: "Production batch" },
          { key: "kontikki_code", label: "Kontikki" },
          { key: "protocol", label: "Protocol" },
          { key: "operator_name", label: "Packed by" },
        ]}
        rows={rows}
      />

      <BiocharRightDrawer open={Boolean(selected)} onClose={() => setSelectedId(null)}>
        {selected ? (
          <div className="flex h-full flex-col overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-4 py-4">
              <div>
                <p className="text-xs font-medium text-text-secondary">Packed bag</p>
                <h2 className="text-lg font-medium text-neutral-950">{selected.qr_code}</h2>
                <p className="mt-1 text-sm text-text-secondary">
                  {formatKg(selected.weight_kg)} · {formatFieldCaptureDateTime(selected.packed_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl text-sm font-medium text-brand-dark"
              >
                Close
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-3 px-4 py-4 text-sm">
              <div>
                <dt className="text-text-secondary">Kiln run ID</dt>
                <dd className="font-medium text-neutral-950">
                  {selected.batch_number?.trim() || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-text-secondary">Production batch</dt>
                <dd className="font-medium text-neutral-950">
                  {selected.production_batch_label?.trim() || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-text-secondary">Kontikki</dt>
                <dd className="font-medium text-neutral-950">{selected.kontikki_code?.trim() || "—"}</dd>
              </div>
              <div>
                <dt className="text-text-secondary">Protocol</dt>
                <dd className="font-medium text-neutral-950">{protocolLabel(selected.protocol)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-text-secondary">Packed by</dt>
                <dd className="font-medium text-neutral-950">{selected.operator_name?.trim() || "—"}</dd>
              </div>
            </dl>
            <div className="grid gap-4 px-4 pb-6">
              {(
                [
                  ["Bag with QR", selected.pack_photo_url],
                  ["Weighing", selected.weigh_photo_url],
                ] as const
              ).map(([label, url]) => (
                <div key={label} className="space-y-1.5">
                  <p className="text-xs font-medium text-text-secondary">{label}</p>
                  <MixingPhotoThumb url={url} label={label} />
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </BiocharRightDrawer>
    </div>
  );
}
