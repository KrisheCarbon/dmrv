"use client";

import { useEffect, useRef, useState } from "react";
import { deletePyrolysisBatch } from "./actions";

export default function DeleteKilnRunDialog({
  id,
  label,
  onCancel,
  onDeleted,
}: {
  id: string;
  label: string;
  onCancel: () => void;
  onDeleted: (id: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  async function confirmDelete() {
    setDeleting(true);
    setError(null);
    try {
      const result = await deletePyrolysisBatch(id);
      if (result.error) {
        setError(result.error);
        setDeleting(false);
        return;
      }
      onDeleted(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete this kiln run.");
      setDeleting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="delete-kiln-run-title"
      aria-describedby="delete-kiln-run-body"
      onCancel={(event) => {
        event.preventDefault();
        if (!deleting) onCancel();
      }}
      className="m-auto w-full max-w-md rounded-sheet bg-background p-6 text-foreground shadow-xl backdrop:bg-brand-dark/50"
    >
      <h2 id="delete-kiln-run-title" className="text-lg font-semibold text-brand-dark">
        Delete kiln run?
      </h2>
      <p id="delete-kiln-run-body" className="mt-2.5 text-sm">
        <span className="font-medium">{label}</span> will be permanently deleted. This cannot be
        recovered.
      </p>
      {error ? (
        <p role="alert" className="mt-4 rounded-xl bg-status-error-bg px-4 py-2.5 text-sm text-status-error">
          {error}
        </p>
      ) : null}
      <div className="mt-6 flex justify-end gap-2.5">
        <button
          type="button"
          autoFocus
          disabled={deleting}
          onClick={onCancel}
          className="rounded-xl border border-brand-dark px-4 py-2.5 text-sm font-medium text-brand-dark disabled:opacity-60"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={confirmDelete}
          className="rounded-xl bg-status-error px-4 py-2.5 text-sm font-medium text-background disabled:opacity-60"
        >
          {deleting ? "Deleting…" : "OK"}
        </button>
      </div>
    </dialog>
  );
}
