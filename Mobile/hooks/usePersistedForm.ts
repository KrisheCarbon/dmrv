import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

const PREFIX = "dmrv_form_draft:";

export function formDraftKey(name: string): string {
  return `${PREFIX}${name}`;
}

export async function clearFormDraft(name: string): Promise<void> {
  await AsyncStorage.removeItem(formDraftKey(name));
}

function mergeDraft<T>(initial: T, parsed: unknown): T {
  if (parsed == null) return initial;
  if (Array.isArray(initial)) {
    return (Array.isArray(parsed) ? parsed : initial) as T;
  }
  if (typeof initial === "object" && initial !== null) {
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return initial;
    }
    return { ...initial, ...(parsed as Record<string, unknown>) } as T;
  }
  return parsed as T;
}

function json(value: unknown): string {
  return JSON.stringify(value);
}

/**
 * Keeps a form's in-progress values on device so Back / leaving the screen
 * does not wipe what the user already entered.
 *
 * A draft is written only after the form differs from its starting value.
 * Opening a blank form, or loading a record the operator has not changed,
 * does not leave a draft. Call `adoptBaseline` after filling the form from
 * a saved record so that load is the starting point, not an edit.
 */
export function usePersistedForm<T>(
  name: string,
  initialValue: T,
  options?: { enabled?: boolean; debounceMs?: number },
): {
  value: T;
  setValue: Dispatch<SetStateAction<T>>;
  hydrated: boolean;
  restoredFromDraft: boolean;
  clearDraft: () => Promise<void>;
  adoptBaseline: (next: T) => void;
} {
  const enabled = options?.enabled ?? true;
  const debounceMs = options?.debounceMs ?? 250;
  const key = formDraftKey(name);
  const initialRef = useRef(initialValue);
  initialRef.current = initialValue;

  const [value, setValue] = useState<T>(initialValue);
  const [hydrated, setHydrated] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);

  const valueRef = useRef(value);
  valueRef.current = value;
  const skipSaveRef = useRef(true);
  const baselineRef = useRef("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHydrated(false);
    skipSaveRef.current = true;

    (async () => {
      if (!enabled) {
        if (!cancelled) {
          setValue(initialRef.current);
          setRestoredFromDraft(false);
          setHydrated(true);
        }
        return;
      }
      try {
        const raw = await AsyncStorage.getItem(key);
        if (cancelled) return;
        const initialJson = json(initialRef.current);
        baselineRef.current = initialJson;
        if (raw) {
          try {
            const merged = mergeDraft(initialRef.current, JSON.parse(raw));
            if (json(merged) === initialJson) {
              await AsyncStorage.removeItem(key);
              setValue(initialRef.current);
              setRestoredFromDraft(false);
            } else {
              setValue(merged);
              setRestoredFromDraft(true);
            }
          } catch {
            setValue(initialRef.current);
            setRestoredFromDraft(false);
          }
        } else {
          setValue(initialRef.current);
          setRestoredFromDraft(false);
        }
      } catch {
        if (!cancelled) {
          setValue(initialRef.current);
          setRestoredFromDraft(false);
        }
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [key, enabled]);

  const flush = useCallback(
    (next: T) => {
      if (!enabled) return;
      const serialized = json(next);
      if (!baselineRef.current || serialized === baselineRef.current) {
        AsyncStorage.removeItem(key).catch(() => {});
        return;
      }
      AsyncStorage.setItem(key, serialized).catch(() => {});
    },
    [enabled, key],
  );

  const adoptBaseline = useCallback(
    (next: T) => {
      baselineRef.current = json(next);
      if (enabled) AsyncStorage.removeItem(key).catch(() => {});
    },
    [enabled, key],
  );

  useEffect(() => {
    if (!hydrated || !enabled) return;
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => flush(value), debounceMs);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [value, hydrated, enabled, flush, debounceMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (skipSaveRef.current || !enabled) return;
      flush(valueRef.current);
    };
  }, [key, enabled, flush]);

  const clearDraft = useCallback(async () => {
    skipSaveRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    await AsyncStorage.removeItem(key);
  }, [key]);

  return { value, setValue, hydrated, restoredFromDraft, clearDraft, adoptBaseline };
}
