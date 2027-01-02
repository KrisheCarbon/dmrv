"use client";

import { useEffect, useRef, useState } from "react";
import { moveColumn, type ColumnLayout } from "./columnLayout";

interface ColumnLayoutMenuProps {
  columns: Array<{ key: string; label: string }>;
  layout: ColumnLayout;
  lockedKeys: ReadonlySet<string>;
  onChange: (next: ColumnLayout) => void;
  onReset: () => void;
}

export default function ColumnLayoutMenu({
  columns,
  layout,
  lockedKeys,
  onChange,
  onReset,
}: ColumnLayoutMenuProps) {
  const [open, setOpen] = useState(false);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [movedKey, setMovedKey] = useState<string | null>(null);
  const [anchorKey, setAnchorKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const highlightTimer = useRef<number | null>(null);
  const hidden = new Set(layout.hidden);
  const labels = new Map(columns.map((column) => [column.key, column.label]));

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      if (highlightTimer.current != null) window.clearTimeout(highlightTimer.current);
    };
  }, []);

  function flashMove(nextMoved: string, nextAnchor: string | null) {
    setMovedKey(nextMoved);
    setAnchorKey(nextAnchor);
    if (highlightTimer.current != null) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => {
      setMovedKey(null);
      setAnchorKey(null);
    }, 1400);
  }

  function toggle(key: string) {
    if (lockedKeys.has(key)) return;
    const nextHidden = new Set(layout.hidden);
    if (nextHidden.has(key)) nextHidden.delete(key);
    else nextHidden.add(key);
    onChange({ ...layout, hidden: [...nextHidden] });
  }

  function move(key: string, delta: number) {
    const index = layout.order.indexOf(key);
    if (index < 0) return;
    const neighbor = layout.order[index + delta] ?? null;
    onChange({ ...layout, order: moveColumn(layout.order, key, index + delta) });
    flashMove(key, neighbor);
  }

  function rowClass(key: string) {
    if (dropTargetKey === key) {
      return "border border-brand-dark bg-brand-dark/10";
    }
    if (movedKey === key) {
      return "border border-brand-dark bg-brand-dark/10";
    }
    if (anchorKey === key) {
      return "border border-brand-dark/40 bg-brand-dark/5";
    }
    if (draggingKey === key) {
      return "border border-transparent bg-brand-dark/5 opacity-60";
    }
    return "border border-transparent hover:bg-brand-dark/5";
  }

  return (
    <div ref={rootRef} className="relative flex w-full justify-end md:w-auto">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex min-h-12 w-full items-center justify-center whitespace-nowrap rounded-xl border border-brand-dark bg-white px-4 text-sm font-medium text-brand-dark hover:bg-brand-dark/5 md:w-auto"
      >
        Modify columns
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Modify columns"
          className="absolute right-0 z-30 mt-2 w-[min(24rem,calc(100vw-2rem))] rounded-2xl border border-border bg-white p-2 shadow-sm md:p-3"
        >
          <p className="px-1 text-sm text-text-secondary">
            Show, hide, and reorder columns. This stays for your login on this browser.
          </p>
          <ul className="mt-2 max-h-64 overflow-auto md:max-h-80">
            {layout.order.map((key, index) => {
              const locked = lockedKeys.has(key);
              const shown = locked || !hidden.has(key);
              return (
                <li
                  key={key}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", key);
                    event.dataTransfer.effectAllowed = "move";
                    setDraggingKey(key);
                    setDropTargetKey(null);
                  }}
                  onDragEnd={() => {
                    setDraggingKey(null);
                    setDropTargetKey(null);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    if (draggingKey && draggingKey !== key) setDropTargetKey(key);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const dragged = event.dataTransfer.getData("text/plain") || draggingKey;
                    setDraggingKey(null);
                    setDropTargetKey(null);
                    if (!dragged || dragged === key) return;
                    onChange({ ...layout, order: moveColumn(layout.order, dragged, index) });
                    flashMove(dragged, key);
                  }}
                  aria-current={dropTargetKey === key || movedKey === key ? "true" : undefined}
                  className={`flex min-h-12 items-center gap-2 rounded-xl px-1 ${rowClass(key)}`}
                >
                  <span className="cursor-grab px-1 text-text-secondary" aria-hidden>
                    ⋮⋮
                  </span>
                  <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={shown}
                      disabled={locked}
                      onChange={() => toggle(key)}
                      className="h-4 w-4 accent-brand-dark"
                    />
                    <span className="min-w-0 text-sm leading-snug text-neutral-900">
                      {labels.get(key) ?? key}
                      {locked ? " · always shown" : ""}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => move(key, -1)}
                    disabled={index === 0}
                    aria-label={`Move ${labels.get(key) ?? key} up`}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-brand-dark hover:bg-brand-dark/5 disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(key, 1)}
                    disabled={index === layout.order.length - 1}
                    aria-label={`Move ${labels.get(key) ?? key} down`}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-brand-dark hover:bg-brand-dark/5 disabled:opacity-30"
                  >
                    ↓
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={() => {
              onReset();
              setOpen(false);
            }}
            className="mt-2 inline-flex min-h-12 w-full items-center justify-center rounded-xl text-sm font-medium text-brand-dark hover:bg-brand-dark/5"
          >
            Reset to default
          </button>
        </div>
      ) : null}
    </div>
  );
}
