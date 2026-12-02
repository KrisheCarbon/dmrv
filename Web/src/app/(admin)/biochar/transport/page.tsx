import { backendFetch } from "@/lib/backendApi";

type Trip = {
  id: string;
  destination: string;
  departed_at: string;
  bag_transport_items?: Array<{ qr_code: string; weight_kg: number }>;
};

export default async function TransportPage() {
  let rows: Trip[] = [];
  let error = "";
  try {
    rows = await backendFetch<Trip[]>("/kiln-custody/transports");
  } catch (err) {
    error = err instanceof Error ? err.message : "Could not load trips.";
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold text-neutral-950">Transport</h1>
      <p className="text-sm text-neutral-500">
        Bags packed at a hub kiln, and the trip that took them out.
      </p>
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <div className="divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
        {rows.length === 0 ? (
          <p className="px-4 py-3 text-sm text-neutral-500">No trips recorded yet.</p>
        ) : (
          rows.map((row) => (
            <div key={row.id} className="px-4 py-3">
              <p className="text-base font-medium text-neutral-950">{row.destination}</p>
              <p className="text-sm text-neutral-500">
                {new Date(row.departed_at).toLocaleString()}
                {" · "}
                {(row.bag_transport_items ?? [])
                  .map((item) => `${item.qr_code} (${item.weight_kg} kg)`)
                  .join(", ") || "No bags"}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
