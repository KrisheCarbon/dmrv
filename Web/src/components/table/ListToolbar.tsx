"use client";

import type { KeyboardEvent } from "react";

export interface ListFilterOption {
  value: string;
  label: string;
  /** Groups this option under a heading, such as a cluster name. */
  group?: string;
}

export interface ListFilterSelect {
  id: string;
  label: string;
  value: string;
  options: ListFilterOption[];
  onChange: (value: string) => void;
}

interface ListToolbarProps {
  searchDraft: string;
  onSearchDraftChange: (value: string) => void;
  searchFilters: string[];
  onAddSearchFilter: (term: string) => void;
  onRemoveSearchFilter: (term: string) => void;
  onClearSearchFilters?: () => void;
  searchPlaceholder?: string;
  filters?: ListFilterSelect[];
  filteredCount?: number;
  totalCount?: number;
  /** Let the search field fill the row, for layouts that put another control beside it. */
  growSearch?: boolean;
}

const selectClassName =
  "min-h-12 rounded-xl border border-border bg-white px-3 py-2 text-sm text-neutral-900 focus:border-brand-dark focus:outline-none focus:ring-1 focus:ring-brand-dark";

function FilterOptions({ options }: { options: ListFilterOption[] }) {
  const ungrouped = options.filter((option) => !option.group);
  const groups: { label: string; options: ListFilterOption[] }[] = [];
  for (const option of options) {
    if (!option.group) continue;
    const existing = groups.find((group) => group.label === option.group);
    if (existing) existing.options.push(option);
    else groups.push({ label: option.group, options: [option] });
  }

  return (
    <>
      {ungrouped.map((option) => (
        <option key={option.value || "all"} value={option.value}>
          {option.label}
        </option>
      ))}
      {groups.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

export default function ListToolbar({
  searchDraft,
  onSearchDraftChange,
  searchFilters,
  onAddSearchFilter,
  onRemoveSearchFilter,
  onClearSearchFilters,
  searchPlaceholder = "Type and press Enter to add a filter…",
  filters = [],
  filteredCount,
  totalCount,
  growSearch = false,
}: ListToolbarProps) {
  const showCount =
    totalCount != null &&
    filteredCount != null &&
    (filteredCount !== totalCount || searchFilters.length > 0);

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      onAddSearchFilter(searchDraft);
      return;
    }

    if (
      event.key === "Backspace" &&
      !searchDraft &&
      searchFilters.length > 0
    ) {
      onRemoveSearchFilter(searchFilters[searchFilters.length - 1]!);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className={`min-w-0 space-y-1.5 ${growSearch ? "w-full sm:flex-1" : "w-full max-w-xl"}`}>
          <div className="flex min-h-12 flex-wrap items-center gap-1.5 rounded-xl border border-border bg-white px-2 py-1.5 focus-within:border-brand-dark focus-within:ring-1 focus-within:ring-brand-dark">
            {searchFilters.map((term) => (
              <span
                key={term}
                className="inline-flex max-w-full items-center gap-1 rounded-xl bg-brand-dark/10 py-0.5 pl-2 pr-1 text-xs font-medium text-brand-dark"
              >
                <span className="truncate">{term}</span>
                <button
                  type="button"
                  onClick={() => onRemoveSearchFilter(term)}
                  className="rounded p-0.5 text-brand-dark/70 hover:bg-brand-dark/10 hover:text-brand-dark"
                  aria-label={`Remove filter "${term}"`}
                >
                  ×
                </button>
              </span>
            ))}

            <input
              type="search"
              placeholder={
                searchFilters.length > 0
                  ? "Add another filter…"
                  : searchPlaceholder
              }
              className="min-w-0 flex-1 border-0 bg-transparent px-1 py-1 text-sm text-neutral-900 placeholder:text-text-secondary focus:outline-none focus:ring-0"
              value={searchDraft}
              onChange={(event) => onSearchDraftChange(event.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
          </div>

          {searchFilters.length > 0 && onClearSearchFilters ? (
            <button
              type="button"
              onClick={onClearSearchFilters}
              className="text-xs font-medium text-text-secondary hover:text-brand-dark"
            >
              Clear search filters
            </button>
          ) : null}
        </div>

        {filters.map((filter) => (
          <label key={filter.id} className="flex w-full items-center gap-2 sm:w-auto">
            <span className="sr-only">{filter.label}</span>
            <select
              aria-label={filter.label}
              className={`${selectClassName} w-full sm:w-auto`}
              value={filter.value}
              onChange={(event) => filter.onChange(event.target.value)}
            >
              <FilterOptions options={filter.options} />
            </select>
          </label>
        ))}
      </div>

      {showCount ? (
        <p className="text-xs text-text-secondary">
          Showing {filteredCount} of {totalCount}
        </p>
      ) : null}
    </div>
  );
}
