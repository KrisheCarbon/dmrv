"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MIXING_ENTRY_REVIEW_STATUS_VALUES,
  mixingEntryReviewStatusLabel,
  type MixingEntryReviewStatus,
  type MixingPyrolysisLinkRecord,
} from "@krishecarbon/shared";
import DownloadExcelButton, { type ExcelSheet } from "@/components/DownloadExcelButton";
import { excelEntryColumns } from "@/lib/excelEntry";
import { formatFieldCaptureDateTime } from "@/lib/fieldCaptureTime";
import DataTable from "@/components/table/DataTable";
import ListToolbar from "@/components/table/ListToolbar";
import { useSearchFilterChips } from "@/hooks/useSearchFilterChips";
import { hasActiveListFilters, matchesAllSearchTerms } from "@/lib/listFilters";
import StatusBadge from "../production/StatusBadge";
import MixingEntryReviewPanel from "./MixingEntryReviewPanel";
import BiocharRightDrawer, { BIOCHAR_DRAWER_OFFSET_CLASS } from "../BiocharRightDrawer";
import { listMixingEntries } from "./actions";
import {
  formatDateTime,
  formatLinkedBatchLabel,
  formatMaterial,
  formatRatio,
  formatReviewStatus,
  mixingEntrySearchIndex,
  resolveReviewStatus,
  reviewStatusTone,
  type MixingEntryDetail,
  type MixingEntryTableRow,
} from "./mixingLib";

type MixingTableRow = MixingEntryTableRow;

function mixingSheets(entries: MixingEntryDetail[]): ExcelSheet<any>[] {
  const links = entries.flatMap((entry) =>
    entry.pyrolysis_links.map((link) => ({ entry, link })),
  );
  return [
    {
      name: "Mixing",
      columns: [
        { label: "Time", value: (row) => formatFieldCaptureDateTime(row.started_at) },
        { label: "Farm", value: (row) => row.farm_name ?? null },
        { label: "Location", value: (row) => row.location_address ?? null },
        { label: "Material", value: (row) => formatMaterial(row) },
        { label: "Ratio", value: (row) => formatRatio(row.material_to_biochar_ratio) },
        { label: "Biochar kg", value: (row) => row.biochar_kg ?? null },
        { label: "Bag", value: (row) => row.bag_code ?? null },
        { label: "Buyer", value: (row) => row.buyer_name ?? null },
        { label: "Buyer contact", value: (row) => row.buyer_contact ?? null },
        { label: "Operator", value: (row) => row.operator_name },
        { label: "Comment", value: (row) => row.comment ?? null },
        { label: "Submission", value: (row) => row.status },
        { label: "Status", value: (row) => formatReviewStatus(resolveReviewStatus(row)) },
        { label: "Reviewer", value: (row) => row.entry_status?.reviewer?.full_name ?? null },
        { label: "Reviewer notes", value: (row) => row.entry_status?.reviewer_notes ?? null },
        { label: "Reviewed", value: (row) => formatDateTime(row.entry_status?.reviewed_at) },
        { label: "Kiln runs", value: (row) => row.pyrolysis_links.length },
        ...excelEntryColumns<MixingEntryDetail>({
          by: (row) => row.operator_name,
          started: (row) => row.started_at,
          received: (row) => row.uploaded_at ?? row.created_at,
        }),
      ],
      rows: entries,
    },
    {
      name: "Kiln runs",
      columns: [
        { label: "Time", value: (row) => formatFieldCaptureDateTime(row.entry.started_at) },
        { label: "Farm", value: (row) => row.entry.farm_name ?? null },
        { label: "Batch", value: (row) => formatLinkedBatchLabel(row.link) },
        { label: "Kontikki", value: (row) => row.link.kontikki_code ?? null },
        { label: "Cluster", value: (row) => row.link.cluster_name ?? null },
        { label: "Protocol", value: (row) => row.link.protocol ?? null },
      ],
      rows: links,
    },
  ];
}

export default function MixingPage() {
  const router = useRouter();
  const [rows, setRows] = useState<MixingTableRow[]>([]);
  const [entries, setEntries] = useState<MixingEntryDetail[]>([]);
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

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const listed = await listMixingEntries();
      if (listed.error || !listed.data) {
        throw new Error(listed.error || "Failed to load mixing entries");
      }
      const data = listed.data;
      setEntries(data);
      setRows(
        data.map((entry) => ({
          id: entry.id,
          time: formatFieldCaptureDateTime(entry.started_at),
          farm_name: entry.farm_name ?? "—",
          farm_id: entry.farm_id,
          material: formatMaterial(entry),
          ratio: formatRatio(entry.material_to_biochar_ratio),
          operator_name: entry.operator_name,
          pyrolysis_links: entry.pyrolysis_links,
          status: formatReviewStatus(resolveReviewStatus(entry)),
          status_raw: resolveReviewStatus(entry),
          search_index: mixingEntrySearchIndex(entry),
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load mixing entries");
      setEntries([]);
      setRows([]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredRows = useMemo(
    () =>
      rows.filter((row) => {
        const matchesStatus = !statusFilter || row.status_raw === statusFilter;
        const matchesQuery = matchesAllSearchTerms(
          searchFilters,
          row.search_index,
        );
        return matchesStatus && matchesQuery;
      }),
    [rows, searchFilters, statusFilter],
  );

  const filtersActive = hasActiveListFilters(searchFilters, statusFilter);

  function handleEntrySubmitted(entry: MixingEntryDetail) {
    const reviewStatus = resolveReviewStatus(entry);
    setRows((current) =>
      current.map((row) =>
        row.id === entry.id
          ? {
              ...row,
              status: formatReviewStatus(reviewStatus),
              status_raw: reviewStatus,
            }
          : row,
      ),
    );
  }

  function renderBatchLinks(links: MixingPyrolysisLinkRecord[]) {
    if (!links.length) return "—";

    return (
      <div className="flex flex-wrap gap-x-2 gap-y-1">
        {links.map((link, index) => (
          <span key={link.pyrolysis_batch_id} className="inline-flex items-center">
            <Link
              href={`/biochar/production/${link.pyrolysis_batch_id}`}
              className="font-medium text-brand-dark hover:underline"
              onClick={(event) => event.stopPropagation()}
            >
              {formatLinkedBatchLabel(link)}
            </Link>
            {index < links.length - 1 ? (
              <span className="ml-2 text-neutral-300">·</span>
            ) : null}
          </span>
        ))}
      </div>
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
            Mixing
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Select a row to review inline, or open an entry on its own page.
          </p>
        </div>
        <DownloadExcelButton
          filename="mixing.xlsx"
          sheets={mixingSheets(
            entries.filter((entry) => filteredRows.some((row) => row.id === entry.id)),
          )}
        />
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Could not load mixing entries: {error}
        </div>
      ) : null}

      <ListToolbar
        searchDraft={searchDraft}
        onSearchDraftChange={setSearchDraft}
        searchFilters={searchFilters}
        onAddSearchFilter={addSearchFilter}
        onRemoveSearchFilter={removeSearchFilter}
        onClearSearchFilters={clearSearchFilters}
        searchPlaceholder="Search farm, location, comment, operator, batch, reviewer notes…"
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
              ...MIXING_ENTRY_REVIEW_STATUS_VALUES.map((status) => ({
                value: status,
                label: mixingEntryReviewStatusLabel(status),
              })),
            ],
          },
        ]}
      />

      <DataTable
        loading={loading}
        emptyText={
          filtersActive ? "No entries match your search or filters" : "No data found"
        }
        selectedRowId={selectedId}
        onRowClick={(row) => setSelectedId(String(row.id))}
        columns={[
          { key: "time", label: "Time" },
          {
            key: "farm_name",
            label: "Farm",
            render: (_value, row) =>
              row.farm_id && row.farm_name !== "—" ? (
                <Link
                  href={`/network/farmers/${row.farm_id}`}
                  className="font-medium text-brand-dark hover:underline"
                  onClick={(event) => event.stopPropagation()}
                >
                  {row.farm_name}
                </Link>
              ) : (
                row.farm_name
              ),
          },
          { key: "material", label: "Material" },
          { key: "ratio", label: "Ratio" },
          { key: "operator_name", label: "Operator" },
          {
            key: "pyrolysis_links",
            label: "Pyrolysis batches",
            render: (_value, row) => renderBatchLinks(row.pyrolysis_links),
          },
          {
            key: "status",
            label: "Status",
            render: (_value, row) => (
              <StatusBadge
                label={row.status}
                tone={reviewStatusTone(row.status_raw as MixingEntryReviewStatus)}
              />
            ),
          },
        ]}
        rows={filteredRows}
        actions={(row) => (
          <button
            type="button"
            onClick={() => router.push(`/biochar/mixing/${row.id}`)}
            className="text-sm font-medium text-brand-dark hover:underline"
          >
            Open
          </button>
        )}
      />

      <BiocharRightDrawer open={Boolean(selectedId)} onClose={() => setSelectedId(null)}>
        {selectedId ? (
          <MixingEntryReviewPanel
            key={selectedId}
            entryId={selectedId}
            embedded
            onClose={() => setSelectedId(null)}
            onSubmitted={handleEntrySubmitted}
          />
        ) : null}
      </BiocharRightDrawer>
    </div>
  );
}
