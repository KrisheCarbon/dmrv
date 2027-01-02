"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  APPLICATION_ENTRY_REVIEW_STATUS_VALUES,
  applicationEntryReviewStatusLabel,
  type ApplicationEntryReviewStatus,
  type ApplicationPyrolysisLinkRecord,
} from "@krishecarbon/shared";
import DownloadExcelButton, { type ExcelSheet } from "@/components/DownloadExcelButton";
import { excelEntryColumns } from "@/lib/excelEntry";
import { formatFieldCaptureDateTime } from "@/lib/fieldCaptureTime";
import DataTable from "@/components/table/DataTable";
import ListToolbar from "@/components/table/ListToolbar";
import { useSearchFilterChips } from "@/hooks/useSearchFilterChips";
import { hasActiveListFilters, matchesAllSearchTerms } from "@/lib/listFilters";
import StatusBadge from "../production/StatusBadge";
import ApplicationEntryReviewPanel from "./ApplicationEntryReviewPanel";
import BiocharRightDrawer, { BIOCHAR_DRAWER_OFFSET_CLASS } from "../BiocharRightDrawer";
import { listApplicationEntries } from "./actions";
import {
  applicationEntrySearchIndex,
  applicationPhotoOutside,
  applicationPlaceSummary,
  formatApplicationAcres,
  formatDateTime,
  formatLinkedBatchLabel,
  formatMediaType,
  formatReviewStatus,
  resolveReviewStatus,
  reviewStatusTone,
  type ApplicationEntryDetail,
  type ApplicationEntryTableRow,
} from "./applicationLib";

function applicationSheets(entries: ApplicationEntryDetail[]): ExcelSheet<any>[] {
  const links = entries.flatMap((entry) =>
    entry.pyrolysis_links.map((link) => ({ entry, link })),
  );
  const bags = entries.flatMap((entry) =>
    (entry.bag_links ?? []).map((bag) => ({ entry, bag })),
  );
  return [
    {
      name: "Application",
      columns: [
        { label: "Time", value: (row) => formatFieldCaptureDateTime(row.applied_at) },
        { label: "Farm", value: (row) => row.farm_name ?? null },
        { label: "Plot", value: (row) => row.field_code ?? null },
        { label: "Farm acres", value: (row) => row.farm_area_acres ?? null },
        { label: "Applied acres", value: (row) => row.application_area_acres ?? null },
        { label: "Location", value: (row) => row.location_address ?? null },
        { label: "Media", value: (row) => formatMediaType(row) },
        { label: "Delivered kg", value: (row) => row.delivered_kg ?? null },
        { label: "Buyer", value: (row) => row.buyer_name ?? null },
        { label: "Buyer contact", value: (row) => row.buyer_contact ?? null },
        { label: "Operator", value: (row) => row.operator_name },
        { label: "Comment", value: (row) => row.comment ?? null },
        { label: "Photo inside farm", value: (row) => (row.photo_inside_farm == null ? null : row.photo_inside_farm ? "Yes" : "No") },
        { label: "Photo distance (m)", value: (row) => row.photo_distance_from_applied_m ?? null },
        { label: "Submission", value: (row) => row.status },
        { label: "Status", value: (row) => formatReviewStatus(resolveReviewStatus(row)) },
        { label: "Reviewer", value: (row) => row.entry_status?.reviewer?.full_name ?? null },
        { label: "Reviewer notes", value: (row) => row.entry_status?.reviewer_notes ?? null },
        { label: "Reviewed", value: (row) => formatDateTime(row.entry_status?.reviewed_at) },
        { label: "Kiln runs", value: (row) => row.pyrolysis_links.length },
        { label: "Bags", value: (row) => row.bag_links?.length ?? 0 },
        ...excelEntryColumns<ApplicationEntryDetail>({
          by: (row) => row.operator_name,
          started: (row) => row.applied_at,
          received: (row) => row.uploaded_at ?? row.created_at,
        }),
      ],
      rows: entries,
    },
    {
      name: "Kiln runs",
      columns: [
        { label: "Time", value: (row) => formatFieldCaptureDateTime(row.entry.applied_at) },
        { label: "Farm", value: (row) => row.entry.farm_name ?? null },
        { label: "Batch", value: (row) => formatLinkedBatchLabel(row.link) },
        { label: "Kontikki", value: (row) => row.link.kontikki_code ?? null },
        { label: "Cluster", value: (row) => row.link.cluster_name ?? null },
      ],
      rows: links,
    },
    {
      name: "Bags",
      columns: [
        { label: "Time", value: (row) => formatFieldCaptureDateTime(row.entry.applied_at) },
        { label: "Farm", value: (row) => row.entry.farm_name ?? null },
        { label: "Bag", value: (row) => row.bag.qr_code },
        { label: "Weight kg", value: (row) => row.bag.weight_kg },
        { label: "Batch", value: (row) => row.bag.batch_number ?? row.bag.production_batch_label ?? null },
        { label: "Kontikki", value: (row) => row.bag.kontikki_code ?? null },
      ],
      rows: bags,
    },
  ];
}

export default function ApplicationPage() {
  const router = useRouter();
  const [rows, setRows] = useState<ApplicationEntryTableRow[]>([]);
  const [entries, setEntries] = useState<ApplicationEntryDetail[]>([]);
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
      const data = await listApplicationEntries();
      setEntries(data);
      setRows(
        data.map((entry) => ({
          id: entry.id,
          time: formatFieldCaptureDateTime(entry.applied_at),
          farm_name: entry.farm_name ?? "—",
          farm_id: entry.farm_id,
          field_code: entry.field_code ?? "—",
          farm_acres: formatApplicationAcres(entry.farm_area_acres),
          applied_acres: formatApplicationAcres(entry.application_area_acres),
          photo_place: applicationPlaceSummary(entry).short,
          photo_detail: applicationPlaceSummary(entry).detail,
          photo_outside: applicationPhotoOutside(entry),
          media: formatMediaType(entry),
          operator_name: entry.operator_name,
          pyrolysis_links: entry.pyrolysis_links,
          status: formatReviewStatus(resolveReviewStatus(entry)),
          status_raw: resolveReviewStatus(entry),
          search_index: applicationEntrySearchIndex(entry),
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load application entries");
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

  function handleEntrySubmitted(entry: ApplicationEntryDetail) {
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

  function renderBatchLinks(links: ApplicationPyrolysisLinkRecord[]) {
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
            Application
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Biochar applied on an onboarded farm. Farm acres are the mapped plot.
            Applied acres are the polygon drawn where the biochar went. The photo must be
            inside the farm and within 100 m of that applied area.
          </p>
        </div>
        <DownloadExcelButton
          filename="application.xlsx"
          sheets={applicationSheets(
            entries.filter((entry) => filteredRows.some((row) => row.id === entry.id)),
          )}
        />
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Could not load application entries: {error}
        </div>
      ) : null}

      <ListToolbar
        searchDraft={searchDraft}
        onSearchDraftChange={setSearchDraft}
        searchFilters={searchFilters}
        onAddSearchFilter={addSearchFilter}
        onRemoveSearchFilter={removeSearchFilter}
        onClearSearchFilters={clearSearchFilters}
        searchPlaceholder="Search farm, comment, media, operator, batch, reviewer notes…"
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
              ...APPLICATION_ENTRY_REVIEW_STATUS_VALUES.map((status) => ({
                value: status,
                label: applicationEntryReviewStatusLabel(status),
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
          { key: "field_code", label: "Plot" },
          { key: "farm_acres", label: "Farm acres" },
          { key: "applied_acres", label: "Applied acres" },
          {
            key: "photo_place",
            label: "From applied area",
            render: (_value, row) => (
              <span
                className={row.photo_outside ? "font-medium text-status-error" : "text-neutral-950"}
                title={String(row.photo_detail ?? "")}
              >
                {row.photo_place}
              </span>
            ),
          },
          { key: "media", label: "Media" },
          { key: "operator_name", label: "Operator" },
          {
            key: "pyrolysis_links",
            label: "Biochar batches",
            render: (_value, row) => renderBatchLinks(row.pyrolysis_links),
          },
          {
            key: "status",
            label: "Status",
            render: (_value, row) => (
              <StatusBadge
                label={row.status}
                tone={reviewStatusTone(row.status_raw as ApplicationEntryReviewStatus)}
              />
            ),
          },
        ]}
        rows={filteredRows}
        actions={(row) => (
          <button
            type="button"
            onClick={() => router.push(`/biochar/application/${row.id}`)}
            className="text-sm font-medium text-brand-dark hover:underline"
          >
            Open
          </button>
        )}
      />

      <BiocharRightDrawer open={Boolean(selectedId)} onClose={() => setSelectedId(null)}>
        {selectedId ? (
          <ApplicationEntryReviewPanel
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
