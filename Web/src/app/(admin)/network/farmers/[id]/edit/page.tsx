"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import FarmForm from "../../../farms/FarmForm";
import { getFarm } from "../../../farms/actions";
import type { FarmDetail } from "@/types";
import { unwrapQuery } from "@/lib/queryResult";

export default function FarmerEditPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<FarmDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    getFarm(id)
      .then((result) => setData(unwrapQuery(result, "Failed to load farmer")))
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load farmer");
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
        <p className="text-sm text-red-600">Could not load farmer: {error}</p>
        <button
          type="button"
          onClick={() => router.push("/network/farmers")}
          className="text-sm text-brand-dark hover:underline"
        >
          Back to farmers
        </button>
      </div>
    );
  }

  if (!data) {
    return <p className="text-sm text-red-600">Farmer not found.</p>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <button
          type="button"
          onClick={() => router.push(`/network/farmers/${data.id}`)}
          className="text-sm font-medium text-neutral-500 transition hover:text-neutral-950"
        >
          ← Back to farmer
        </button>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-950">
          Edit farmer
        </h1>
        <p className="mt-1 text-sm text-neutral-500">{data.farmer_name}</p>
      </div>

      <FarmForm
        mode="edit"
        data={data}
        collectCropDates={false}
        onSuccess={() => router.push(`/network/farmers/${data.id}`)}
        onCancel={() => router.push(`/network/farmers/${data.id}`)}
      />
    </div>
  );
}
