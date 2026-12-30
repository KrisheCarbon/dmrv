"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PAGE_SIZE_OPTIONS } from "@krishecarbon/shared";
import type { DataTableColumn } from "@/types";
import type { DbRow } from "@/types/entities";
import CircularLoader from "@/components/CircularLoader";
import { usePortalUserId } from "@/components/DmrvViewerGate";
import { usePersistedState } from "@/hooks/usePersistedState";
import RowsPerPageMenu, { Chevron } from "./RowsPerPageMenu";
import ColumnHeader, { BLANK_FILTER_LABEL, BLANK_FILTER_VALUE } from "./ColumnHeader";
import ColumnLayoutMenu from "./ColumnLayoutMenu";
import {
  defaultColumnLayout,
  parseColumnLayout,
  resolveColumnLayout,
  visibleColumnKeys,
} from "./columnLayout";

type SortDir = "asc" | "desc";

/** What the table is showing: page, rows per page, sort and column filters. */
export interface DataTableQuery {
  page: number;
  pageSize: number;
  sortKey: string | null;
  sortDir: SortDir;
  /** Server-side or typed search text, keyed by column. */
  filters: Record<string, string>;
  /** Excel-style selected values. `null` or missing means every value is shown. */
  valueFilters: Record<string, string[] | null>;
}

/**
 * Server-paged mode: `rows` is already the current page; the table reports
 * page, sort and search changes through `onQueryChange` and the parent fetches.
 */
export interface DataTableServer {
  total: number;
  query: DataTableQuery;
  onQueryChange: (next: DataTableQuery) => void;
  /** Distinct values for Excel-style filters on a server-paged table. */
  values?: Record<string, string[]>;
}

interface DataTableProps<T extends DbRow = DbRow> {
  columns: DataTableColumn<T>[];
  rows: T[];
  actions?: (row: T) => ReactNode;
  emptyText?: string;
  loading?: boolean;
  onRowClick?: (row: T) => void;
  selectedRowId?: string | null;
  getRowId?: (row: T) => string;
  server?: DataTableServer;
  /** Rows per page to start with (default 10). */
  initialPageSize?: number;
  /** Distinguishes more than one table on the same page when filters are saved. */
  persistId?: string;
  /** Let this person show, hide, and reorder columns. Saved in this browser. */
  columnLayout?: boolean;
  /** Columns that stay visible when the layout can be changed. Defaults to the first column. */
  lockedColumnKeys?: string[];
  /** Search or other controls shown on the same row as the Modify columns button. */
  toolbar?: ReactNode;
}

export const DEFAULT_TABLE_QUERY: DataTableQuery = {
  page: 1,
  pageSize: 10,
  sortKey: null,
  sortDir: "asc",
  filters: {},
  valueFilters: {},
};

function parseStoredQuery(value: unknown): DataTableQuery | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const page = typeof raw.page === "number" && raw.page >= 1 ? raw.page : 1;
  const pageSize =
    typeof raw.pageSize === "number" && raw.pageSize > 0 ? raw.pageSize : DEFAULT_TABLE_QUERY.pageSize;
  const sortKey = typeof raw.sortKey === "string" ? raw.sortKey : null;
  const sortDir = raw.sortDir === "desc" ? "desc" : "asc";
  const filters: Record<string, string> = {};
  if (raw.filters && typeof raw.filters === "object") {
    for (const [key, item] of Object.entries(raw.filters as Record<string, unknown>)) {
      if (typeof item === "string") filters[key] = item;
    }
  }
  const valueFilters: Record<string, string[] | null> = {};
  if (raw.valueFilters && typeof raw.valueFilters === "object") {
    for (const [key, item] of Object.entries(raw.valueFilters as Record<string, unknown>)) {
      if (item == null) valueFilters[key] = null;
      else if (Array.isArray(item) && item.every((entry) => typeof entry === "string")) {
        valueFilters[key] = item;
      }
    }
  }
  return { page, pageSize, sortKey, sortDir, filters, valueFilters };
}

function cellText<T extends DbRow>(col: DataTableColumn<T>, row: T): string {
  if (col.filterValue) return col.filterValue(row);
  const value = row[col.key];
  if (value == null) return "";
  return String(value);
}

function filterKey(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || trimmed === "—" || trimmed === "-") return BLANK_FILTER_VALUE;
  return trimmed;
}

function sortKeyValue<T extends DbRow>(col: DataTableColumn<T>, row: T): string | number {
  if (col.sortValue) return col.sortValue(row);
  const text = cellText(col, row);
  const numeric = Number(text);
  return Number.isFinite(numeric) && text.trim() !== "" && text !== "—" && text !== "None"
    ? numeric
    : text.toLowerCase();
}

function columnIsFilterable<T extends DbRow>(
  col: DataTableColumn<T>,
  server: boolean,
): boolean {
  if (col.filterable === false) return false;
  if (server) return Boolean(col.filterable);
  return col.filterable ?? true;
}

function rowMatchesColumn<T extends DbRow>(
  col: DataTableColumn<T>,
  row: T,
  query: DataTableQuery,
  server: boolean,
): boolean {
  if (!columnIsFilterable(col, server)) return true;
  const text = cellText(col, row);
  const key = filterKey(text);
  const selected = query.valueFilters[col.key];
  if (selected != null && !selected.includes(key)) return false;
  const term = (query.filters[col.key] ?? "").trim().toLowerCase();
  if (!term) return true;
  if (selected != null) return true;
  return text.toLowerCase().includes(term) || (key === BLANK_FILTER_VALUE && BLANK_FILTER_LABEL.toLowerCase().includes(term));
}

export default function DataTable<T extends DbRow = DbRow>({
  columns,
  rows,
  actions,
  emptyText = "No data found",
  loading = false,
  onRowClick,
  selectedRowId = null,
  getRowId = (row) => String(row.id ?? ""),
  server,
  initialPageSize = 10,
  persistId = "main",
  columnLayout = true,
  lockedColumnKeys,
  toolbar,
}: DataTableProps<T>) {
  const pathname = usePathname();
  const userId = usePortalUserId();
  const persistKey = `krishecarbon:table:${pathname}:${persistId}`;
  const catalogKey = columns.map((col) => col.key).join("\0");
  const resolvedLockedKeys =
    lockedColumnKeys && lockedColumnKeys.length > 0
      ? lockedColumnKeys
      : columns[0]
        ? [columns[0].key]
        : [];
  const lockedKey = resolvedLockedKeys.join("\0");
  const locked = useMemo(() => new Set(resolvedLockedKeys), [lockedKey]);
  const defaultLayout = useMemo(
    () => defaultColumnLayout(columns.map((col) => col.key)),
    [catalogKey],
  );
  const [storedLayout, setStoredLayout] = usePersistedState(
    columnLayout
      ? `krishecarbon:table-columns:${userId || "anon"}:${pathname}:${persistId}`
      : undefined,
    defaultLayout,
    parseColumnLayout,
  );
  const layout = resolveColumnLayout(
    columns.map((col) => col.key),
    storedLayout,
    locked,
  );
  const shownColumns = columnLayout
    ? visibleColumnKeys(layout, locked)
        .map((key) => columns.find((col) => col.key === key))
        .filter((col): col is DataTableColumn<T> => Boolean(col))
    : columns;
  const fallbackQuery = useMemo<DataTableQuery>(
    () => ({ ...DEFAULT_TABLE_QUERY, pageSize: initialPageSize }),
    [initialPageSize],
  );
  const [localQuery, setLocalQuery] = usePersistedState(
    server ? undefined : persistKey,
    fallbackQuery,
    parseStoredQuery,
  );
  const [storedServerQuery, setStoredServerQuery] = usePersistedState(
    server ? persistKey : undefined,
    fallbackQuery,
    parseStoredQuery,
  );
  const rawQuery = server?.query ?? localQuery;
  const query: DataTableQuery = {
    ...DEFAULT_TABLE_QUERY,
    ...rawQuery,
    filters: rawQuery.filters ?? {},
    valueFilters: rawQuery.valueFilters ?? {},
  };
  const [draftFilters, setDraftFilters] = useState<Record<string, string>>(query.filters);
  const [serverRestored, setServerRestored] = useState(!server);

  useEffect(() => {
    if (!server || serverRestored) return;
    const stored = storedServerQuery;
    const isDefault =
      server.query.page === 1 &&
      server.query.sortKey == null &&
      Object.keys(server.query.filters).length === 0 &&
      Object.keys(server.query.valueFilters ?? {}).length === 0;
    if (isDefault && JSON.stringify(stored) !== JSON.stringify(fallbackQuery)) {
      server.onQueryChange(stored);
    }
    setServerRestored(true);
  }, [fallbackQuery, server, serverRestored, storedServerQuery]);

  useEffect(() => {
    if (!server || !serverRestored) return;
    setStoredServerQuery(server.query);
  }, [server, serverRestored, setStoredServerQuery]);

  function update(patch: Partial<DataTableQuery>) {
    const next = { ...query, page: 1, ...patch };
    if (server) server.onQueryChange(next);
    else setLocalQuery(next);
  }

  useEffect(() => {
    setDraftFilters(query.filters);
  }, [query.filters]);

  const serverExcel = Boolean(server?.values);

  useEffect(() => {
    if (!server || serverExcel) return;
    const same = JSON.stringify(draftFilters) === JSON.stringify(server.query.filters);
    if (same) return;
    const timer = window.setTimeout(() => {
      server.onQueryChange({ ...server.query, page: 1, filters: draftFilters });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draftFilters, server, serverExcel]);

  function setSearch(key: string, value: string) {
    const next = { ...draftFilters, [key]: value };
    setDraftFilters(next);
    if (!server || serverExcel) update({ filters: next });
  }

  function setSelected(key: string, values: string[] | null) {
    update({
      valueFilters: { ...query.valueFilters, [key]: values },
    });
  }

  function clearColumn(key: string) {
    const nextSearch = { ...draftFilters, [key]: "" };
    const nextValues = { ...query.valueFilters, [key]: null };
    setDraftFilters(nextSearch);
    update({ filters: nextSearch, valueFilters: nextValues });
  }

  function applyLayout(next: typeof layout) {
    const resolved = resolveColumnLayout(
      columns.map((col) => col.key),
      next,
      locked,
    );
    const visible = new Set(visibleColumnKeys(resolved, locked));
    setStoredLayout(resolved);
    const nextSearch = { ...draftFilters };
    const nextValues = { ...query.valueFilters };
    let filtersChanged = false;
    for (const col of columns) {
      if (visible.has(col.key)) continue;
      if ((nextSearch[col.key] ?? "") !== "") {
        nextSearch[col.key] = "";
        filtersChanged = true;
      }
      if (nextValues[col.key] != null) {
        nextValues[col.key] = null;
        filtersChanged = true;
      }
    }
    const sortHidden = query.sortKey != null && !visible.has(query.sortKey);
    if (filtersChanged || sortHidden) {
      setDraftFilters(nextSearch);
      update({
        filters: nextSearch,
        valueFilters: nextValues,
        sortKey: sortHidden ? null : query.sortKey,
      });
    }
  }

  function toggleSort(key: string) {
    if (query.sortKey === key) {
      update({ sortDir: query.sortDir === "asc" ? "desc" : "asc" });
      return;
    }
    update({ sortKey: key, sortDir: "asc" });
  }

  const processedRows = useMemo(() => {
    if (server) return rows;
    const filtered = rows.filter((row) =>
      shownColumns.every((col) => rowMatchesColumn(col, row, query, false)),
    );
    const col = query.sortKey ? shownColumns.find((item) => item.key === query.sortKey) : null;
    if (!col) return filtered;
    return [...filtered].sort((a, b) => {
      const left = sortKeyValue(col, a);
      const right = sortKeyValue(col, b);
      if (left < right) return query.sortDir === "asc" ? -1 : 1;
      if (left > right) return query.sortDir === "asc" ? 1 : -1;
      return 0;
    });
  }, [server, rows, shownColumns, query]);

  const uniqueValues = useMemo(() => {
    const map = new Map<string, string[]>();
    if (server) {
      for (const col of shownColumns) {
        if (!columnIsFilterable(col, true)) continue;
        map.set(col.key, server.values?.[col.key] ?? []);
      }
      return map;
    }
    for (const col of shownColumns) {
      if (!columnIsFilterable(col, false)) continue;
      const others = rows.filter((row) =>
        shownColumns.every((other) =>
          other.key === col.key ? true : rowMatchesColumn(other, row, query, false),
        ),
      );
      const values = [...new Set(others.map((row) => filterKey(cellText(col, row))))].sort((a, b) => {
        if (a === BLANK_FILTER_VALUE) return 1;
        if (b === BLANK_FILTER_VALUE) return -1;
        return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
      });
      map.set(col.key, values);
    }
    return map;
  }, [server, server?.values, rows, shownColumns, query]);

  const total = server ? server.total : processedRows.length;
  const pageCount = Math.max(1, Math.ceil(total / query.pageSize));
  const page = Math.min(query.page, pageCount);
  const visibleRows = server
    ? processedRows
    : processedRows.slice((page - 1) * query.pageSize, page * query.pageSize);

  function goToPage(next: number) {
    const target = Math.min(Math.max(1, next), pageCount);
    if (server) server.onQueryChange({ ...query, page: target });
    else setLocalQuery({ ...query, page: target });
  }

  const colSpan = shownColumns.length + (actions ? 1 : 0);
  const activeFilters = shownColumns.flatMap((col) => {
    if (!columnIsFilterable(col, Boolean(server))) return [];
    const selected = query.valueFilters[col.key];
    const search = (draftFilters[col.key] ?? "").trim();
    if (selected != null) {
      const shown =
        selected.length === 0
          ? "None"
          : selected
              .map((value) => (value === BLANK_FILTER_VALUE ? BLANK_FILTER_LABEL : value))
              .join(", ");
      return [{ key: col.key, label: col.label, value: shown }];
    }
    if (!search) return [];
    return [{ key: col.key, label: col.label, value: search }];
  });

  return (
    <div className="space-y-3">
      {activeFilters.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {activeFilters.map((item) => (
            <span
              key={item.key}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white py-1 pl-3 pr-1.5"
            >
              <span className="text-text-secondary">{item.label}:</span>
              <span className="max-w-[16rem] truncate font-medium text-neutral-900">{item.value}</span>
              <button
                type="button"
                onClick={() => clearColumn(item.key)}
                aria-label={`Remove ${item.label} filter`}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-text-secondary hover:bg-neutral-100 hover:text-neutral-900"
              >
                ✕
              </button>
            </span>
          ))}
          {activeFilters.length > 1 ? (
            <button
              type="button"
              onClick={() => {
                const clearedSearch: Record<string, string> = {};
                const clearedValues: Record<string, string[] | null> = {};
                setDraftFilters(clearedSearch);
                update({ filters: clearedSearch, valueFilters: clearedValues });
              }}
              className="font-medium text-brand-dark hover:underline"
            >
              Clear all
            </button>
          ) : null}
        </div>
      ) : null}
      {toolbar || columnLayout ? (
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          {toolbar ? <div className="min-w-0 w-full flex-1">{toolbar}</div> : <div className="flex-1" />}
          {columnLayout ? (
            <div className="w-full md:w-auto md:shrink-0">
              <ColumnLayoutMenu
                columns={columns.map((col) => ({ key: col.key, label: col.label }))}
                layout={layout}
                lockedKeys={locked}
                onChange={applyLayout}
                onReset={() => applyLayout(defaultLayout)}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="overflow-hidden rounded-2xl border border-neutral-200 bg-white">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="border-b border-neutral-200 bg-white">
              <tr>
                {shownColumns.map((col) => {
                  const filterable = columnIsFilterable(col, Boolean(server));
                  const sortable = col.sortable ?? true;
                  const active = query.sortKey === col.key;
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={
                        sortable
                          ? active
                            ? query.sortDir === "asc"
                              ? "ascending"
                              : "descending"
                            : "none"
                          : undefined
                      }
                      className="px-4 py-3 text-left align-middle text-sm font-medium text-text-secondary"
                    >
                      <ColumnHeader
                        label={col.label}
                        sort={
                          sortable
                            ? {
                                state: active ? query.sortDir : null,
                                onToggle: () => toggleSort(col.key),
                              }
                            : undefined
                        }
                        filter={
                          filterable
                            ? {
                                mode: server && !server.values ? "search" : "excel",
                                search: draftFilters[col.key] ?? "",
                                selected: query.valueFilters[col.key] ?? null,
                                values: uniqueValues.get(col.key) ?? col.filterOptions?.map((option) => option.value) ?? [],
                                placeholder: col.filterPlaceholder,
                                onSearch: (value) => setSearch(col.key, value),
                                onSelected: (values) => setSelected(col.key, values),
                                onClear: () => clearColumn(col.key),
                              }
                            : undefined
                        }
                      />
                    </th>
                  );
                })}
                {actions && (
                  <th
                    scope="col"
                    className="px-4 py-3 text-right align-middle text-sm font-medium text-text-secondary"
                  >
                    Actions
                  </th>
                )}
              </tr>
            </thead>

            <tbody className="divide-y divide-neutral-100">
              {loading ? (
                <tr>
                  <td colSpan={colSpan}>
                    <CircularLoader />
                  </td>
                </tr>
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={colSpan} className="px-4 py-10 text-center text-sm text-text-secondary">
                    {emptyText}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, idx) => {
                  const rowId = getRowId(row);
                  const isSelected = selectedRowId != null && rowId === selectedRowId;
                  return (
                    <tr
                      key={rowId || idx}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      className={[
                        onRowClick ? "cursor-pointer" : "",
                        isSelected ? "bg-brand-dark/5" : "hover:bg-neutral-50",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      {shownColumns.map((col) => (
                        <td
                          key={col.key}
                          className="px-4 py-4 text-sm text-neutral-800"
                          onClick={(event) => {
                            if (col.key === "zone" || col.key === "site_name") event.stopPropagation();
                          }}
                        >
                          {col.render ? col.render(row[col.key], row) : String(row[col.key] ?? "-")}
                        </td>
                      ))}
                      {actions && (
                        <td
                          className="px-4 py-4 text-right"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {actions(row)}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 text-sm text-neutral-700">
        <div className="flex items-center gap-2">
          <span className="text-text-secondary">Rows per page</span>
          <RowsPerPageMenu
            value={query.pageSize}
            options={PAGE_SIZE_OPTIONS}
            onChange={(pageSize) => update({ pageSize })}
          />
        </div>
        <span className="tabular-nums text-text-secondary">
          {total} {total === 1 ? "entry" : "entries"}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToPage(page - 1)}
            disabled={page <= 1 || loading}
            aria-label="Previous page"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-neutral-800 hover:bg-neutral-100 disabled:pointer-events-none disabled:opacity-30"
          >
            <Chevron direction="left" className="h-5 w-5" />
          </button>
          <span className="min-w-[6.5rem] text-center tabular-nums">
            Page {page} of {pageCount}
          </span>
          <button
            type="button"
            onClick={() => goToPage(page + 1)}
            disabled={page >= pageCount || loading}
            aria-label="Next page"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-neutral-800 hover:bg-neutral-100 disabled:pointer-events-none disabled:opacity-30"
          >
            <Chevron direction="right" className="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
