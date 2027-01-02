"use client";

import { useEffect, useState } from "react";
import PageHeader from "@/components/PageHeader";
import type { SiteCompositeBatchCard } from "@krishecarbon/shared";
import { listSiteCompositeSamples } from "../site-composite-sample/actions";
import FinalSamplePage from "../production-batch-sample/page";
import SampleRemainderPage from "../sample-remainder/page";
import SiteCompositeSamplePage from "../site-composite-sample/page";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatDay(value: string): string {
  const [year, month, day] = value.slice(0, 10).split("-");
  const index = Number(month) - 1;
  if (!year || !day || index < 0 || index > 11) return value;
  return `${Number(day)} ${MONTHS[index]} ${year}`;
}

function siteKey(row: SiteCompositeBatchCard): string {
  return `${row.production_batch_id}:${row.site_key}`;
}

type BatchGroup = {
  id: string;
  code: string;
  cluster: string;
  feedstock: string;
  tonnes: number;
  closeReason: string;
  startedOn: string;
  endedOn: string;
  notice: string;
  sites: SiteCompositeBatchCard[];
};

function groupBatches(rows: SiteCompositeBatchCard[]): BatchGroup[] {
  const groups = new Map<string, BatchGroup>();
  for (const row of rows) {
    const existing = groups.get(row.production_batch_id);
    if (existing) {
      existing.sites.push(row);
      continue;
    }
    groups.set(row.production_batch_id, {
      id: row.production_batch_id,
      code: row.batch_code,
      cluster: row.cluster_name,
      feedstock: row.feedstock_name,
      tonnes: row.dry_biochar_tonnes,
      closeReason: row.close_reason,
      startedOn: row.started_on,
      endedOn: row.ended_on,
      notice: row.supervisor_notice,
      sites: [row],
    });
  }
  return [...groups.values()];
}

type View =
  | { name: "batches" }
  | { name: "batch"; id: string }
  | { name: "site"; id: string; key: string }
  | { name: "final"; id: string }
  | { name: "remainder" };

export default function SamplesPage() {
  const [rows, setRows] = useState<SiteCompositeBatchCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ name: "batches" });

  async function load() {
    setLoading(true);
    setError(null);
    const result = await listSiteCompositeSamples();
    if (result.error || !result.data) {
      setError(result.error || "Could not load production batches.");
      setRows([]);
    } else {
      setRows(result.data);
    }
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  if (view.name === "site") {
    return (
      <SiteCompositeSamplePage
        embedded
        focusKey={view.key}
        onExit={() => setView({ name: "batch", id: view.id })}
      />
    );
  }

  if (view.name === "final") {
    return (
      <FinalSamplePage
        embedded
        focusBatchId={view.id}
        onExit={() => setView({ name: "batch", id: view.id })}
      />
    );
  }

  if (view.name === "remainder") {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setView({ name: "batches" })}
          className="min-h-12 text-sm font-medium text-brand-dark"
        >
          All batches
        </button>
        <SampleRemainderPage embedded />
      </div>
    );
  }

  const batches = groupBatches(rows);
  const openBatch = view.name === "batch" ? batches.find((batch) => batch.id === view.id) ?? null : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sample"
        description="A production batch closes at 200 tonnes and cannot go past 205 tonnes."
      />
      {view.name === "batch" ? (
        <button
          type="button"
          onClick={() => setView({ name: "batches" })}
          className="min-h-12 text-base font-medium text-brand-dark"
        >
          All batches
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setView({ name: "remainder" })}
          className="min-h-12 text-sm font-medium text-brand-dark"
        >
          Sample remainder
        </button>
      )}
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      {loading ? <p className="text-sm text-text-secondary">Loading production batches…</p> : null}

      {openBatch ? (
        <BatchOverview
          batch={openBatch}
          onOpenSite={(key) => setView({ name: "site", id: openBatch.id, key })}
          onCreateFinal={() => setView({ name: "final", id: openBatch.id })}
        />
      ) : view.name === "batches" ? (
        <div className="space-y-3">
          {!loading && batches.length === 0 ? (
            <p className="text-sm text-text-secondary">No production batch has closed yet.</p>
          ) : null}
          {batches.map((batch) => {
            const collected = batch.sites.filter((site) => site.sample).length;
            return (
              <button
                key={batch.id}
                type="button"
                onClick={() => setView({ name: "batch", id: batch.id })}
                className="flex min-h-12 w-full flex-col items-start gap-1 rounded-2xl border border-border bg-white px-4 py-3 text-left"
              >
                <span className="text-lg font-medium text-brand-dark">{batch.code}</span>
                <span className="text-sm text-text-secondary">
                  {batch.cluster} · {batch.feedstock}
                </span>
                <span className="text-sm text-text-secondary">
                  {batch.tonnes.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t · {batch.sites.length}{" "}
                  sites · closed on {batch.closeReason}
                </span>
                <span className="text-sm text-text-secondary">
                  {formatDay(batch.startedOn)} – {formatDay(batch.endedOn)}
                </span>
                <span className="text-xs font-medium text-brand-dark">
                  {collected} of {batch.sites.length} site samples collected
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-text-secondary">This production batch is no longer open.</p>
      )}
    </div>
  );
}

function BatchOverview({
  batch,
  onOpenSite,
  onCreateFinal,
}: {
  batch: BatchGroup;
  onOpenSite: (key: string) => void;
  onCreateFinal: () => void;
}) {
  return (
    <div className="space-y-3">
      <section className="space-y-1 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-medium text-brand-dark">{batch.code}</h2>
        <p className="text-sm text-text-secondary">
          {batch.cluster} · {batch.feedstock}
        </p>
        <p className="text-sm text-text-secondary">
          {batch.tonnes.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t · closed on {batch.closeReason} ·{" "}
          {batch.sites.length} sites
        </p>
        <p className="text-sm text-text-secondary">
          {formatDay(batch.startedOn)} – {formatDay(batch.endedOn)}
        </p>
        <p className="text-base font-medium text-status-warning">{batch.notice}</p>
      </section>
      <h2 className="text-lg font-medium text-brand-dark">Site composite sample</h2>
      {batch.sites.map((site) => (
        <button
          key={siteKey(site)}
          type="button"
          onClick={() => onOpenSite(siteKey(site))}
          className="flex min-h-12 w-full flex-col items-start gap-1 rounded-2xl border border-border bg-white px-4 py-3 text-left"
        >
          <span className="text-lg font-medium text-brand-dark">{site.site_name}</span>
          <span className="text-sm text-text-secondary">
            {site.run_count.toLocaleString("en-IN")} kiln runs
          </span>
          <span className="text-xs font-medium text-brand-dark">
            {site.sample?.sample_qr_code
              ? `QR ${site.sample.sample_qr_code}`
              : site.sample
                ? "Collected, no QR"
                : "Sample not taken"}
          </span>
        </button>
      ))}
      {batch.sites.every((site) => site.sample?.sample_qr_code) ? (
        <button
          type="button"
          onClick={onCreateFinal}
          className="flex min-h-14 w-full items-center justify-center rounded-xl bg-brand-dark px-4 text-base font-medium text-white"
        >
          Create final sample
        </button>
      ) : (
        <p className="text-sm text-text-secondary">
          Store a QR on every site sample before the final sample can be checked.
        </p>
      )}
    </div>
  );
}
