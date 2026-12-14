"use client";

import { useState, type ChangeEvent } from "react";
import { resolveConsentDates } from "@krishecarbon/shared";
import { createFarmerConsent } from "./actions";
import { uploadFarmerNetworkPhoto } from "@/lib/uploadFarmerNetworkPhotos";

const inputClass =
  "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none focus:border-brand-green focus:ring-2 focus:ring-brand-green/20";
const labelClass = "text-sm font-medium text-neutral-700";

interface ConsentCreateFormProps {
  farmerId: string;
  farms: { id: string; label: string }[];
  onSaved: () => void;
  onCancel: () => void;
}

export default function ConsentCreateForm({
  farmerId,
  farms,
  onSaved,
  onCancel,
}: ConsentCreateFormProps) {
  const [consentDate, setConsentDate] = useState("");
  const [validTo, setValidTo] = useState("");
  const [expiryYears, setExpiryYears] = useState("");
  const [farmIds, setFarmIds] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleFarm(id: string) {
    setFarmIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  async function handleSave() {
    setError(null);
    if (files.length < 1) {
      setError("Upload at least one document photo.");
      return;
    }
    if (files.length > 2) {
      setError("Maximum 2 document photos.");
      return;
    }
    const years = expiryYears.trim() ? Number(expiryYears) : null;
    if (expiryYears.trim() && (!Number.isFinite(years) || (years ?? 0) <= 0)) {
      setError("Expiry years must be a number greater than zero.");
      return;
    }
    const dates = resolveConsentDates({
      signedDate: consentDate,
      expiryDate: validTo,
      expiryYears: years,
    });
    setSaving(true);
    try {
      const id = crypto.randomUUID();
      const photos: string[] = [];
      for (const file of files) {
        photos.push(
          await uploadFarmerNetworkPhoto({ file, folder: `consents/${id}` }),
        );
      }
      await createFarmerConsent({
        id,
        farm_id: farmerId,
        farm_field_ids: farmIds,
        agreement_type: "Farmer consent",
        consent_status: "active",
        consent_date: dates.consentDate,
        valid_to: dates.validTo,
        photos,
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save consent");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-text-secondary">
        This consent is for this farmer. Choose farms only when it covers some of
        them. Leave the dates blank and it lasts one year from the signed date, or
        from today when the signed date is blank.
      </p>
      {farms.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className={labelClass}>Farms</legend>
          <p className="text-sm text-text-secondary">
            None selected means every farm.
          </p>
          <div className="flex flex-wrap gap-2.5">
            {farms.map((farm) => {
              const selected = farmIds.includes(farm.id);
              return (
                <label
                  key={farm.id}
                  className={`inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm ${
                    selected
                      ? "border-brand-dark bg-brand-dark text-white"
                      : "border-neutral-300 bg-white text-neutral-900"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={selected}
                    onChange={() => toggleFarm(farm.id)}
                  />
                  {farm.label}
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="space-y-1.5">
          <label className={labelClass} htmlFor="consent-signed">
            Signed date
          </label>
          <input
            id="consent-signed"
            type="date"
            className={inputClass}
            value={consentDate}
            onChange={(e) => setConsentDate(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <label className={labelClass} htmlFor="consent-expiry">
            Expiry date
          </label>
          <input
            id="consent-expiry"
            type="date"
            className={inputClass}
            value={validTo}
            onChange={(e) => setValidTo(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <label className={labelClass} htmlFor="consent-years">
            Or expiry in years
          </label>
          <input
            id="consent-years"
            type="number"
            min={1}
            inputMode="numeric"
            placeholder="1"
            className={inputClass}
            value={expiryYears}
            onChange={(e) => setExpiryYears(e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <label className={labelClass}>Document photos (1–2)</label>
        <input
          type="file"
          accept="image/*"
          multiple
          onChange={(e: ChangeEvent<HTMLInputElement>) =>
            setFiles(Array.from(e.target.files ?? []).slice(0, 2))
          }
          className="block w-full text-sm"
        />
      </div>
      {error ? (
        <div className="rounded-xl border border-status-error bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {error}
        </div>
      ) : null}
      <div className="flex justify-end gap-2.5">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-14 items-center rounded-xl border border-neutral-200 px-4 text-sm"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex min-h-14 items-center rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save consent"}
        </button>
      </div>
    </div>
  );
}
