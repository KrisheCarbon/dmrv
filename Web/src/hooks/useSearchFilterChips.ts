"use client";

import { useCallback, useState } from "react";
import { normalizeSearchQuery } from "@/lib/listFilters";
import { usePersistedState } from "./usePersistedState";

const NO_FILTERS: string[] = [];

function parseStoredFilters(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  return value.filter((term): term is string => {
    if (typeof term !== "string") return false;
    const normalized = normalizeSearchQuery(term);
    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

/** Pass `storageKey` to keep the added search filters until the user removes them. */
export function useSearchFilterChips(storageKey?: string) {
  const [searchDraft, setSearchDraft] = useState("");
  const [searchFilters, setSearchFilters] = usePersistedState(
    storageKey,
    NO_FILTERS,
    parseStoredFilters,
  );

  const addSearchFilter = useCallback((raw: string) => {
    const term = raw.trim();
    if (!term) return;

    setSearchFilters((current) => {
      const normalized = normalizeSearchQuery(term);
      if (current.some((filter) => normalizeSearchQuery(filter) === normalized)) {
        return current;
      }
      return [...current, term];
    });
    setSearchDraft("");
  }, [setSearchFilters]);

  const removeSearchFilter = useCallback((term: string) => {
    setSearchFilters((current) => current.filter((filter) => filter !== term));
  }, [setSearchFilters]);

  const clearSearchFilters = useCallback(() => {
    setSearchFilters(NO_FILTERS);
    setSearchDraft("");
  }, [setSearchFilters]);

  return {
    searchDraft,
    setSearchDraft,
    searchFilters,
    addSearchFilter,
    removeSearchFilter,
    clearSearchFilters,
  };
}
