"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  PYROLYSIS_BATCH_STATUS_VALUES,
  pyrolysisBatchStatusValueLabel,
  type PyrolysisBatchStatusValue,
} from "@krishecarbon/shared";
import DownloadExcelButton, { type ExcelSheet } from "@/components/DownloadExcelButton";
import { excelEntryColumns } from "@/lib/excelEntry";
import BiocharRightDrawer, { BIOCHAR_DRAWER_OFFSET_CLASS } from "../BiocharRightDrawer";
import DataTable from "@/components/table/DataTable";
import ListToolbar from "@/components/table/ListToolbar";
import { useSearchFilterChips } from "@/hooks/useSearchFilterChips";
import { hasActiveListFilters, matchesAllSearchTerms } from "@/lib/listFilters";
import PyrolysisBatchReviewPanel from "./PyrolysisBatchReviewPanel";
import StatusBadge from "./StatusBadge";
import { listPyrolysisBatches } from "./actions";
import {
  formatBatchLabel,
  formatReviewStatus,
  productionBatchSearchIndex,
  reviewStatusTone,
  type PyrolysisBatchDetail,
  type PyrolysisBatchListItem,
  type PyrolysisBatchTableRow,
} from "./productionLib";

function productionDay(value?: string | null): string | null {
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

function productionSheets(batches: PyrolysisBatchListItem[]): ExcelSheet<any>[] {
  const moisture = batches.flatMap((batch) =>
    (batch.moisture_readings ?? []).map((reading, index) => ({
      batch: formatBatchLabel(batch),
      kontikki: batch.kontikki_code,
      slot: index + 1,
      reading,
    })),
  );
  return [
    {
      name: "Kiln runs",
      columns: [
        { label: "Batch", value: (row) => formatBatchLabel(row) },
        { label: "Kontikki", value: (row) => row.kontikki_code },
        {
          label: "Line",
          value: (row) => (row.kiln_use === "mobile" ? "Mobile" : row.kiln_use === "hub" ? "Hub" : null),
        },
        { label: "Zone", value: (row) => row.zone_name },
        { label: "Operator", value: (row) => row.operator_name },
        { label: "Session", value: (row) => row.session_status },
        {
          label: "Status",
          value: (row) =>
            row.temperature_flagged ? "Flagged" : formatReviewStatus(row.review_status),
        },
        { label: "Volume %", value: (row) => row.volume_percent ?? null },
        { label: "Feedstock", value: (row) => row.feedstock_name ?? null },
        { label: "Feedstock kg", value: (row) => row.feedstock_quantity ?? null },
        { label: "Average size (cm)", value: (row) => row.avg_feedstock_size_cm ?? null },
        { label: "Sample id", value: (row) => row.sample_id ?? null },
        { label: "Location", value: (row) => row.location_address ?? null },
        { label: "Comment", value: (row) => row.comment ?? null },
        { label: "Reviewer notes", value: (row) => row.reviewer_notes ?? null },
        { label: "Temperature flagged", value: (row) => (row.temperature_flagged ? "Yes" : "No") },
        { label: "Lowest temperature (°C)", value: (row) => row.temperature_lowest_c ?? null },
        { label: "Temperature note", value: (row) => row.temperature_block_message ?? null },
        { label: "Recorded", value: (row) => productionDay(row.created_at) },
        ...excelEntryColumns<PyrolysisBatchListItem>({
          by: (row) => row.entered_by_name ?? row.operator_name,
          started: (row) => row.entered_at ?? row.created_at,
          received: (row) => row.uploaded_at ?? row.created_at,
        }),
      ],
      rows: batches,
    },
    {
      name: "Moisture",
      columns: [
        { label: "Batch", key: "batch" },
        { label: "Kontikki", key: "kontikki" },
        { label: "Reading", key: "slot" },
        { label: "Moisture %", key: "reading" },
      ],
      rows: moisture,
    },
  ];
}

type ProductionTableRow = PyrolysisBatchTableRow & {
  review_status_raw: PyrolysisBatchStatusValue;
  temperature_flagged: boolean;
  temperature_block_message: string | null;
};

export default function ProductionPage() {
  const router = useRouter();
  const [rows, setRows] = useState<ProductionTableRow[]>([]);
  const [batches, setBatches] = useState<PyrolysisBatchListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const {
    searchDraft,
    setSearchDraft,
    searchFilters,
    addSearchFilter,
    removeSearchFilter,
    clearSearchFilters,
  } = useSearchFilterChips();
  const [statusFilter, setStatusFilter] = useState("");
  const [sessionFilter, setSessionFilter] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const data = await listPyrolysisBatches();
      setBatches(data);
      setRows(
        data.map((batch) => ({
          id: batch.id,
          batch_label: formatBatchLabel(batch),
          kontikki_code: batch.kontikki_code,
          kiln_use: batch.kiln_use === "mobile" ? "Mobile" : batch.kiln_use === "hub" ? "Hub" : "—",
          zone: batch.zone_name,
          zone_id: batch.zone_id,
          operator_name: batch.operator_name,
          session_status: batch.session_status,
          review_status: batch.temperature_flagged
            ? "Flagged"
            : formatReviewStatus(batch.review_status),
          review_status_raw: batch.review_status,
          temperature_flagged: batch.temperature_flagged === true,
          temperature_block_message: batch.temperature_block_message ?? null,
          volume_percent:
            batch.volume_percent != null ? `${batch.volume_percent}%` : "—",
          search_index: productionBatchSearchIndex(batch),
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load batches");
      setBatches([]);
      setRows([]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const sessionStatusOptions = useMemo(() => {
    const values = [...new Set(rows.map((row) => row.session_status).filter(Boolean))].sort();
    return [
      { value: "", label: "All sessions" },
      ...values.map((value) => ({ value, label: value })),
    ];
  }, [rows]);

  const filteredRows = useMemo(
    () =>
      rows.filter((row) => {
        const matchesStatus =
          !statusFilter || row.review_status_raw === statusFilter;
        const matchesSession =
          !sessionFilter || row.session_status === sessionFilter;
        const matchesQuery = matchesAllSearchTerms(
          searchFilters,
          row.search_index,
        );
        return matchesStatus && matchesSession && matchesQuery;
      }),
    [rows, searchFilters, statusFilter, sessionFilter],
  );

  const filtersActive = hasActiveListFilters(
    searchFilters,
    statusFilter,
    sessionFilter,
  );

  function handleBatchSubmitted(batch: PyrolysisBatchDetail) {
    const status = batch.batch_status?.status ?? "pending";
    setRows((current) =>
      current.map((row) =>
        row.id === batch.id
          ? {
              ...row,
              review_status: formatReviewStatus(status),
              review_status_raw: status,
              volume_percent:
                batch.volume_percent != null ? `${batch.volume_percent}%` : "—",
            }
          : row,
      ),
    );
  }

  return (
    <div
      className={`space-y-4 transition-[margin] duration-300 ease-out ${
        selectedId ? BIOCHAR_DRAWER_OFFSET_CLASS : ""
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">
            Kiln runs
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            Each row is one kiln run. The pile is the biochar-level photo on that run. Hub or Mobile is the kiln line.
          </p>
        </div>
        <DownloadExcelButton
          filename="production.xlsx"
          sheets={productionSheets(
            batches.filter((batch) => filteredRows.some((row) => row.id === batch.id)),
          )}
        />
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Could not load production batches: {error}
        </div>
      ) : null}

      <ListToolbar
        searchDraft={searchDraft}
        onSearchDraftChange={setSearchDraft}
        searchFilters={searchFilters}
        onAddSearchFilter={addSearchFilter}
        onRemoveSearchFilter={removeSearchFilter}
        onClearSearchFilters={clearSearchFilters}
        searchPlaceholder="Search batch, location, comment, feedstock, reviewer notes…"
        filteredCount={filteredRows.length}
        totalCount={rows.length}
        filters={[
          {
            id: "review-status",
            label: "Review status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "", label: "All statuses" },
              ...PYROLYSIS_BATCH_STATUS_VALUES.map((status) => ({
                value: status,
                label: pyrolysisBatchStatusValueLabel(status),
              })),
            ],
          },
          {
            id: "session-status",
            label: "Session status",
            value: sessionFilter,
            onChange: setSessionFilter,
            options: sessionStatusOptions,
          },
        ]}
      />

      <DataTable
        loading={loading}
        emptyText={
          filtersActive ? "No batches match your search or filters" : "No data found"
        }
        selectedRowId={selectedId}
        onRowClick={(row) => setSelectedId(String(row.id))}
        columns={[
          { key: "batch_label", label: "Batch" },
          { key: "kontikki_code", label: "Kontikki" },
          { key: "kiln_use", label: "Line" },
          {
            key: "zone",
            label: "Zone",
            render: (_value, row) =>
              row.zone_id && row.zone !== "—" ? (
                <Link
                  href={`/network/zones/${row.zone_id}`}
                  className="font-medium text-brand-dark hover:underline"
                  onClick={(event) => event.stopPropagation()}
                >
                  {row.zone}
                </Link>
              ) : (
                row.zone
              ),
          },
          { key: "operator_name", label: "Operator" },
          { key: "session_status", label: "Session" },
          {
            key: "review_status",
            label: "Status",
            render: (_value, row) => {
              const item = row as ProductionTableRow;
              if (item.temperature_flagged) {
                return (
                  <span title={item.temperature_block_message ?? undefined}>
                    <StatusBadge label="Flagged" tone="warning" />
                  </span>
                );
              }
              return (
                <StatusBadge
                  label={row.review_status}
                  tone={reviewStatusTone(item.review_status_raw)}
                />
              );
            },
          },
          { key: "volume_percent", label: "Volume %" },
        ]}
        rows={filteredRows}
        actions={(row) => (
          <button
            type="button"
            onClick={() => router.push(`/biochar/production/${row.id}`)}
            className="text-sm font-medium text-brand-dark hover:underline"
          >
            Open
          </button>
        )}
      />

      <BiocharRightDrawer open={Boolean(selectedId)} onClose={() => setSelectedId(null)}>
        {selectedId ? (
          <PyrolysisBatchReviewPanel
            key={selectedId}
            batchId={selectedId}
            embedded
            onClose={() => setSelectedId(null)}
            onSubmitted={handleBatchSubmitted}
          />
        ) : null}
      </BiocharRightDrawer>
    </div>
  );
}
