"use client";

import { useRouter } from "next/navigation";
import ZoneForm from "../ZoneForm";

export default function NewZonePage() {
  const router = useRouter();

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div>
        <button
          type="button"
          onClick={() => router.push("/network/zones")}
          className="text-sm font-medium text-neutral-500 transition hover:text-neutral-950"
        >
          ← Back to zones
        </button>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-950">
          Add zone
        </h1>
        <p className="mt-1 text-sm text-neutral-500">
          Register a new zone, assign supervisors, and upload documents.
        </p>
      </div>

      <ZoneForm
        mode="create"
        onCancel={() => router.push("/network/zones")}
      />
    </div>
  );
}
