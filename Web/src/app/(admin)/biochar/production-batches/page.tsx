"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BULK_DENSITY_MAX_KG_M3,
  BULK_DENSITY_MIN_KG_M3,
  RAINBOW_LAB_BATCH_MONTHS,
  RAINBOW_LAB_BATCH_TONNES,
  RAINBOW_YIELD_RUNS_REQUIRED,
  boundaryPointsToGeojson,
  conservativeDryBulkDensity,
  parseBoundaryGeojson,
  type GeoPoint,
} from "@krishecarbon/shared";
import PageHeader from "@/components/PageHeader";
import OverviewStatCard from "@/components/OverviewStatCard";
import DataTable from "@/components/table/DataTable";
import LocationPicker from "@/components/maps/Locationpicker";
import SiteBoundaryMap from "@/components/maps/SiteBoundaryMap";
import { browserData } from "@/lib/awsDataBrowser";
import type { AffiliationFields, FeedstockDetail, LocationValue, ClusterDetail } from "@/types";
import {
  affiliationFromCluster,
  affiliationToDb,
  affiliationToSelectValue,
  EMPTY_AFFILIATION,
  isAffiliationComplete,
  selectValueToAffiliation,
} from "../../network/clusters/clusterLib";
import { listKontikkis } from "../../network/kontikkis/actions";
import { feedstockOptionLabel } from "../feedstock/feedstockLib";
import { listFeedstocks } from "../feedstock/actions";
import { listClusters } from "../../network/clusters/actions";
import {
  addProductionBatchSite,
  assignProductionBatchKiln,
  createProductionBatch,
  listProductionBatches,
  loadProductionBatch,
  removeProductionBatchKiln,
  saveProductionBatchKilnDensity,
  setProductionBatchFeedstock,
  setProductionBatchModel,
  setProductionBatchPlaces,
  updateProductionBatchSite,
} from "./actions";
import type {
  BatchSite,
  ProductionBatchDetail,
  ProductionBatchKiln,
  ProductionBatchPlace,
  ProductionBatchSummary,
} from "./types";

type Model = "hub" | "mobile" | "both";

const inputClass =
  "min-h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-brand-dark";
const primaryButton =
  "min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50";
const outlineButton =
  "min-h-14 rounded-xl border border-brand-dark bg-white px-4 text-sm font-medium text-brand-dark disabled:opacity-50";
const cardClass = "space-y-4 rounded-2xl border border-border bg-white p-4 sm:p-6";

function fetchPageData() {
  return Promise.all([
    listProductionBatches(),
    listClusters(),
    listFeedstocks().catch(() => [] as FeedstockDetail[]),
  ]);
}

export default function ProductionBatchesPage() {
  const [rows, setRows] = useState<ProductionBatchSummary[]>([]);
  const [clusters, setClusters] = useState<ClusterDetail[]>([]);
  const [feedstocks, setFeedstocks] = useState<FeedstockDetail[]>([]);
  const [view, setView] = useState<"list" | "create" | "detail">("list");
  const [detail, setDetail] = useState<ProductionBatchDetail | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function load() {
    return fetchPageData().then(apply);
  }

  function apply([batches, clusterResult, feedstockRows]: Awaited<ReturnType<typeof fetchPageData>>) {
    if (batches.error || !batches.data) {
      setError(batches.error || "Could not load production batches.");
      setRows([]);
    } else {
      setRows(batches.data);
    }
    setClusters((clusterResult.data ?? []).filter((cluster) => cluster.registry === "rainbow" || cluster.registry === "both"));
    setFeedstocks(feedstockRows);
    setLoading(false);
  }

  async function open(id: string, message: string | null = null) {
    setView("detail");
    setDetail(null);
    setError(null);
    setNotice(message);
    const result = await loadProductionBatch(id);
    if (result.error || !result.data) {
      setError(result.error || "Could not open this production batch.");
      return;
    }
    setDetail(result.data);
  }

  function backToList() {
    setView("list");
    setDetail(null);
    setNotice(null);
    setLoading(true);
    setError(null);
    void load();
  }

  useEffect(() => {
    let ignore = false;
    void fetchPageData().then((data) => {
      if (!ignore) apply(data);
    });
    return () => {
      ignore = true;
    };
  }, []);

  if (view === "create") {
    return (
      <CreateBatch
        clusters={clusters}
        feedstocks={feedstocks}
        onCancel={() => setView("list")}
        onCreated={(id, message) => {
          void load();
          void open(id, message);
        }}
      />
    );
  }

  if (view === "detail") {
    return (
      <div className="space-y-6">
        <button type="button" onClick={backToList} className="min-h-12 text-sm font-medium text-brand-dark">
          ← All batches
        </button>
        {error ? <p className="text-sm text-status-error">{error}</p> : null}
        {!detail && !error ? <p className="text-sm text-text-secondary">Opening the batch…</p> : null}
        {detail ? (
          <BatchDetail
            detail={detail}
            feedstocks={feedstocks}
            notice={notice}
            onChanged={(next) => {
              setDetail(next);
              setNotice(null);
            }}
          />
        ) : null}
      </div>
    );
  }

  const openRows = rows.filter((row) => !row.ended_on);
  const openKilns = openRows.reduce((sum, row) => sum + row.kiln_count, 0);
  const openTonnes = openRows.reduce((sum, row) => sum + row.dry_biochar_tonnes, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Production batches"
        description="A production batch is one cluster and one feedstock. Its hub sites, kontikkis, and density runs are entered on the batch."
        action={
          <button type="button" onClick={() => setView("create")} className={primaryButton}>
            New production batch
          </button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <OverviewStatCard
          label="Open batches"
          value={loading ? "—" : openRows.length}
          hint={`Each closes at ${RAINBOW_LAB_BATCH_TONNES} t or ${RAINBOW_LAB_BATCH_MONTHS} months`}
        />
        <OverviewStatCard label="Closed batches" value={loading ? "—" : rows.length - openRows.length} />
        <OverviewStatCard
          label="Kontikkis on open batches"
          value={loading ? "—" : openKilns}
          hint="Hub and mobile"
        />
        <OverviewStatCard
          label="Dry biochar on open batches"
          value={loading ? "—" : `${formatTonnes(openTonnes)} t`}
          hint="From each kiln's dry bulk density"
        />
      </div>

      {error ? <p className="text-sm text-status-error">{error}</p> : null}

      <DataTable
        persistId="batches"
        loading={loading}
        emptyText="No production batch yet. Use New production batch to start one."
        onRowClick={(row) => void open(String(row.id))}
        columns={[
          { key: "batch_code", label: "Batch" },
          { key: "cluster_name", label: "Cluster" },
          { key: "feedstock_name", label: "Feedstock" },
          { key: "feedstock_class", label: "Woody or other" },
          { key: "biomass_kg", label: "Weighed biomass (kg)" },
          { key: "backtracked_biomass_kg", label: "Backtracked biomass (kg)" },
          { key: "biochar_mass_kg", label: "Biochar (kg)" },
          { key: "model", label: "Operating model" },
          { key: "started_on", label: "Started" },
          { key: "day", label: "Day" },
          { key: "sites", label: "Hub sites" },
          { key: "kilns", label: "Kontikkis" },
          { key: "tonnes", label: "Dry biochar (t)" },
          { key: "status", label: "Status" },
        ]}
        rows={rows.map((row) => ({
          id: row.id,
          batch_code: row.batch_code,
          cluster_name: row.cluster_name,
          feedstock_name: row.feedstock_name || "—",
          feedstock_class:
            row.feedstock_class === "woody" ? "Woody" : row.feedstock_class === "other" ? "Other" : "Not set",
          biomass_kg: formatKg(row.biomass_kg),
          backtracked_biomass_kg: row.yield_ready ? formatKg(row.backtracked_biomass_kg) : "—",
          biochar_mass_kg: formatKg(row.biochar_mass_kg),
          model: row.operation_model ? modelLabel(row.operation_model) : "Not set",
          started_on: formatDate(row.started_on),
          day: row.days,
          sites: hubSiteCount(row),
          kilns: row.kiln_count,
          tonnes: formatTonnes(row.dry_biochar_tonnes),
          status: row.ended_on ? "Closed" : "Open",
        }))}
        actions={(row) => (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              void open(String(row.id));
            }}
            className="min-h-12 text-sm font-medium text-brand-dark hover:underline"
          >
            Open
          </button>
        )}
      />
    </div>
  );
}

type ClusterKiln = { id: string; code: string; name: string; use: "hub" | "mobile" };
type AssignedKiln = { id: string };

const MODEL_OPTIONS: Array<{ value: Model; title: string; detail: string }> = [
  { value: "hub", title: "Hub", detail: "Fixed sites, then a kontikki on each site." },
  { value: "mobile", title: "Mobile", detail: "A mobile line. Climapreneurs in this cluster can run every kontikki." },
  { value: "both", title: "Hub + Mobile", detail: "Hub sites and a mobile line." },
];

type DraftSite = {
  key: string;
  name: string;
  location: LocationValue | null;
  boundary: GeoPoint[];
  managerName: string;
  managerEmail: string;
  managerMobile: string;
  affiliation: AffiliationFields;
  kilns: AssignedKiln[];
};

type SitePatch = Partial<Omit<DraftSite, "key" | "kilns">>;

type RunsDraft = {
  run1: string;
  run2: string;
  run3: string;
  on1: string;
  on2: string;
  on3: string;
  video: string;
};

const EMPTY_RUNS: RunsDraft = { run1: "", run2: "", run3: "", on1: "", on2: "", on3: "", video: "" };

function emptyDraft(): DraftSite {
  return {
    key: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: "",
    location: null,
    boundary: [],
    managerName: "",
    managerEmail: "",
    managerMobile: "",
    affiliation: EMPTY_AFFILIATION,
    kilns: [],
  };
}

function draftStarted(draft: DraftSite): boolean {
  return Boolean(
    draft.name.trim() ||
      draft.location ||
      draft.boundary.length ||
      draft.managerName.trim() ||
      draft.managerEmail.trim() ||
      draft.managerMobile.trim() ||
      draft.kilns.length ||
      isAffiliationComplete(draft.affiliation),
  );
}

function draftProblem(draft: DraftSite): string | null {
  if (!draft.name.trim()) return "Enter the site name.";
  if (!draft.location?.lat || !draft.location.lng) return "Choose the site location.";
  if (draft.boundary.length < 3) return "Draw at least three corners for the site.";
  if (!draft.managerName.trim() || !draft.managerEmail.trim() || !draft.managerMobile.trim()) {
    return "Enter the site manager name, email, and mobile.";
  }
  if (!isAffiliationComplete(draft.affiliation)) return "Choose the site affiliation.";
  return null;
}

function draftPayload(draft: DraftSite) {
  const geojson = boundaryPointsToGeojson(draft.boundary);
  return {
    site_name: draft.name.trim(),
    site_location: draft.location!,
    boundary_geojson: JSON.parse(geojson ?? "null") as unknown,
    site_manager_name: draft.managerName.trim(),
    site_manager_email: draft.managerEmail.trim(),
    site_manager_mobile: draft.managerMobile.trim(),
    ...affiliationToDb(draft.affiliation),
  };
}

function runsStarted(runs: RunsDraft | undefined): boolean {
  return Boolean(runs && Object.values(runs).some((value) => value.trim() !== ""));
}

function runsResult(runs: RunsDraft) {
  const readings = [runs.run1, runs.run2, runs.run3].map((value) =>
    value.trim() === "" ? Number.NaN : Number(value),
  );
  if (readings.some((value) => !Number.isFinite(value))) return null;
  return conservativeDryBulkDensity(readings);
}

function runsProblem(runs: RunsDraft): string | null {
  if (!runsResult(runs)) {
    return `Enter three readings, each between ${BULK_DENSITY_MIN_KG_M3} and ${BULK_DENSITY_MAX_KG_M3} kg/m³.`;
  }
  if (!runs.on1 || !runs.on2 || !runs.on3) return "Enter the date of each run.";
  if (!runs.video.trim()) return "Paste the Google Drive link to the videos.";
  return null;
}

function runsPayload(runs: RunsDraft) {
  return {
    density_run_1_kg_m3: Number(runs.run1),
    density_run_2_kg_m3: Number(runs.run2),
    density_run_3_kg_m3: Number(runs.run3),
    density_run_1_on: runs.on1,
    density_run_2_on: runs.on2,
    density_run_3_on: runs.on3,
    density_video_url: runs.video.trim(),
  };
}

function runsFromKiln(kiln: ProductionBatchKiln): RunsDraft {
  const text = (value: number | null) => (value == null ? "" : String(value));
  return {
    run1: text(kiln.density_run_1_kg_m3),
    run2: text(kiln.density_run_2_kg_m3),
    run3: text(kiln.density_run_3_kg_m3),
    on1: kiln.density_run_1_on ?? "",
    on2: kiln.density_run_2_on ?? "",
    on3: kiln.density_run_3_on ?? "",
    video: kiln.density_video_url ?? "",
  };
}

function CreateBatch({
  clusters,
  feedstocks,
  onCancel,
  onCreated,
}: {
  clusters: ClusterDetail[];
  feedstocks: FeedstockDetail[];
  onCancel: () => void;
  onCreated: (id: string, message: string | null) => void;
}) {
  const [clusterId, setClusterId] = useState("");
  const [feedstockId, setFeedstockId] = useState("");
  const [startedOn, setStartedOn] = useState("");
  const [model, setModel] = useState<"" | Model>("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [kilns, setKilns] = useState<ClusterKiln[]>([]);
  const [drafts, setDrafts] = useState<DraftSite[]>([]);
  const [mobileKilns, setMobileKilns] = useState<AssignedKiln[]>([]);
  const [runs, setRuns] = useState<Record<string, RunsDraft>>({});

  useEffect(() => {
    if (!clusterId) {
      setKilns([]);
      return;
    }
    let ignore = false;
    listKontikkis(clusterId)
      .then((rows) => {
        if (ignore) return;
        setKilns(
          rows.map((kiln) => ({
            id: kiln.id,
            code: kiln.kontikki_code?.trim() || "Kiln",
            name: kiln.kontikki_name?.trim() || "",
            use: kiln.use_model === "mobile" ? "mobile" : "hub",
          })),
        );
      })
      .catch(() => {
        if (!ignore) setKilns([]);
      });
    return () => {
      ignore = true;
    };
  }, [clusterId]);

  const hasHub = model === "hub" || model === "both";
  const hasMobile = model === "mobile" || model === "both";
  const chosenIds = [
    ...drafts.flatMap((draft) => draft.kilns.map((kiln) => kiln.id)),
    ...(hasMobile ? mobileKilns.map((kiln) => kiln.id) : []),
  ];
  const chosen = chosenIds
    .map((id) => kilns.find((kiln) => kiln.id === id))
    .filter((kiln): kiln is ClusterKiln => Boolean(kiln));
  const startedSites = drafts.filter(draftStarted);
  const withRuns = chosen.filter((kiln) => runsStarted(runs[kiln.id]));

  function changeCluster(next: string) {
    setClusterId(next);
    setDrafts((current) => current.map((draft) => ({ ...draft, kilns: [] })));
    setMobileKilns([]);
    setRuns({});
  }

  function changeModel(next: "" | Model) {
    setModel(next);
    if ((next === "hub" || next === "both") && drafts.length === 0) setDrafts([emptyDraft()]);
    if (next !== "hub" && next !== "both") setDrafts([]);
    if (next !== "mobile" && next !== "both") setMobileKilns([]);
  }

  function patchDraft(key: string, patch: Partial<DraftSite>) {
    setDrafts((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  async function save() {
    setError("");
    if (!clusterId || !feedstockId || !startedOn || !model) {
      setError("Choose the cluster, feedstock, operating model, and start date.");
      return;
    }
    const chosenFeedstock = feedstocks.find((item) => item.id === feedstockId);
    if (chosenFeedstock?.feedstock_class !== "woody" && chosenFeedstock?.feedstock_class !== "other") {
      setError("Set woody or other on this feedstock first.");
      return;
    }
    for (const [index, draft] of drafts.entries()) {
      if (!draftStarted(draft)) continue;
      const problem = draftProblem(draft);
      if (problem) {
        setError(`Site ${index + 1}: ${problem}`);
        return;
      }
    }
    for (const kiln of withRuns) {
      const problem = runsProblem(runs[kiln.id]);
      if (problem) {
        setError(`${kiln.code}: ${problem}`);
        return;
      }
    }

    setSaving(true);
    let current: ProductionBatchDetail;
    try {
      current = await createProductionBatch({
        cluster_id: clusterId,
        feedstock_id: feedstockId,
        started_on: startedOn,
        operation_model: model,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The batch could not be created.");
      setSaving(false);
      return;
    }

    try {
      for (const draft of startedSites) {
        const before = new Set(current.places.map((place) => place.id));
        current = await addProductionBatchSite(current.id, draftPayload(draft));
        const place = current.places.find((item) => item.kind === "hub" && !before.has(item.id));
        if (!place) continue;
        for (const kiln of draft.kilns) {
          current = await assignProductionBatchKiln(current.id, place.id, kiln.id);
        }
      }
      if (hasMobile) {
        const place = current.places.find((item) => item.kind === "mobile");
        if (place) {
          for (const kiln of mobileKilns) {
            current = await assignProductionBatchKiln(current.id, place.id, kiln.id);
          }
        }
      }
      for (const kiln of withRuns) {
        const assigned = current.places
          .flatMap((place) => place.kilns)
          .find((item) => item.kontikki_id === kiln.id);
        if (assigned) {
          current = await saveProductionBatchKilnDensity(current.id, assigned.id, runsPayload(runs[kiln.id]));
        }
      }
      onCreated(current.id, null);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "A step did not save.";
      onCreated(current.id, `The batch is saved, but one step did not finish: ${reason} Finish it below.`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <button type="button" onClick={onCancel} className="min-h-12 text-sm font-medium text-brand-dark">
        ← All batches
      </button>
      <PageHeader
        title="New production batch"
        description="Choose the cluster, feedstock, and operating model. Hub sites and mobile kontikkis open underneath the model you pick."
      />
      <form
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <section className={cardClass}>
          <h2 className="text-lg font-medium text-brand-dark">Batch details</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-sm font-medium text-brand-dark">Cluster</span>
              <select required className={inputClass} value={clusterId} onChange={(event) => changeCluster(event.target.value)}>
                <option value="">Select a Rainbow cluster</option>
                {clusters.map((cluster) => (
                  <option key={cluster.id} value={cluster.id}>
                    {cluster.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-brand-dark">Feedstock</span>
              <select
                required
                className={inputClass}
                value={feedstockId}
                onChange={(event) => setFeedstockId(event.target.value)}
              >
                <option value="">Select feedstock</option>
                {feedstocks.map((item) => (
                  <option key={item.id} value={item.id}>
                    {feedstockOptionLabel(item)}
                  </option>
                ))}
              </select>
              {feedstockId ? (
                <p className="text-xs text-text-secondary">
                  {feedstocks.find((item) => item.id === feedstockId)?.feedstock_class === "woody"
                    ? "Woody · mean moisture 20%"
                    : feedstocks.find((item) => item.id === feedstockId)?.feedstock_class === "other"
                      ? "Other · mean moisture 15%"
                      : "Set woody or other on this feedstock first."}
                </p>
              ) : null}
            </label>
            <label className="block space-y-1 md:col-span-2">
              <span className="text-sm font-medium text-brand-dark">Start date</span>
              <input
                required
                type="date"
                className={inputClass}
                value={startedOn}
                onChange={(event) => setStartedOn(event.target.value)}
              />
            </label>
          </div>
          <div className="space-y-2.5">
            <p className="text-sm font-medium text-brand-dark">Operating model</p>
            <ModelChoices value={model} onChange={changeModel} />
          </div>
        </section>

        {hasHub ? (
          <section className={cardClass}>
            <div className="space-y-1">
              <h2 className="text-lg font-medium text-brand-dark">Hub sites</h2>
              <p className="text-sm text-text-secondary">Add a site, then add each kontikki from the list.</p>
            </div>
            {drafts.map((draft, index) => {
              const taken = new Set(
                drafts.filter((item) => item.key !== draft.key).flatMap((item) => item.kilns.map((kiln) => kiln.id)),
              );
              return (
                <div key={draft.key} className="space-y-4 rounded-2xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <h3 className="text-base font-medium text-brand-dark">Site {index + 1}</h3>
                    <button
                      type="button"
                      onClick={() => setDrafts((current) => current.filter((item) => item.key !== draft.key))}
                      className="min-h-12 px-2 text-sm font-medium text-status-error"
                    >
                      Remove site {index + 1}
                    </button>
                  </div>
                  <SiteFields
                    name={draft.name}
                    location={draft.location}
                    boundary={draft.boundary}
                    managerName={draft.managerName}
                    managerEmail={draft.managerEmail}
                    managerMobile={draft.managerMobile}
                    affiliation={draft.affiliation}
                    onChange={(patch) => patchDraft(draft.key, patch)}
                  />
                  <KontikkiAssign
                    kilns={kilns.filter((kiln) => kiln.use === "hub" && !taken.has(kiln.id))}
                    saved={draft.kilns}
                    onChange={(next) => patchDraft(draft.key, { kilns: next })}
                    runs={runs}
                    onRunsChange={(kilnId, next) => setRuns((current) => ({ ...current, [kilnId]: next }))}
                    emptyText={clusterId ? "No hub kontikkis on this cluster yet." : "Choose the cluster to list its kontikkis."}
                  />
                </div>
              );
            })}
            <button
              type="button"
              onClick={() => setDrafts((current) => [...current, emptyDraft()])}
              className={outlineButton}
            >
              {drafts.length === 0 ? "Add a hub site" : "Add another hub site"}
            </button>
          </section>
        ) : null}

        {hasMobile ? (
          <section className={cardClass}>
            <div className="space-y-1">
              <h2 className="text-lg font-medium text-brand-dark">Mobile kontikkis</h2>
              <p className="text-sm text-text-secondary">Add a kontikki. Climapreneurs on clusters in this cluster can run it.</p>
            </div>
            <KontikkiAssign
              kilns={kilns.filter((kiln) => kiln.use === "mobile")}
              saved={mobileKilns}
              onChange={setMobileKilns}
              runs={runs}
              onRunsChange={(kilnId, next) => setRuns((current) => ({ ...current, [kilnId]: next }))}
              emptyText={clusterId ? "No mobile kontikkis on this cluster yet." : "Choose the cluster to list its kontikkis."}
            />
          </section>
        ) : null}

        <section className={cardClass}>
          <p className="text-sm text-brand-dark">
            This batch will be saved with {startedSites.length} hub {startedSites.length === 1 ? "site" : "sites"},{" "}
            {chosen.length} {chosen.length === 1 ? "kontikki" : "kontikkis"}, and density runs for {withRuns.length} of
            them.
          </p>
          {error ? <p className="text-sm text-status-error">{error}</p> : null}
          <div className="flex flex-wrap gap-2.5">
            <button type="submit" disabled={saving} className={primaryButton}>
              {saving ? "Saving…" : "Create production batch"}
            </button>
            <button type="button" disabled={saving} onClick={onCancel} className={outlineButton}>
              Cancel
            </button>
          </div>
        </section>
      </form>
    </div>
  );
}

function BatchDetail({
  detail,
  feedstocks,
  notice,
  onChanged,
}: {
  detail: ProductionBatchDetail;
  feedstocks: FeedstockDetail[];
  notice: string | null;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [feedstockId, setFeedstockId] = useState(detail.feedstock_id ?? "");
  const [attachIds, setAttachIds] = useState<string[]>([]);
  const [placeId, setPlaceId] = useState(detail.places[0]?.id ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setFeedstockId(detail.feedstock_id ?? "");
    setAttachIds([]);
    setPlaceId((current) =>
      detail.places.some((place) => place.id === current) ? current : detail.places[0]?.id ?? "",
    );
  }, [detail]);

  const closed = Boolean(detail.ended_on);
  const hubPlaces = detail.places.filter((place) => place.kind === "hub");
  const allKilns = detail.places.flatMap((place) => place.kilns);
  const hubKilns = hubPlaces.reduce((sum, place) => sum + place.kilns.length, 0);
  const runsDone = allKilns.filter((kiln) => kiln.biochar_bulk_density_kg_m3 != null).length;
  const hasHub = detail.operation_model === "hub" || detail.operation_model === "both";
  const onBatch = new Set(hubPlaces.map((place) => place.cluster_site_id).filter(Boolean) as string[]);
  const otherSites = detail.cluster_sites.filter((site) => !onBatch.has(site.id));
  const selected = detail.places.find((place) => place.id === placeId) ?? null;

  async function run(action: () => Promise<ProductionBatchDetail>, fallback: string) {
    setSaving(true);
    setError("");
    try {
      onChanged(await action());
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className={cardClass}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-brand-dark">{detail.batch_code}</h1>
            <p className="text-sm text-text-secondary">Production batch</p>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${
              closed ? "bg-brand-surface text-brand-dark" : "bg-status-success-bg text-status-success"
            }`}
          >
            {closed ? `Closed on ${formatDate(detail.ended_on!)}` : "Open"}
          </span>
        </div>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Cluster" value={detail.cluster_name} />
          <Fact label="Feedstock" value={detail.feedstock_name || "Not set"} />
          <Fact
            label="Woody or other"
            value={
              detail.feedstock_class === "woody"
                ? "Woody · 20%"
                : detail.feedstock_class === "other"
                  ? "Other · 15%"
                  : "Not set"
            }
          />
          <Fact label="Operating model" value={detail.operation_model ? modelLabel(detail.operation_model) : "Not set"} />
          <Fact label="Start date" value={formatDate(detail.started_on)} />
        </dl>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <OverviewStatCard
          label="Dry biochar"
          value={`${formatTonnes(detail.dry_biochar_tonnes)} t`}
          hint={`Closes at ${RAINBOW_LAB_BATCH_TONNES} t`}
        />
        <OverviewStatCard
          label="Weighed biomass"
          value={`${formatKg(detail.biomass_kg)} kg`}
          hint="Sum of kiln-run biomass"
        />
        <OverviewStatCard
          label="Biochar produced"
          value={`${formatKg(detail.biochar_mass_kg)} kg`}
          hint={`${formatKg(detail.biochar_volume_liters)} L from kiln runs`}
        />
        <OverviewStatCard
          label="Yield ratio"
          value={yieldRatioLabel(detail.yield_ratio)}
          hint={
            (detail.yield_run_count ?? 0) > 0
              ? `Average of ${detail.yield_run_count} kiln run${detail.yield_run_count === 1 ? "" : "s"}`
              : "Need biomass kg and biochar kg on kiln runs"
          }
        />
        <OverviewStatCard
          label="Backtracked biomass"
          value={detail.yield_ready ? `${formatKg(detail.backtracked_biomass_kg)} kg` : "—"}
          hint={
            detail.yield_ready
              ? "Biochar kg ÷ yield ratio"
              : "Set the yield ratio on this feedstock"
          }
        />
        <OverviewStatCard label="Day" value={detail.days} hint={`Closes at ${RAINBOW_LAB_BATCH_MONTHS} months`} />
        <OverviewStatCard
          label="Hub sites"
          value={hubPlaces.length}
          hint={hasHub ? undefined : "A mobile batch has no hub sites"}
        />
        <OverviewStatCard
          label="Kontikkis assigned"
          value={allKilns.length}
          hint={`${hubKilns} hub · ${allKilns.length - hubKilns} mobile`}
        />
        <OverviewStatCard
          label="Density runs saved"
          value={`${runsDone} of ${allKilns.length}`}
          hint="Kontikkis with all three runs"
        />
      </div>

      <section className={cardClass}>
        <h2 className="text-lg font-medium text-brand-dark">Feedstock backtracking</h2>
        <p className="text-sm text-text-secondary">
          Kiln runs record biochar produced. Feedstock quantity is backtracked as biochar kg divided by the yield ratio saved on this feedstock. Rainbow also allows measuring that ratio across at least {RAINBOW_YIELD_RUNS_REQUIRED} representative kiln runs when no feedstock ratio is saved.
        </p>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Yield ratio" value={yieldRatioLabel(detail.yield_ratio)} />
          <Fact
            label="Backtracked biomass"
            value={detail.yield_ready ? `${formatKg(detail.backtracked_biomass_kg)} kg` : "Set yield on feedstock"}
          />
          <Fact label="Biochar produced" value={`${formatKg(detail.biochar_mass_kg)} kg`} />
          <Fact
            label="Measured runs"
            value={`${detail.yield_run_count ?? 0} kiln run${(detail.yield_run_count ?? 0) === 1 ? "" : "s"} with both weights`}
          />
        </dl>
      </section>

      {notice ? (
        <p className="rounded-2xl border border-status-warning bg-status-warning-bg px-4 py-3 text-sm text-status-warning">
          {notice}
        </p>
      ) : null}

      <section className={cardClass}>
        <h2 className="text-lg font-medium text-brand-dark">Batch details</h2>
        <div className="space-y-2.5">
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Feedstock</span>
            <select
              className={inputClass}
              value={feedstockId}
              disabled={closed || saving}
              onChange={(event) => setFeedstockId(event.target.value)}
            >
              <option value="">Select feedstock</option>
              {feedstocks.map((item) => (
                <option key={item.id} value={item.id}>
                  {feedstockOptionLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-text-secondary">Changing it also changes the kiln runs already in this batch.</p>
          <button
            type="button"
            disabled={closed || saving || !feedstockId || feedstockId === detail.feedstock_id}
            onClick={() => void run(() => setProductionBatchFeedstock(detail.id, feedstockId), "The feedstock could not be saved.")}
            className={primaryButton}
          >
            Save feedstock
          </button>
        </div>
        <p className="text-sm text-text-secondary">
          Woody or other comes from the feedstock
          {detail.feedstock_id ? (
            <>
              {" "}
              <Link href={`/biochar/feedstock/${detail.feedstock_id}/edit`} className="font-medium text-brand-dark underline">
                Edit feedstock
              </Link>
            </>
          ) : null}
          . Corn cobs are other.
        </p>
        <div className="space-y-2.5">
          <p className="text-sm font-medium text-brand-dark">Operating model</p>
          <ModelChoices
            value={detail.operation_model ?? ""}
            disabled={closed || saving}
            onChange={(next) => {
              if (next === detail.operation_model) return;
              void run(() => setProductionBatchModel(detail.id, next), "The batch could not be updated.");
            }}
          />
        </div>
      </section>

      {hasHub ? (
        <section className={cardClass}>
          <div className="space-y-1">
            <h2 className="text-lg font-medium text-brand-dark">Hub sites</h2>
            <p className="text-sm text-text-secondary">Each hub site, with its manager, location, and kontikkis.</p>
          </div>
          <DataTable
            persistId="hub-sites"
            emptyText="No hub site on this batch yet."
            onRowClick={(row) => setPlaceId(String(row.id))}
            selectedRowId={placeId}
            columns={[
              { key: "site", label: "Site" },
              { key: "manager", label: "Site manager" },
              { key: "mobile", label: "Mobile" },
              { key: "email", label: "Email" },
              { key: "place", label: "Location" },
              { key: "kilns", label: "Kontikkis" },
              { key: "runs", label: "Density runs saved" },
            ]}
            rows={hubPlaces.map((place) => {
              const site = detail.cluster_sites.find((item) => item.id === place.cluster_site_id) ?? null;
              return {
                id: place.id,
                site: place.site_name,
                manager: site?.site_manager_name?.trim() || "—",
                mobile: site?.site_manager_mobile?.trim() || "—",
                email: site?.site_manager_email?.trim() || "—",
                place: siteLocationLabel(site) || "—",
                kilns: place.kilns.length,
                runs: `${doneCount(place)} of ${place.kilns.length}`,
              };
            })}
            actions={(row) => (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setPlaceId(String(row.id));
                  document.getElementById("batch-kontikkis")?.scrollIntoView({ behavior: "smooth" });
                }}
                className="min-h-12 text-sm font-medium text-brand-dark hover:underline"
              >
                Kontikkis
              </button>
            )}
          />
          {otherSites.length > 0 ? (
            <div className="space-y-2.5 rounded-2xl border border-border p-4">
              <p className="text-sm font-medium text-brand-dark">Other sites on this cluster</p>
              {otherSites.map((site) => (
                <label key={site.id} className="flex min-h-12 items-start gap-3 py-1 text-sm text-brand-dark">
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5"
                    checked={attachIds.includes(site.id)}
                    disabled={closed || saving}
                    onChange={(event) =>
                      setAttachIds((current) =>
                        event.target.checked ? [...current, site.id] : current.filter((id) => id !== site.id),
                      )
                    }
                  />
                  <span>
                    <span className="block font-medium">{site.site_name}</span>
                    <span className="block text-text-secondary">
                      {site.site_manager_name?.trim() || "No site manager"}
                      {siteLocationLabel(site) ? ` · ${siteLocationLabel(site)}` : ""}
                    </span>
                  </span>
                </label>
              ))}
              <button
                type="button"
                disabled={closed || saving || attachIds.length === 0}
                onClick={() =>
                  void run(
                    () => setProductionBatchPlaces(detail.id, [...onBatch, ...attachIds]),
                    "The sites could not be saved.",
                  )
                }
                className={outlineButton}
              >
                Add the selected sites to this batch
              </button>
            </div>
          ) : null}
          <AddSite batchId={detail.id} disabled={closed || saving} onChanged={onChanged} />
        </section>
      ) : null}

      {error ? <p className="text-sm text-status-error">{error}</p> : null}

      <section id="batch-kontikkis" className={cardClass}>
        <div className="space-y-1">
          <h2 className="text-lg font-medium text-brand-dark">Kontikkis and density runs</h2>
          <p className="text-sm text-text-secondary">
            Choose a site, assign its kontikkis, then enter the three density runs for each kontikki.
          </p>
        </div>
        {detail.places.length === 0 ? (
          <p className="text-sm text-text-secondary">
            Add a hub site or set the operating model to Mobile before assigning kontikkis.
          </p>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {detail.places.map((place) => {
              const active = place.id === placeId;
              return (
                <button
                  key={place.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPlaceId(place.id)}
                  className={`min-h-14 rounded-xl border px-4 py-3 text-left ${
                    active ? "border-brand-dark bg-brand-surface" : "border-border bg-white"
                  }`}
                >
                  <span className="block text-base font-medium text-brand-dark">
                    {place.site_name}
                    {active ? " · selected" : ""}
                  </span>
                  <span className="block text-sm text-text-secondary">
                    {place.kind === "mobile" ? "Mobile line" : "Hub site"} · {place.kilns.length}{" "}
                    {place.kilns.length === 1 ? "kontikki" : "kontikkis"} · {doneCount(place)} of {place.kilns.length}{" "}
                    runs saved
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {selected ? (
          <PlacePanel
            key={selected.id}
            detail={detail}
            place={selected}
            closed={closed}
            onChanged={onChanged}
          />
        ) : null}
      </section>
    </div>
  );
}

function PlacePanel({
  detail,
  place,
  closed,
  onChanged,
}: {
  detail: ProductionBatchDetail;
  place: ProductionBatchPlace;
  closed: boolean;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [editing, setEditing] = useState(false);
  const site = detail.cluster_sites.find((item) => item.id === place.cluster_site_id) ?? null;
  const line = place.kind === "mobile" ? "mobile" : "hub";

  return (
    <div className="space-y-4 rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h3 className="text-lg font-medium text-brand-dark">{place.site_name}</h3>
        {site ? (
          <button type="button" onClick={() => setEditing((value) => !value)} className={outlineButton}>
            {editing ? "Close site details" : "Edit site details"}
          </button>
        ) : null}
      </div>
      {site && editing ? (
        <SiteEditor
          batchId={detail.id}
          site={site}
          disabled={closed}
          onChanged={(next) => {
            onChanged(next);
            setEditing(false);
          }}
        />
      ) : null}
      <AssignKiln
        batchId={detail.id}
        placeId={place.id}
        kilns={detail.unassigned_kilns.filter((kiln) => kiln.use_model === line || kiln.use_model == null)}
        disabled={closed}
        onChanged={onChanged}
      />
      {place.kilns.length === 0 ? (
        <p className="text-sm text-text-secondary">No kontikki on {place.site_name} yet.</p>
      ) : (
        place.kilns.map((kiln) => (
          <KilnCard
            key={kiln.id}
            batchId={detail.id}
            kiln={kiln}
            disabled={closed}
            onChanged={onChanged}
          />
        ))
      )}
    </div>
  );
}

function KilnCard({
  batchId,
  kiln,
  disabled,
  onChanged,
}: {
  batchId: string;
  kiln: ProductionBatchKiln;
  disabled: boolean;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const done = kiln.biochar_bulk_density_kg_m3 != null;

  async function remove() {
    const ok = window.confirm(
      `Remove ${kiln.kontikki_code} from this batch? Its density runs on this batch will be deleted.`,
    );
    if (!ok) return;
    setRemoving(true);
    setError("");
    try {
      onChanged(await removeProductionBatchKiln(batchId, kiln.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The kontikki could not be removed.");
      setRemoving(false);
    }
  }

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="space-y-1">
          <h4 className="text-base font-medium text-brand-dark">
            {kiln.kontikki_code}
            {kiln.kontikki_name && kiln.kontikki_name !== kiln.kontikki_code ? ` · ${kiln.kontikki_name}` : ""}
          </h4>
          <p className="text-sm text-text-secondary">Feedstock: {kiln.feedstock_name || "Not set"}</p>
          <p className="text-sm text-text-secondary">
            {kiln.run_count} kiln run{kiln.run_count === 1 ? "" : "s"} · biomass {formatKg(kiln.biomass_kg)} kg · biochar{" "}
            {formatKg(kiln.biochar_mass_kg)} kg · {formatKg(kiln.biochar_volume_liters)} L
          </p>
          <p className={`text-sm font-medium ${done ? "text-status-success" : "text-brand-dark"}`}>
            {done
              ? `✓ Runs saved · density used ${kiln.biochar_bulk_density_kg_m3} kg/m³`
              : "Runs not entered yet"}
          </p>
        </div>
        <button
          type="button"
          disabled={disabled || removing}
          onClick={() => void remove()}
          className="min-h-12 px-2 text-sm font-medium text-status-error disabled:opacity-50"
        >
          {removing ? "Removing…" : `Remove ${kiln.kontikki_code}`}
        </button>
      </div>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <KilnDensity batchId={batchId} kiln={kiln} disabled={disabled} onChanged={onChanged} />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium text-text-secondary">{label}</dt>
      <dd className="text-base font-medium text-brand-dark">{value}</dd>
    </div>
  );
}

function SiteFields({
  name,
  location,
  boundary,
  managerName,
  managerEmail,
  managerMobile,
  affiliation,
  onChange,
}: {
  name: string;
  location: LocationValue | null;
  boundary: GeoPoint[];
  managerName: string;
  managerEmail: string;
  managerMobile: string;
  affiliation: AffiliationFields;
  onChange: (patch: SitePatch) => void;
}) {
  const [partners, setPartners] = useState<Array<{ id: string; org_name: string }>>([]);

  useEffect(() => {
    let ignore = false;
    browserData()
      .then((db) =>
        db.from("partner_organizations").select("id, org_name").is("deleted_at", null).order("org_name"),
      )
      .then(({ data }) => {
        if (!ignore) setPartners(data ?? []);
      })
      .catch(() => {
        if (!ignore) setPartners([]);
      });
    return () => {
      ignore = true;
    };
  }, []);

  return (
    <div className="space-y-4">
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Site name</span>
        <input className={inputClass} value={name} onChange={(event) => onChange({ name: event.target.value })} />
      </label>
      <div className="space-y-1">
        <p className="text-sm font-medium text-brand-dark">Location and boundary</p>
        <LocationPicker value={location} onChange={(next) => onChange({ location: next })} />
      </div>
      <SiteBoundaryMap points={boundary} onChange={(next) => onChange({ boundary: next })} focus={location} />
      <div className="grid gap-4 md:grid-cols-3">
        <label className="block space-y-1">
          <span className="text-sm font-medium text-brand-dark">Site manager name</span>
          <input
            className={inputClass}
            value={managerName}
            onChange={(event) => onChange({ managerName: event.target.value })}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-brand-dark">Site manager email</span>
          <input
            className={inputClass}
            type="email"
            value={managerEmail}
            onChange={(event) => onChange({ managerEmail: event.target.value })}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-brand-dark">Site manager mobile</span>
          <input
            className={inputClass}
            type="tel"
            value={managerMobile}
            onChange={(event) => onChange({ managerMobile: event.target.value })}
          />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Affiliation</span>
        <select
          className={inputClass}
          value={affiliationToSelectValue(affiliation)}
          onChange={(event) => onChange({ affiliation: selectValueToAffiliation(event.target.value) })}
        >
          <option value="">Select affiliation</option>
          <option value="individual">Individual contributor</option>
          <option value="krishe">From Krishe</option>
          {partners.map((partner) => (
            <option key={partner.id} value={partner.id}>
              {partner.org_name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function ModelChoices({
  value,
  disabled = false,
  onChange,
}: {
  value: "" | Model;
  disabled?: boolean;
  onChange: (model: Model) => void;
}) {
  return (
    <div className="grid gap-2.5 sm:grid-cols-3">
      {MODEL_OPTIONS.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            disabled={disabled}
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`min-h-14 rounded-xl border px-4 py-3 text-left disabled:opacity-50 ${
              selected ? "border-brand-dark bg-brand-surface" : "border-border bg-white"
            }`}
          >
            <span className="block text-base font-medium text-brand-dark">{option.title}</span>
            <span className="block text-sm text-text-secondary">{option.detail}</span>
          </button>
        );
      })}
    </div>
  );
}

function kilnLabel(kiln: { code: string; name: string }) {
  return kiln.name && kiln.name !== kiln.code ? `${kiln.code} · ${kiln.name}` : kiln.code;
}

function KontikkiAssign({
  kilns,
  saved,
  onChange,
  runs,
  onRunsChange,
  emptyText,
}: {
  kilns: ClusterKiln[];
  saved: AssignedKiln[];
  onChange: (next: AssignedKiln[]) => void;
  runs: Record<string, RunsDraft>;
  onRunsChange: (kilnId: string, next: RunsDraft) => void;
  emptyText: string;
}) {
  const [open, setOpen] = useState(false);
  const [kontikkiId, setKontikkiId] = useState("");
  const [error, setError] = useState("");
  const savedIds = new Set(saved.map((item) => item.id));
  const available = kilns.filter((kiln) => !savedIds.has(kiln.id));

  function confirm() {
    if (!kontikkiId) {
      setError("Select a kontikki.");
      return;
    }
    onChange([...saved, { id: kontikkiId }]);
    setOpen(false);
    setKontikkiId("");
    setError("");
  }

  return (
    <div className="space-y-2.5">
      <p className="text-sm font-medium text-brand-dark">Kontikkis</p>
      {kilns.length === 0 ? <p className="text-sm text-text-secondary">{emptyText}</p> : null}
      {saved.map((item) => {
        const kiln = kilns.find((row) => row.id === item.id);
        return (
          <div key={item.id} className="space-y-3 rounded-2xl border border-border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="space-y-1">
                <p className="text-base font-medium text-brand-dark">{kiln ? kilnLabel(kiln) : "Kontikki"}</p>
              </div>
              <button
                type="button"
                onClick={() => onChange(saved.filter((row) => row.id !== item.id))}
                className="min-h-12 px-2 text-sm font-medium text-status-error"
              >
                Remove
              </button>
            </div>
            <RunsFields runs={runs[item.id] ?? EMPTY_RUNS} onChange={(next) => onRunsChange(item.id, next)} />
          </div>
        );
      })}
      {open ? (
        <div className="space-y-3 rounded-2xl border border-border bg-brand-surface p-4">
          <label className="block space-y-1">
            <span className="text-sm font-medium text-brand-dark">Kontikki</span>
            <select className={inputClass} value={kontikkiId} onChange={(event) => setKontikkiId(event.target.value)}>
              <option value="">{available.length ? "Select a kontikki" : "No kontikki left to add"}</option>
              {available.map((kiln) => (
                <option key={kiln.id} value={kiln.id}>
                  {kilnLabel(kiln)}
                </option>
              ))}
            </select>
          </label>
          {error ? <p className="text-sm text-status-error">{error}</p> : null}
          <div className="flex flex-wrap gap-2.5">
            <button type="button" onClick={confirm} className={primaryButton}>
              Save kontikki
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setError("");
              }}
              className={outlineButton}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={available.length === 0}
          onClick={() => setOpen(true)}
          className={outlineButton}
        >
          Add kontikki
        </button>
      )}
    </div>
  );
}

function SiteEditor({
  batchId,
  site,
  disabled,
  onChanged,
}: {
  batchId: string;
  site: BatchSite;
  disabled: boolean;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [draft, setDraft] = useState<DraftSite>(() => siteToDraft(site));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setDraft(siteToDraft(site));
  }, [site]);

  async function save() {
    const problem = draftProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      onChanged(await updateProductionBatchSite(batchId, site.id, draftPayload(draft)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The site could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-brand-surface p-4">
      <SiteFields
        name={draft.name}
        location={draft.location}
        boundary={draft.boundary}
        managerName={draft.managerName}
        managerEmail={draft.managerEmail}
        managerMobile={draft.managerMobile}
        affiliation={draft.affiliation}
        onChange={(patch) => setDraft((current) => ({ ...current, ...patch }))}
      />
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <button type="button" disabled={disabled || saving} onClick={() => void save()} className={primaryButton}>
        {saving ? "Saving…" : "Save site"}
      </button>
    </div>
  );
}

function siteToDraft(site: BatchSite): DraftSite {
  const location = site.site_location;
  return {
    key: site.id,
    name: site.site_name,
    location:
      location?.lat != null && location.lng != null
        ? { lat: location.lat, lng: location.lng, place_name: location.place_name }
        : null,
    boundary: parseBoundaryGeojson(
      typeof site.boundary_geojson === "string" ||
        (site.boundary_geojson != null && typeof site.boundary_geojson === "object")
        ? (site.boundary_geojson as string | Record<string, unknown>)
        : null,
    ),
    managerName: site.site_manager_name ?? "",
    managerEmail: site.site_manager_email ?? "",
    managerMobile: site.site_manager_mobile ?? "",
    affiliation: affiliationFromCluster(site),
    kilns: [],
  };
}

function AddSite({
  batchId,
  disabled,
  onChanged,
}: {
  batchId: string;
  disabled: boolean;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [draft, setDraft] = useState<DraftSite | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!draft) return;
    const problem = draftProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      onChanged(await addProductionBatchSite(batchId, draftPayload(draft)));
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The site could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!draft) {
    return (
      <button type="button" disabled={disabled} onClick={() => setDraft(emptyDraft())} className={outlineButton}>
        Add a new site
      </button>
    );
  }

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-brand-surface p-4">
      <h3 className="text-base font-medium text-brand-dark">New site</h3>
      <SiteFields
        name={draft.name}
        location={draft.location}
        boundary={draft.boundary}
        managerName={draft.managerName}
        managerEmail={draft.managerEmail}
        managerMobile={draft.managerMobile}
        affiliation={draft.affiliation}
        onChange={(patch) => setDraft((current) => (current ? { ...current, ...patch } : current))}
      />
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" disabled={saving} onClick={() => void save()} className={primaryButton}>
          {saving ? "Saving…" : "Save site"}
        </button>
        <button type="button" disabled={saving} onClick={() => setDraft(null)} className={outlineButton}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function AssignKiln({
  batchId,
  placeId,
  kilns,
  disabled,
  onChanged,
}: {
  batchId: string;
  placeId: string;
  kilns: ProductionBatchDetail["unassigned_kilns"];
  disabled: boolean;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kontikkiId, setKontikkiId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function assign() {
    if (!kontikkiId) {
      setError("Select a kontikki.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const next = await assignProductionBatchKiln(batchId, placeId, kontikkiId);
      onChanged(next);
      setOpen(false);
      setKontikkiId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The kontikki could not be assigned.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button type="button" disabled={disabled || kilns.length === 0} onClick={() => setOpen(true)} className={outlineButton}>
        {kilns.length === 0 ? "No kontikki left to add" : "Add kontikki"}
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-brand-surface p-4">
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Kontikki</span>
        <select
          className={inputClass}
          value={kontikkiId}
          disabled={disabled || saving}
          onChange={(event) => setKontikkiId(event.target.value)}
        >
          <option value="">{kilns.length ? "Select a kontikki" : "No unassigned kontikki on this cluster"}</option>
          {kilns.map((kiln) => (
            <option key={kiln.id} value={kiln.id}>
              {kiln.kontikki_name && kiln.kontikki_name !== kiln.kontikki_code
                ? `${kiln.kontikki_code} · ${kiln.kontikki_name}`
                : kiln.kontikki_code}
            </option>
          ))}
        </select>
      </label>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" disabled={disabled || saving} onClick={() => void assign()} className={primaryButton}>
          {saving ? "Saving…" : "Save kontikki"}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setOpen(false);
            setError("");
          }}
          className={outlineButton}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function RunsFields({
  runs,
  disabled = false,
  onChange,
}: {
  runs: RunsDraft;
  disabled?: boolean;
  onChange: (next: RunsDraft) => void;
}) {
  const result = runsResult(runs);
  const rows = [
    ["run1", "on1", "Run 1 (kg/m³)", "Run 1 date"],
    ["run2", "on2", "Run 2 (kg/m³)", "Run 2 date"],
    ["run3", "on3", "Run 3 (kg/m³)", "Run 3 date"],
  ] as const;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {rows.map(([valueKey, dateKey, valueLabel, dateLabel]) => (
          <div key={valueKey} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-sm font-medium text-brand-dark">{valueLabel}</span>
              <input
                type="number"
                min={BULK_DENSITY_MIN_KG_M3}
                max={BULK_DENSITY_MAX_KG_M3}
                step="0.01"
                className={inputClass}
                value={runs[valueKey]}
                disabled={disabled}
                onChange={(event) => onChange({ ...runs, [valueKey]: event.target.value })}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-brand-dark">{dateLabel}</span>
              <input
                type="date"
                className={inputClass}
                value={runs[dateKey]}
                disabled={disabled}
                onChange={(event) => onChange({ ...runs, [dateKey]: event.target.value })}
              />
            </label>
          </div>
        ))}
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Videos of the three runs (Google Drive)</span>
        <input
          type="url"
          className={inputClass}
          value={runs.video}
          disabled={disabled}
          placeholder="https://drive.google.com/..."
          onChange={(event) => onChange({ ...runs, video: event.target.value })}
        />
      </label>
      {result ? (
        <p className="rounded-xl bg-brand-surface px-3 py-2.5 text-sm text-brand-dark">
          Dry bulk density used: {result.density} kg/m³. That is the mean {result.mean} minus one standard deviation{" "}
          {result.standardDeviation}.
        </p>
      ) : null}
    </div>
  );
}

function KilnDensity({
  batchId,
  kiln,
  disabled,
  onChanged,
}: {
  batchId: string;
  kiln: ProductionBatchKiln;
  disabled: boolean;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [runs, setRuns] = useState<RunsDraft>(() => runsFromKiln(kiln));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    const problem = runsProblem(runs);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError("");
    try {
      onChanged(await saveProductionBatchKilnDensity(batchId, kiln.id, runsPayload(runs)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The density could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <RunsFields runs={runs} disabled={disabled} onChange={setRuns} />
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <button type="button" disabled={disabled || saving} onClick={() => void save()} className={primaryButton}>
        {saving ? "Saving…" : "Save density runs"}
      </button>
    </div>
  );
}

function doneCount(place: ProductionBatchPlace): number {
  return place.kilns.filter((kiln) => kiln.biochar_bulk_density_kg_m3 != null).length;
}

function hubSiteCount(row: ProductionBatchSummary): number {
  const mobilePlace = row.operation_model === "mobile" || row.operation_model === "both" ? 1 : 0;
  return Math.max(0, row.place_count - mobilePlace);
}

function siteLocationLabel(site: BatchSite | undefined | null): string {
  const location = site?.site_location;
  if (!location) return "";
  const name = location.place_name?.trim() || location.address?.trim();
  if (name) return name;
  if (location.lat != null && location.lng != null) {
    return `${Number(location.lat).toFixed(5)}, ${Number(location.lng).toFixed(5)}`;
  }
  return "";
}

function formatTonnes(value: number): string {
  return value.toLocaleString("en-IN", { maximumFractionDigits: 1 });
}

function formatKg(value: number | null | undefined): string {
  return Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: 1 });
}

function yieldRatioLabel(ratio: number | null | undefined): string {
  const value = Number(ratio);
  if (!(value > 0)) return "—";
  return `${(value * 100).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
}

function formatDate(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function modelLabel(model: Model): string {
  if (model === "hub") return "Hub";
  if (model === "mobile") return "Mobile";
  return "Hub + Mobile";
}
