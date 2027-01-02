"use client";

import { useEffect, useState } from "react";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import PageHeader from "@/components/PageHeader";
import { fetchOwnProfile } from "@/lib/awsDataBrowser";
import {
  SITE_COMPOSITE_SAMPLE_BUCKET,
  SITE_COMPOSITE_SAMPLE_PHOTO_TYPES,
  SITE_COMPOSITE_SAMPLE_STEPS,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
  readSampleQrCode,
  type SiteCompositeBatchCard,
  type SiteCompositeSampleStep,
  type UserRole,
} from "@krishecarbon/shared";
import { uploadOpsFiles } from "@/lib/uploadOpsFiles";
import { readQrFromImage } from "@/lib/readQrFromImage";
import { createSiteCompositeSample, listSiteCompositeSamples } from "./actions";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDay(value: string): string {
  const [year, month, day] = value.slice(0, 10).split("-");
  const index = Number(month) - 1;
  if (!year || !day || index < 0 || index > 11) return value;
  return `${Number(day)} ${MONTHS[index]} ${year}`;
}

function sampleKey(row: { production_batch_id: string; site_key: string }): string {
  return `${row.production_batch_id}:${row.site_key}`;
}

function formatTonnes(value: number): string {
  return `${value.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t`;
}

export default function SiteCompositeSamplePage({
  embedded = false,
  focusKey = null,
  onExit,
}: {
  embedded?: boolean;
  focusKey?: string | null;
  onExit?: () => void;
}) {
  const [role, setRole] = useState<UserRole | null>(null);
  const [rows, setRows] = useState<SiteCompositeBatchCard[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    const result = await listSiteCompositeSamples();
    if (result.error || !result.data) {
      setError(result.error || "Could not load closed batches.");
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

  useEffect(() => {
    if (focusKey) setSelectedId(focusKey);
  }, [focusKey]);

  const canView = role ? canViewSiteCompositeSample(role) : false;
  const canCollect = role ? canCollectSiteCompositeSample(role) : false;
  const selected = rows.find((row) => sampleKey(row) === selectedId) ?? null;
  const waiting = rows.filter((row) => !row.sample).length;

  return (
    <div className="space-y-6">
      <PageHeader
        level={embedded ? "section" : "page"}
        title="Site composite sample"
        description="Photograph the mixed pile and scan the packet QR to set the sample id."
        action={
          <DownloadExcelButton
            filename="site-composite-samples.xlsx"
            sheet="Site samples"
            columns={[
              { label: "Batch", key: "batch" },
              { label: "Cluster", key: "cluster" },
              { label: "Site", key: "site" },
              { label: "Feedstock", key: "feedstock" },
              { label: "Started", key: "started" },
              { label: "Ended", key: "ended" },
              { label: "Dry biochar (t)", key: "tonnes" },
              { label: "Kiln runs", key: "runs" },
              { label: "Closed because", key: "reason" },
              { label: "Sample taken", key: "taken" },
              { label: "Collected", key: "collected" },
              { label: "Collected by", key: "collector" },
              { label: "Remainder kg", key: "remainder" },
              { label: "QR id", key: "qr" },
              { label: "Photos", key: "photos" },
            ]}
            rows={rows.map((row) => ({
              batch: row.batch_code,
              cluster: row.cluster_name,
              site: row.site_name,
              feedstock: row.feedstock_name,
              started: formatDay(row.started_on),
              ended: formatDay(row.ended_on),
              tonnes: row.dry_biochar_tonnes,
              runs: row.run_count,
              reason: row.close_reason.replaceAll("_", " "),
              taken: row.sample ? "Yes" : "No",
              collected: row.sample ? formatDay(row.sample.collected_at) : null,
              collector: row.sample?.collector_name ?? null,
              remainder: row.sample?.remainder_kg ?? null,
              qr: row.sample?.sample_qr_code ?? null,
              photos: row.sample?.photos.length ?? 0,
            }))}
          />
        }
      />
      {!canView && role ? (
        <p className="text-sm text-status-error">You cannot view site composite samples.</p>
      ) : null}
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      {loading ? <p className="text-sm text-text-secondary">Loading closed batches…</p> : null}

      {selected ? (
        <BatchDetail
          card={selected}
          canCollect={canCollect}
          backLabel={onExit ? "Batch" : "All batches"}
          onBack={() => {
            if (onExit) onExit();
            else setSelectedId(null);
          }}
          onSaved={() => {
            setSelectedId(null);
            void load();
          }}
        />
      ) : (
        <div className="space-y-3">
          {!loading && waiting > 0 ? (
            <p className="text-sm font-medium text-status-warning">
              {waiting === 1 ? "1 site needs a sample" : `${waiting} sites need a sample`}
            </p>
          ) : null}
          {!loading && rows.length === 0 ? (
            <p className="text-sm text-text-secondary">No production batch has closed yet.</p>
          ) : null}
          {rows.map((row) => (
            <button
              key={sampleKey(row)}
              type="button"
              onClick={() => setSelectedId(sampleKey(row))}
              className="flex min-h-12 w-full flex-col items-start gap-1 rounded-2xl border border-border bg-white px-4 py-3 text-left"
            >
              <span className="text-base font-medium text-brand-dark">{row.site_name}</span>
              <span className="text-sm text-text-secondary">
                {row.feedstock_name} · {formatTonnes(row.dry_biochar_tonnes)} ·{" "}
                {row.run_count.toLocaleString("en-IN")} kiln runs · closed on {row.close_reason}
              </span>
              <span className="text-sm text-text-secondary">
                {formatDay(row.started_on)} – {formatDay(row.ended_on)}
              </span>
              <span className="text-xs font-medium text-brand-dark">
                {row.sample?.sample_qr_code
                  ? `QR ${row.sample.sample_qr_code}`
                  : row.sample
                    ? "Collected, no QR"
                    : "Sample not taken"}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function BatchDetail({
  card,
  canCollect,
  backLabel,
  onBack,
  onSaved,
}: {
  card: SiteCompositeBatchCard;
  canCollect: boolean;
  backLabel: string;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [files, setFiles] = useState<Partial<Record<SiteCompositeSampleStep, File>>>({});
  const [qrCode, setQrCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function scanPacket(file: File | undefined) {
    if (!file) return;
    setScanning(true);
    setError("");
    const code = await readQrFromImage(file);
    setScanning(false);
    if (code) setQrCode(code);
    else setError("No QR in that photo. Hold the sticker steady and scan again.");
  }

  async function save() {
    const qr = readSampleQrCode(qrCode);
    if (!qr.ok) {
      setError(qr.error);
      return;
    }
    if (SITE_COMPOSITE_SAMPLE_STEPS.some((step) => !files[step.key])) {
      setError("Add the mixed pile photo and the photo of the QR on the packet.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const position = await readPosition();
      const capturedAt = new Date().toISOString();
      const photos = [];
      for (const step of SITE_COMPOSITE_SAMPLE_STEPS) {
        const file = files[step.key];
        if (!file) continue;
        const uploaded = await uploadOpsFiles(
          SITE_COMPOSITE_SAMPLE_BUCKET,
          step.key,
          [file],
          SITE_COMPOSITE_SAMPLE_PHOTO_TYPES,
        );
        const stored = uploaded[0];
        if (!stored) throw new Error(`The ${step.label} photo did not upload.`);
        photos.push({
          step: step.key,
          path: stored.path,
          file_name: stored.file_name,
          content_type: stored.content_type,
          captured_at: capturedAt,
          latitude: position.latitude,
          longitude: position.longitude,
        });
      }
      const saved = await createSiteCompositeSample({
        production_batch_id: card.production_batch_id,
        cluster_site_id: card.cluster_site_id,
        collected_at: capturedAt,
        latitude: position.latitude,
        longitude: position.longitude,
        sample_qr_code: qr.value,
        photos,
      });
      if (saved.error || !saved.data) {
        throw new Error(saved.error || "The sample could not be saved.");
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The sample could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="min-h-12 text-base font-medium text-brand-dark">
        {backLabel}
      </button>
      <section className="space-y-1 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-medium text-brand-dark">{card.batch_code}</h2>
        <p className="text-sm text-text-secondary">
          {card.site_name} · {card.feedstock_name} · {card.cluster_name}
        </p>
        <p className="text-sm text-text-secondary">
          {formatTonnes(card.dry_biochar_tonnes)} from {card.run_count.toLocaleString("en-IN")} kiln runs.
          Closed on {card.close_reason}, {formatDay(card.ended_on)}.
        </p>
      </section>

      {card.sample ? (
        <div className="space-y-4">
          <p className="text-sm font-medium text-brand-dark">
            Synced · {card.sample.collector_name}
            {card.sample.sample_qr_code ? ` · QR ${card.sample.sample_qr_code}` : ""}
          </p>
          {card.sample.photos.map((photo) => (
            <figure key={photo.step} className="space-y-2">
              <figcaption className="text-sm font-medium text-brand-dark">{photo.label}</figcaption>
              <p className="text-sm text-text-secondary">{photo.detail}</p>
              {photo.signed_url ? (
                <a
                  href={photo.signed_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-12 items-center text-sm font-medium text-brand-dark"
                >
                  Open {photo.label} photo
                </a>
              ) : (
                <p className="text-sm text-text-secondary">Photo unavailable.</p>
              )}
            </figure>
          ))}
        </div>
      ) : canCollect ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <p className="text-sm text-text-secondary">
            Photograph the mixed pile. Scan the QR, then photograph the QR attached on the packet. The scan is stored as the sample id, and the final sample is checked against it.
          </p>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Mixed pile</span>
            <span className="block text-sm text-text-secondary">Photograph the mixed site pile.</span>
            <input
              type="file"
              accept={SITE_COMPOSITE_SAMPLE_PHOTO_TYPES.join(",")}
              required
              className="block min-h-12 w-full text-sm"
              onChange={(event) => {
                const file = event.target.files?.[0];
                setFiles((current) => ({ ...current, pile: file }));
              }}
            />
          </label>
          <div className="space-y-1">
            <p className="text-sm font-medium text-brand-dark">Scan QR</p>
            <p className="text-sm text-text-secondary">The scan is stored as the sample id.</p>
            <label className="inline-flex min-h-12 cursor-pointer items-center rounded-xl border border-brand-dark bg-brand-surface px-4 text-base font-medium text-brand-dark">
              {scanning ? "Reading the QR…" : "Scan QR"}
              <input
                type="file"
                accept={SITE_COMPOSITE_SAMPLE_PHOTO_TYPES.join(",")}
                capture="environment"
                className="sr-only"
                onChange={(event) => {
                  void scanPacket(event.target.files?.[0]);
                }}
              />
            </label>
            {qrCode ? <p className="text-base font-medium text-brand-dark">ID {qrCode}</p> : null}
          </div>
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Photo of QR on the packet</span>
            <span className="block text-sm text-text-secondary">Photograph the QR attached on the packet.</span>
            <input
              type="file"
              accept={SITE_COMPOSITE_SAMPLE_PHOTO_TYPES.join(",")}
              capture="environment"
              required
              className="block min-h-12 w-full text-sm"
              onChange={(event) => {
                const file = event.target.files?.[0];
                setFiles((current) => ({ ...current, packet: file }));
              }}
            />
          </label>
          {error ? <p className="text-sm text-status-error">{error}</p> : null}
          <button
            type="submit"
            disabled={saving}
            className="flex min-h-14 w-full items-center justify-center rounded-xl bg-brand-dark px-4 text-base font-medium text-white disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save sample"}
          </button>
        </form>
      ) : (
        <p className="text-sm text-text-secondary">This batch is waiting for a kiln supervisor to take the sample.</p>
      )}
    </div>
  );
}

function readPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser has no location. Take the sample on the phone."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => reject(new Error("Allow location, or take the sample on the phone.")),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
}
