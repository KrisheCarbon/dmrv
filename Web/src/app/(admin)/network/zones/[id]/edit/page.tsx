"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import ZoneForm from "../../ZoneForm";
import { getZone } from "../../actions";
import type { ZoneDetail } from "@/types";
import { unwrapQuery } from "@/lib/queryResult";

export default function ZoneEditPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<ZoneDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;

    getZone(id)
      .then((result) =>
        setData(unwrapQuery(result, "Failed to load zone")),
      )
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load zone");
        setData(null);
      })
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return <p className="text-sm text-neutral-500">Loading...</p>;
  }

  if (error && !data) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-red-600">Could not load zone: {error}</p>
        <button
          type="button"
          onClick={() => router.push("/network/zones")}
          className="text-sm text-brand-dark hover:underline"
        >
          Back to zones
        </button>
      </div>
    );
  }

  if (!data) {
    return <p className="text-sm text-red-600">Zone not found.</p>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <button
          type="button"
          onClick={() => router.push(`/network/zones/${data.id}`)}
          className="text-sm font-medium text-neutral-500 transition hover:text-neutral-950"
        >
          ← Back to zone
        </button>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-950">
          Edit zone
        </h1>
        <p className="mt-1 text-sm text-neutral-500">{data.name}</p>
      </div>

      <ZoneForm
        mode="edit"
        data={data}
        onCancel={() => router.push(`/network/zones/${data.id}`)}
      />
    </div>
  );
}
