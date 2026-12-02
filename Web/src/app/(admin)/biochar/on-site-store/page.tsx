import { backendFetch } from "@/lib/backendApi";

type StoreRow = {
  id: string;
  batch_label?: string | null;
  stored_at: string;
};

export default async function OnSiteStorePage() {
  let rows: StoreRow[] = [];
  let error = "";
  try {
    rows = await backendFetch<StoreRow[]>("/kiln-custody/stores");
  } catch (err) {
    error = err instanceof Error ? err.message : "Could not load piles.";
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold text-neutral-950">Left on site</h1>
      <p className="text-sm text-neutral-500">
        Biochar from a mobile kiln stays where it was made.
      </p>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <div className="divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
        {rows.length === 0 ? (
          <p className="px-4 py-3 text-sm text-neutral-500">No piles recorded yet.</p>
        ) : (
          rows.map((row) => (
            <div key={row.id} className="px-4 py-3">
              <p className="text-base font-medium text-neutral-950">{row.batch_label || "Pile"}</p>
              <p className="text-sm text-neutral-500">{new Date(row.stored_at).toLocaleString()}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
