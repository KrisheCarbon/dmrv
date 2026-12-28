"use client";

import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";

const listeners = new Set<() => void>();
/** Holds values only when the browser refuses to write to localStorage. */
const memory = new Map<string, string | null>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readRaw(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, raw: string | null) {
  try {
    if (raw == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, raw);
    memory.delete(key);
  } catch {
    memory.set(key, raw);
  }
  listeners.forEach((listener) => listener());
}

function decode<T>(
  raw: string | null,
  fallback: T,
  parse: (value: unknown) => T | undefined,
): T {
  if (raw == null) return fallback;
  try {
    return parse(JSON.parse(raw)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function parseStoredString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Like `useState`, but keeps the value in localStorage under `key` so it
 * survives navigation and reloads. Without a `key` it is plain local state.
 * `fallback` and `parse` should be stable references.
 */
export function usePersistedState<T>(
  key: string | undefined,
  fallback: T,
  parse: (value: unknown) => T | undefined,
): [T, Dispatch<SetStateAction<T>>] {
  const [local, setLocal] = useState<T>(fallback);
  const raw = useSyncExternalStore(
    subscribe,
    () => (key ? readRaw(key) : null),
    () => null,
  );

  const value = useMemo(
    () => (key ? decode(raw, fallback, parse) : local),
    [key, raw, fallback, parse, local],
  );

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (action) => {
      if (!key) {
        setLocal(action);
        return;
      }
      const current = decode(readRaw(key), fallback, parse);
      const next =
        typeof action === "function"
          ? (action as (previous: T) => T)(current)
          : action;
      const serialized = JSON.stringify(next);
      writeRaw(key, serialized === JSON.stringify(fallback) ? null : serialized);
    },
    [key, fallback, parse],
  );

  return [value, setValue];
}
