"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import DataTable from "@/components/table/DataTable";
import ListToolbar from "@/components/table/ListToolbar";
import { useSearchFilterChips } from "@/hooks/useSearchFilterChips";
import { hasActiveListFilters, matchesAllSearchTerms } from "@/lib/listFilters";
import { listFeedstocks } from "./actions";
import {
  feedstockOptionLabel,
  feedstockSearchIndex,
  formatLabStatus,
  LAB_STATUS_OPTIONS,
  clusterLabel,
  resolveFeedstockCluster,
} from "./feedstockLib";
import type { FeedstockDetail, FeedstockLabStatus } from "@/types";
import { useIsDmrvViewer } from "@/components/DmrvViewerGate";

type FeedstockListRow = {
  id: string;
  name: string;
  biomass_type: string;
  feedstock_class: string;
  cluster: string;
  cluster_id: string;
  lab_status: string;
  lab_status_raw: FeedstockLabStatus | null;
  carbon_content: string;
  search_index: string;
};

export default function FeedstockPage() {
  const [rows, setRows] = useState<FeedstockListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const {
    searchDraft,
    setSearchDraft,
    searchFilters,
    addSearchFilter,
    removeSearchFilter,
    clearSearchFilters,
  } = useSearchFilterChips();
  const [labStatusFilter, setLabStatusFilter] = useState("");
  const router = useRouter();

  const fetchFeedstocks = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const data = await listFeedstocks();
      setRows(
        data.map((feedstock: FeedstockDetail) => {
          const cluster = resolveFeedstockCluster(feedstock);
          return {
            id: feedstock.id,
            name: feedstockOptionLabel(feedstock),
            biomass_type: feedstock.biomass_type,
            feedstock_class:
              feedstock.feedstock_class === "woody"
                ? "Woody"
                : feedstock.feedstock_class === "other"
                  ? "Other"
                  : "—",
            cluster: clusterLabel(cluster),
            cluster_id: cluster?.id ?? feedstock.cluster_id,
            lab_status: formatLabStatus(feedstock.lab_status),
            lab_status_raw: feedstock.lab_status ?? null,
            carbon_content:
              feedstock.carbon_content_percent == null
                ? "—"
                : `${feedstock.carbon_content_percent}%`,
            search_index: feedstockSearchIndex(feedstock),
          };
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load feedstock");
      setRows([]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    fetchFeedstocks();
  }, [fetchFeedstocks]);

  const filteredRows = useMemo(
    () =>
      rows.filter((row) => {
        const matchesLabStatus =
          !labStatusFilter || row.lab_status_raw === labStatusFilter;
        const matchesQuery = matchesAllSearchTerms(
          searchFilters,
          row.search_index,
        );
        return matchesLabStatus && matchesQuery;
      }),
    [rows, searchFilters, labStatusFilter],
  );

  const filtersActive = hasActiveListFilters(searchFilters, labStatusFilter);
  const readOnly = useIsDmrvViewer();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">
            Feedstock
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Manage biomass feedstock sources, lab results, and cluster supply
            chains.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <DownloadExcelButton
            filename="feedstock.xlsx"
            sheet="Feedstock"
            columns={[
              { label: "Name", key: "name" },
              { label: "Biomass", key: "biomass_type" },
              { label: "Woody or other", key: "feedstock_class" },
              { label: "Cluster", key: "cluster" },
              { label: "Lab status", key: "lab_status" },
              { label: "Carbon content", key: "carbon_content" },
            ]}
            rows={filteredRows}
          />
          {readOnly ? null : (
            <Link
              href="/biochar/feedstock/new"
              className="inline-flex min-h-14 items-center rounded-xl bg-brand-dark px-4 text-sm font-medium text-white transition hover:bg-brand-dark-hover"
            >
              + Add feedstock
            </Link>
          )}
        </div>
      </div>

      {error ? (
        <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Could not load feedstock: {error}
        </div>
      ) : null}

      <ListToolbar
        searchDraft={searchDraft}
        onSearchDraftChange={setSearchDraft}
        searchFilters={searchFilters}
        onAddSearchFilter={addSearchFilter}
        onRemoveSearchFilter={removeSearchFilter}
        onClearSearchFilters={clearSearchFilters}
        searchPlaceholder="Search name, biomass, cluster, lab notes, preparation instructions…"
        filteredCount={filteredRows.length}
        totalCount={rows.length}
        filters={[
          {
            id: "lab-status",
            label: "Lab status",
            value: labStatusFilter,
            onChange: setLabStatusFilter,
            options: [
              { value: "", label: "All lab statuses" },
              ...LAB_STATUS_OPTIONS.map((option) => ({
                value: option.value,
                label: option.label,
              })),
            ],
          },
        ]}
      />

      <DataTable
        loading={loading}
        emptyText={
          filtersActive ? "No feedstock matches your search or filters" : "No data found"
        }
        columns={[
          { key: "name", label: "Name" },
          { key: "biomass_type", label: "Biomass type" },
          { key: "feedstock_class", label: "Woody or other" },
          { key: "cluster", label: "Cluster" },
          { key: "carbon_content", label: "Carbon content" },
          { key: "lab_status", label: "Lab status" },
        ]}
        rows={filteredRows}
        actions={(row) => (
          <button
            type="button"
            onClick={() => router.push(`/biochar/feedstock/${row.id}`)}
            className="text-sm font-medium text-brand-dark hover:underline"
          >
            Open
          </button>
        )}
      />
    </div>
  );
}
