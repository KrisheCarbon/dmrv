"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

type SortState = "asc" | "desc" | null;

export const BLANK_FILTER_VALUE = "";
export const BLANK_FILTER_LABEL = "(Blanks)";

function SortIcon({ state }: { state: SortState }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="h-4 w-4">
      <path
        d="M6.5 8 10 4.5 13.5 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={state === "desc" ? 0.25 : 1}
      />
      <path
        d="M6.5 12 10 15.5 13.5 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={state === "asc" ? 0.25 : 1}
      />
    </svg>
  );
}

/** Three stacked lines that narrow like a reverse pyramid — the Excel filter mark. */
function FilterIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="h-4 w-4">
      <path d="M3.5 5.5h13" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M6 10h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M8.5 14.5h3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="h-4 w-4">
      <circle cx="9" cy="9" r="5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="m13 13 3.5 3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

const iconButton =
  "relative inline-flex h-8 w-8 items-center justify-center rounded-xl transition hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-dark/30";

export interface ColumnFilterState {
  search: string;
  selected: string[] | null;
}

/**
 * One table heading: the label, then sort and the Excel-style filter mark.
 * The filter panel lists values in the column, with a search box and
 * multi-select checkboxes.
 */
export default function ColumnHeader({
  label,
  sort,
  filter,
}: {
  label: string;
  sort?: { state: SortState; onToggle: () => void };
  filter?: {
    mode: "excel" | "search";
    search: string;
    selected: string[] | null;
    values: string[];
    placeholder?: string;
    onSearch: (value: string) => void;
    onSelected: (values: string[] | null) => void;
    onClear: () => void;
  };
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [draftSearch, setDraftSearch] = useState(filter?.search ?? "");
  const anchorRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const filterActive = Boolean(
    filter && (filter.search.trim() || (filter.selected != null && filter.selected.length > 0)),
  );

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const width = 280;
    setPosition({
      top: rect.bottom + 6,
      left: Math.min(Math.max(8, rect.left - 8), window.innerWidth - width - 8),
    });
    setDraftSearch(filter?.search ?? "");
    inputRef.current?.focus();
  }, [open, filter?.search]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !anchorRef.current?.contains(target)) {
        setOpen(false);
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", () => setOpen(false));
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const visibleValues = useMemo(() => {
    if (!filter) return [];
    const term = draftSearch.trim().toLowerCase();
    if (!term) return filter.values;
    return filter.values.filter((value) => {
      const labelText = value === BLANK_FILTER_VALUE ? BLANK_FILTER_LABEL : value;
      return labelText.toLowerCase().includes(term);
    });
  }, [draftSearch, filter]);

  const selectedSet = useMemo(() => {
    if (!filter) return new Set<string>();
    if (filter.selected == null) return new Set(filter.values);
    return new Set(filter.selected);
  }, [filter]);

  const allVisibleSelected =
    visibleValues.length > 0 && visibleValues.every((value) => selectedSet.has(value));

  function closeAndFocus() {
    setOpen(false);
    anchorRef.current?.focus();
  }

  function applySearch(next: string) {
    setDraftSearch(next);
    filter?.onSearch(next);
  }

  function toggleValue(value: string) {
    if (!filter) return;
    const next = new Set(selectedSet);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    if (next.size === filter.values.length) filter.onSelected(null);
    else filter.onSelected([...next]);
  }

  function toggleSelectAll() {
    if (!filter) return;
    if (allVisibleSelected) {
      const next = new Set(selectedSet);
      for (const value of visibleValues) next.delete(value);
      filter.onSelected([...next]);
      return;
    }
    const next = new Set(selectedSet);
    for (const value of visibleValues) next.add(value);
    if (next.size === filter.values.length) filter.onSelected(null);
    else filter.onSelected([...next]);
  }

  const sortLabel =
    sort?.state === "asc"
      ? `${label}: sorted A to Z. Sort Z to A`
      : sort?.state === "desc"
        ? `${label}: sorted Z to A. Sort A to Z`
        : `Sort by ${label}`;

  return (
    <div className="flex min-w-[8rem] items-center gap-1 whitespace-nowrap">
      <span className={sort?.state || filterActive ? "text-neutral-900" : undefined}>{label}</span>
      {sort || filter ? (
        <span className="ml-0.5 flex items-center text-neutral-400">
          {sort ? (
            <button
              type="button"
              onClick={sort.onToggle}
              aria-label={sortLabel}
              title={sortLabel}
              className={`${iconButton} ${sort.state ? "text-brand-dark" : ""}`}
            >
              <SortIcon state={sort.state} />
            </button>
          ) : null}
          {filter ? (
            <button
              ref={anchorRef}
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-label={`Filter ${label}`}
              aria-expanded={open}
              title={`Filter ${label}`}
              className={`${iconButton} ${filterActive || open ? "text-brand-dark" : ""} ${open ? "bg-neutral-100" : ""}`}
            >
              <FilterIcon />
              {filterActive ? (
                <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-brand-green ring-2 ring-white" />
              ) : null}
            </button>
          ) : null}
        </span>
      ) : null}

      {open && filter && position ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={`Filter ${label}`}
          style={{ position: "fixed", top: position.top, left: position.left, width: 280 }}
          className="z-40 rounded-xl border border-neutral-200 bg-white p-2 text-sm font-normal text-neutral-800 shadow-lg"
        >
          <div className="flex items-center gap-2 rounded-xl border border-neutral-200 px-2.5 focus-within:border-brand-dark">
            <span className="text-neutral-400">
              <SearchIcon />
            </span>
            <input
              ref={inputRef}
              value={draftSearch}
              onChange={(event) => applySearch(event.target.value)}
              placeholder={filter.placeholder || `Search ${label.toLowerCase()}`}
              className="min-h-9 w-full bg-transparent text-sm outline-none"
            />
            {draftSearch ? (
              <button
                type="button"
                onClick={() => {
                  applySearch("");
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="text-text-secondary hover:text-neutral-900"
              >
                ✕
              </button>
            ) : null}
          </div>

          {filter.mode === "excel" ? (
            <div className="mt-2">
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-2 hover:bg-neutral-50">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 accent-brand-dark"
                />
                <span className="font-medium">Select all</span>
              </label>
              <ul className="mt-1 max-h-64 overflow-auto">
                {visibleValues.length === 0 ? (
                  <li className="px-2 py-2 text-sm text-text-secondary">No matching values</li>
                ) : (
                  visibleValues.map((value) => {
                    const shown = value === BLANK_FILTER_VALUE ? BLANK_FILTER_LABEL : value;
                    return (
                      <li key={value || "blank"}>
                        <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-2 hover:bg-neutral-50">
                          <input
                            type="checkbox"
                            checked={selectedSet.has(value)}
                            onChange={() => toggleValue(value)}
                            className="h-4 w-4 accent-brand-dark"
                          />
                          <span className="truncate">{shown}</span>
                        </label>
                      </li>
                    );
                  })
                )}
              </ul>
            </div>
          ) : null}

          <div className="mt-2 flex items-center justify-between gap-2 border-t border-neutral-100 pt-2">
            <button
              type="button"
              onClick={() => {
                setDraftSearch("");
                filter.onClear();
              }}
              className="min-h-10 rounded-xl px-2 text-sm font-medium text-brand-dark hover:underline"
            >
              Clear filter
            </button>
            <button
              type="button"
              onClick={closeAndFocus}
              className="min-h-10 rounded-xl bg-brand-dark px-3 text-sm font-medium text-white hover:bg-brand-dark-hover"
            >
              Done
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
