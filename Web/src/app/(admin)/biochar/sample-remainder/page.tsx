"use client";

import { useEffect, useState } from "react";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import PageHeader from "@/components/PageHeader";
import { fetchOwnProfile } from "@/lib/awsDataBrowser";
import { uploadOpsFiles } from "@/lib/uploadOpsFiles";
import {
  PRODUCTION_BATCH_SAMPLE_BUCKET,
  PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
  type SampleRemainderStock,
  type UserRole,
} from "@krishecarbon/shared";
import { applySampleRemainder, listSampleRemainders, searchRemainderFarms, weighSampleRemainder } from "./actions";

export default function SampleRemainderPage({ embedded = false }: { embedded?: boolean }) {
  const [role, setRole] = useState<UserRole | null>(null);
  const [rows, setRows] = useState<SampleRemainderStock[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    const result = await listSampleRemainders();
    if (result.error || !result.data) {
      setError(result.error || "Could not load sample remainders.");
      setRows([]);
    } else {
      setRows(result.data);
    }
    setLoading(false);
  }

  useEffect(() => {
    void (async () => {
      const profile = await fetchOwnProfile<{ role?: UserRole }>();
      if (profile?.role) setRole(profile.role);
      await load();
    })();
  }, []);

  const canView = role ? canViewSiteCompositeSample(role) : false;
  const canCollect = role ? canCollectSiteCompositeSample(role) : false;
  const selected = rows.find((row) => `${row.source}:${row.stock_id}` === selectedKey) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        level={embedded ? "section" : "page"}
        title="Sample remainder"
        description="Weigh the biochar left after sampling and apply it to a farmer. This is separate from bag mixing. A site pile waits for the lab report. The retention pile also waits two years."
        action={
          <DownloadExcelButton
            filename="sample-remainder.xlsx"
            sheets={[
              {
                name: "Piles",
                columns: [
                  { label: "Batch", key: "batch" },
                  { label: "Cluster", key: "cluster" },
                  { label: "Site", key: "site" },
                  { label: "Source", key: "source" },
                  { label: "Weighed kg", key: "weighed" },
                  { label: "Applied kg", key: "applied" },
                  { label: "Remaining kg", key: "remaining" },
                  { label: "Can apply", key: "eligible" },
                  { label: "Waiting because", key: "blocked" },
                ],
                rows: rows.map((row) => ({
                  batch: row.batch_code,
                  cluster: row.cluster_name,
                  site: row.site_name,
                  source: row.source.replaceAll("_", " "),
                  weighed: row.weighed_kg,
                  applied: row.applied_kg,
                  remaining: row.remaining_kg,
                  eligible: row.eligible ? "Yes" : "No",
                  blocked: row.blocked_reason,
                })),
              },
              {
                name: "Applications",
                columns: [
                  { label: "Batch", key: "batch" },
                  { label: "Site", key: "site" },
                  { label: "Farmer", key: "farmer" },
                  { label: "Applied", key: "applied" },
                  { label: "Weight kg", key: "weight" },
                  { label: "Notes", key: "notes" },
                ],
                rows: rows.flatMap((row) =>
                  row.applications.map((application) => ({
                    batch: row.batch_code,
                    site: row.site_name,
                    farmer: application.farmer_name,
                    applied: application.applied_on.slice(0, 10),
                    weight: application.weight_kg,
                    notes: application.notes,
                  })),
                ),
              },
            ]}
          />
        }
      />
      {!canView && role ? <p className="text-sm text-status-error">You cannot view sample remainders.</p> : null}
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      {loading ? <p className="text-sm text-text-secondary">Loading piles…</p> : null}
      {selected ? (
        <RemainderDetail
          stock={selected}
          canCollect={canCollect}
          onBack={() => setSelectedKey(null)}
          onChanged={() => void load()}
        />
      ) : (
        <div className="space-y-3">
          {!loading && rows.length === 0 ? (
            <p className="text-sm text-text-secondary">No sampling pile is ready to weigh yet.</p>
          ) : null}
          {rows.map((row) => {
            const key = `${row.source}:${row.stock_id}`;
            const title = row.source === "retention" ? "Retention pile" : row.site_name ?? "Site pile";
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedKey(key)}
                className="flex min-h-12 w-full flex-col items-start gap-1 rounded-2xl border border-border bg-white px-4 py-3 text-left"
              >
                <span className="text-base font-medium text-brand-dark">{title}</span>
                <span className="text-sm text-text-secondary">{row.cluster_name} · {row.batch_code}</span>
                <span className="text-sm text-text-secondary">
                  {row.weighed_kg == null ? "Not weighed" : `${row.remaining_kg} kg left of ${row.weighed_kg} kg`}
                </span>
                <span className="text-xs font-medium text-brand-dark">
                  {row.eligible ? "Ready to apply" : row.blocked_reason}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function RemainderDetail({
  stock,
  canCollect,
  onBack,
  onChanged,
}: {
  stock: SampleRemainderStock;
  canCollect: boolean;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [weight, setWeight] = useState(stock.weighed_kg == null ? "" : String(stock.weighed_kg));
  const [applyKg, setApplyKg] = useState("");
  const [query, setQuery] = useState("");
  const [farmers, setFarmers] = useState<Array<{ id: string; farmer_name: string; village: string | null }>>([]);
  const [farmId, setFarmId] = useState("");
  const [farmerName, setFarmerName] = useState("");
  const [appliedOn, setAppliedOn] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const title = stock.source === "retention" ? "Retention pile" : stock.site_name ?? "Site pile";

  async function weigh() {
    setSaving(true);
    setError("");
    const saved = await weighSampleRemainder({
      source: stock.source,
      stock_id: stock.stock_id,
      weight_kg: Number(weight),
    });
    setSaving(false);
    if (saved.error) {
      setError(saved.error);
      return;
    }
    onChanged();
  }

  async function search(text: string) {
    setQuery(text);
    if (text.trim().length < 2) {
      setFarmers([]);
      return;
    }
    const result = await searchRemainderFarms(text);
    setFarmers(result.data ?? []);
  }

  async function apply() {
    if (!file || !farmId) {
      setError("Choose the farmer and attach a photo.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const position = await readPosition();
      const uploaded = await uploadOpsFiles(
        PRODUCTION_BATCH_SAMPLE_BUCKET,
        "application",
        [file],
        PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES,
      );
      const stored = uploaded[0];
      if (!stored) throw new Error("The photo did not upload.");
      const saved = await applySampleRemainder({
        source: stock.source,
        stock_id: stock.stock_id,
        weight_kg: Number(applyKg),
        farm_id: farmId,
        applied_on: appliedOn,
        latitude: position.latitude,
        longitude: position.longitude,
        notes: notes.trim() || null,
        proof: {
          path: stored.path,
          file_name: stored.file_name,
          content_type: stored.content_type,
          captured_at: new Date().toISOString(),
          latitude: position.latitude,
          longitude: position.longitude,
        },
      });
      if (saved.error) throw new Error(saved.error);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The application could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="min-h-12 text-sm font-medium text-brand-dark">
        All piles
      </button>
      <section className="space-y-2 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-medium text-brand-dark">{title}</h2>
        <p className="text-sm text-text-secondary">{stock.cluster_name} · {stock.batch_code}</p>
        <p className="text-sm text-text-secondary">{stock.eligible ? "Ready to apply" : stock.blocked_reason}</p>
        {stock.applications.map((application) => (
          <p key={application.id} className="text-sm text-text-secondary">
            {application.applied_on}: {application.weight_kg} kg applied to {application.farmer_name}
          </p>
        ))}
      </section>
      {canCollect ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void weigh();
          }}
        >
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Pile weight (kg)</span>
            <input required inputMode="decimal" value={weight} onChange={(event) => setWeight(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
          </label>
          <button type="submit" disabled={saving} className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50">
            {saving ? "Saving…" : "Save weight"}
          </button>
        </form>
      ) : null}
      {canCollect && stock.eligible ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void apply();
          }}
        >
          <h2 className="text-lg font-medium text-brand-dark">Apply to a farmer</h2>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Kilograms to apply</span>
            <input required inputMode="decimal" value={applyKg} onChange={(event) => setApplyKg(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Farmer</span>
            <input value={query} onChange={(event) => void search(event.target.value)} placeholder="Search by name" className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
          </label>
          {farmerName ? <p className="text-sm font-medium text-brand-dark">Selected · {farmerName}</p> : null}
          {farmers.map((farmer) => (
            <button
              key={farmer.id}
              type="button"
              className="block min-h-12 w-full rounded-2xl border border-border bg-white px-4 text-left text-sm"
              onClick={() => {
                setFarmId(farmer.id);
                setFarmerName(farmer.farmer_name);
                setFarmers([]);
              }}
            >
              {farmer.farmer_name}{farmer.village ? ` · ${farmer.village}` : ""}
            </button>
          ))}
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Applied on</span>
            <input required type="date" value={appliedOn} onChange={(event) => setAppliedOn(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Notes</span>
            <input value={notes} onChange={(event) => setNotes(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Application photo</span>
            <input required type="file" accept={PRODUCTION_BATCH_SAMPLE_PHOTO_TYPES.join(",")} className="block min-h-12 w-full text-sm" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </label>
          <button type="submit" disabled={saving} className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50">
            {saving ? "Saving…" : "Save application"}
          </button>
        </form>
      ) : null}
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
    </div>
  );
}

function readPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser has no location. Record the application on the phone."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => reject(new Error("Allow location, or record the application on the phone.")),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
}
