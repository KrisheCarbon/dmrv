"use client";

import { useEffect, useState } from "react";
import DownloadExcelButton from "@/components/DownloadExcelButton";
import PageHeader from "@/components/PageHeader";
import { fetchOwnProfile } from "@/lib/awsDataBrowser";
import { uploadOpsFiles } from "@/lib/uploadOpsFiles";
import {
  PRODUCTION_BATCH_SAMPLE_BUCKET,
  PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES,
  canCollectSiteCompositeSample,
  canViewSiteCompositeSample,
  productionBatchSampleStatusLabel,
  type ProductionBatchSampleDetail,
  type ProductionBatchSampleSummary,
  type UserRole,
} from "@krishecarbon/shared";
import {
  dispatchProductionBatchSample,
  listProductionBatchSamples,
  loadProductionBatchSample,
  uploadProductionBatchReport,
} from "./actions";

export default function ProductionBatchSamplePage() {
  const [role, setRole] = useState<UserRole | null>(null);
  const [rows, setRows] = useState<ProductionBatchSampleSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProductionBatchSampleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    const result = await listProductionBatchSamples();
    if (result.error || !result.data) {
      setError(result.error || "Could not load production batch samples.");
      setRows([]);
    } else {
      setRows(result.data);
    }
    setLoading(false);
  }

  async function open(id: string) {
    setSelectedId(id);
    setDetail(null);
    setError(null);
    const result = await loadProductionBatchSample(id);
    if (result.error || !result.data) {
      setError(result.error || "Could not open this batch.");
      return;
    }
    setDetail(result.data);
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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Production batch sample"
        description="One lab sample for each zone batch. It is ready when every site composite sample in that batch has been collected."
        action={
          <DownloadExcelButton
            filename="production-batch-samples.xlsx"
            sheet="Batch samples"
            columns={[
              { label: "Batch", key: "batch" },
              { label: "Zone", key: "zone" },
              { label: "Feedstock", key: "feedstock" },
              { label: "Started", key: "started" },
              { label: "Ended", key: "ended" },
              { label: "Dry biochar (t)", key: "tonnes" },
              { label: "Closed because", key: "reason" },
              { label: "Sites", key: "sites" },
              { label: "Sites collected", key: "collected" },
              { label: "Status", key: "status" },
              { label: "Sample id", key: "sample" },
              { label: "Sample code", key: "code" },
            ]}
            rows={rows.map((row) => ({
              batch: row.batch_code,
              zone: row.zone_name,
              feedstock: row.feedstock_name,
              started: row.started_on.slice(0, 10),
              ended: row.ended_on.slice(0, 10),
              tonnes: row.dry_biochar_tonnes,
              reason: row.close_reason.replaceAll("_", " "),
              sites: row.site_count,
              collected: row.sites_collected,
              status: productionBatchSampleStatusLabel(row.status),
              sample: row.sample_id,
              code: row.sample_qr_code,
            }))}
          />
        }
      />
      {!canView && role ? (
        <p className="text-sm text-status-error">You cannot view production batch samples.</p>
      ) : null}
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      {loading ? <p className="text-sm text-text-secondary">Loading batches…</p> : null}

      {selectedId && detail ? (
        <BatchDetail
          detail={detail}
          canCollect={canCollect}
          onBack={() => {
            setSelectedId(null);
            setDetail(null);
          }}
          onChanged={() => {
            void load();
            void open(selectedId);
          }}
        />
      ) : (
        <div className="space-y-3">
          {!loading && rows.length === 0 ? (
            <p className="text-sm text-text-secondary">No production batch has closed yet.</p>
          ) : null}
          {rows.map((row) => (
            <button
              key={row.production_batch_id}
              type="button"
              onClick={() => void open(row.production_batch_id)}
              className="flex min-h-12 w-full flex-col items-start gap-1 rounded-2xl border border-border bg-white px-4 py-3 text-left"
            >
              <span className="text-base font-medium text-brand-dark">{row.zone_name}</span>
              <span className="text-sm text-text-secondary">
                {row.feedstock_name} · {row.sites_collected} of {row.site_count} site samples ·{" "}
                {row.dry_biochar_tonnes.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t
              </span>
              <span className="text-sm text-text-secondary">{row.batch_code}</span>
              <span className="text-xs font-medium text-brand-dark">
                {productionBatchSampleStatusLabel(row.status)}
                {row.sample_qr_code ? ` · QR ${row.sample_qr_code}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function BatchDetail({
  detail,
  canCollect,
  onBack,
  onChanged,
}: {
  detail: ProductionBatchSampleDetail;
  canCollect: boolean;
  onBack: () => void;
  onChanged: () => void;
}) {
  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="min-h-12 text-sm font-medium text-brand-dark">
        All batches
      </button>
      <section className="space-y-1 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-medium text-brand-dark">{detail.zone_name}</h2>
        <p className="text-sm text-text-secondary">
          {detail.feedstock_name} · {detail.sites_collected} of {detail.site_count} site samples collected
        </p>
        <p className="text-sm text-text-secondary">{detail.batch_code}</p>
        <p className="text-sm font-medium text-brand-dark">{productionBatchSampleStatusLabel(detail.status)}</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium text-brand-dark">Site composite samples</h2>
        {detail.sites.map((site) => (
          <article key={site.site_key} className="space-y-2 rounded-2xl border border-border bg-white p-4">
            <h3 className="text-base font-medium text-brand-dark">{site.site_name}</h3>
            <p className="text-sm text-text-secondary">
              {site.sample_id
                ? `Collected by ${site.collector_name} · ${site.run_count.toLocaleString("en-IN")} kiln runs`
                : `Not collected · ${site.run_count.toLocaleString("en-IN")} kiln runs`}
            </p>
            {site.photos.map((photo) =>
              photo.signed_url ? (
                <a
                  key={photo.step}
                  href={photo.signed_url}
                  target="_blank"
                  rel="noreferrer"
                  className="block min-h-12 text-sm font-medium text-brand-dark"
                >
                  Open {photo.label} photo
                </a>
              ) : null,
            )}
          </article>
        ))}
      </section>

      {detail.sample ? (
        <section className="space-y-3 rounded-2xl border border-border bg-white p-4">
          <h2 className="text-lg font-medium text-brand-dark">Lab sample</h2>
          <p className="text-sm text-text-secondary">
            QR {detail.sample.sample_qr_code} · collected by {detail.sample.collector_name}
          </p>
          <p className="text-sm text-text-secondary">
            Retention pile stays in storage until {detail.sample.retention_until}.
            {detail.sample.retention_kg != null ? ` Weighed at ${detail.sample.retention_kg} kg.` : " Not weighed yet."}
          </p>
          {detail.sample.photos.map((photo) =>
            photo.signed_url ? (
              <a
                key={photo.step}
                href={photo.signed_url}
                target="_blank"
                rel="noreferrer"
                className="block min-h-12 text-sm font-medium text-brand-dark"
              >
                Open {photo.label} photo
              </a>
            ) : null,
          )}
          {detail.sample.dispatch?.signed_url ? (
            <a href={detail.sample.dispatch.signed_url} target="_blank" rel="noreferrer" className="block min-h-12 text-sm font-medium text-brand-dark">
              Open dispatch proof
            </a>
          ) : canCollect ? (
            <DispatchForm sampleId={detail.sample.id} onSaved={onChanged} />
          ) : (
            <p className="text-sm text-text-secondary">Waiting for the dispatch proof.</p>
          )}
          {detail.sample.report ? (
            <div className="space-y-1">
              <p className="text-sm text-text-secondary">
                {detail.sample.report.lab_name} · analysed {detail.sample.report.analyzed_on} · organic carbon{" "}
                {detail.sample.report.organic_carbon_percent}% · H/Corg {detail.sample.report.hcorg}
                {detail.sample.report.pollutants_tested ? " · pollutants tested" : ""}
              </p>
              {detail.sample.report.signed_url ? (
                <a href={detail.sample.report.signed_url} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center text-sm font-medium text-brand-dark">
                  Open lab report
                </a>
              ) : null}
            </div>
          ) : detail.sample.dispatch && canCollect ? (
            <ReportForm sampleId={detail.sample.id} onSaved={onChanged} />
          ) : (
            <p className="text-sm text-text-secondary">The lab report is attached after the sample is sent.</p>
          )}
        </section>
      ) : (
        <p className="text-sm text-text-secondary">
          {detail.single_site
            ? "When the site sample is collected, scan its QR and store the packet from the phone."
            : "When every site sample is collected, combine them and take the lab packet from the phone."}
        </p>
      )}
    </div>
  );
}

function DispatchForm({ sampleId, onSaved }: { sampleId: string; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!file) {
      setError("Attach the dispatch proof.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const position = await readPosition();
      const uploaded = await uploadOpsFiles(
        PRODUCTION_BATCH_SAMPLE_BUCKET,
        "dispatch",
        [file],
        PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES,
      );
      const stored = uploaded[0];
      if (!stored) throw new Error("The proof did not upload.");
      const saved = await dispatchProductionBatchSample(sampleId, {
        path: stored.path,
        file_name: stored.file_name,
        content_type: stored.content_type,
        captured_at: new Date().toISOString(),
        latitude: position.latitude,
        longitude: position.longitude,
      });
      if (saved.error) throw new Error(saved.error);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The proof could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Dispatch proof</span>
        <span className="block text-sm text-text-secondary">The handover note or the packet leaving for the lab.</span>
        <input
          type="file"
          accept={PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES.join(",")}
          required
          className="block min-h-12 w-full text-sm"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <button type="submit" disabled={saving} className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50">
        {saving ? "Saving…" : "Mark sent to lab"}
      </button>
    </form>
  );
}

function ReportForm({ sampleId, onSaved }: { sampleId: string; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [labName, setLabName] = useState("");
  const [analyzedOn, setAnalyzedOn] = useState("");
  const [carbon, setCarbon] = useState("");
  const [hcorg, setHcorg] = useState("");
  const [pollutants, setPollutants] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!file) {
      setError("Attach the lab report.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const uploaded = await uploadOpsFiles(
        PRODUCTION_BATCH_SAMPLE_BUCKET,
        "report",
        [file],
        PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES,
      );
      const stored = uploaded[0];
      if (!stored) throw new Error("The report did not upload.");
      const saved = await uploadProductionBatchReport(sampleId, {
        path: stored.path,
        file_name: stored.file_name,
        content_type: stored.content_type,
        analyzed_on: analyzedOn,
        organic_carbon_percent: Number(carbon),
        hcorg: Number(hcorg),
        lab_name: labName,
        pollutants_tested: pollutants,
      });
      if (saved.error) throw new Error(saved.error);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The report could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3 className="text-base font-medium text-brand-dark">Upload lab report</h3>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Laboratory</span>
        <input required value={labName} onChange={(event) => setLabName(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Analysed on</span>
        <input required type="date" value={analyzedOn} onChange={(event) => setAnalyzedOn(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Organic carbon (%)</span>
        <input required inputMode="decimal" value={carbon} onChange={(event) => setCarbon(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">H/Corg</span>
        <input required inputMode="decimal" value={hcorg} onChange={(event) => setHcorg(event.target.value)} className="block min-h-12 w-full rounded-xl border border-border px-3 text-base" />
      </label>
      <label className="flex min-h-12 items-center gap-2 text-sm text-brand-dark">
        <input type="checkbox" checked={pollutants} onChange={(event) => setPollutants(event.target.checked)} />
        This report includes the yearly environmental pollutants test
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Report file</span>
        <input
          type="file"
          required
          accept={PRODUCTION_BATCH_SAMPLE_DOCUMENT_TYPES.join(",")}
          className="block min-h-12 w-full text-sm"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <button type="submit" disabled={saving} className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50">
        {saving ? "Saving…" : "Save lab report"}
      </button>
    </form>
  );
}

function readPosition(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser has no location. Attach the proof from the phone."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => reject(new Error("Allow location, or attach the proof from the phone.")),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  });
}
