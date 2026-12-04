"use client";

import { useEffect, useState } from "react";
import { boundaryPointsToGeojson, type GeoPoint } from "@krishecarbon/shared";
import PageHeader from "@/components/PageHeader";
import LocationPicker from "@/components/maps/Locationpicker";
import SiteBoundaryMap from "@/components/maps/SiteBoundaryMap";
import { browserData } from "@/lib/awsDataBrowser";
import type { LocationValue } from "@/types";
import {
  affiliationToDb,
  affiliationToSelectValue,
  EMPTY_AFFILIATION,
  isAffiliationComplete,
  selectValueToAffiliation,
} from "../../network/zones/zoneLib";
import type { AffiliationFields } from "@/types";
import { listFeedstocks } from "../feedstock/actions";
import { listZones } from "../../network/zones/actions";
import type { FeedstockDetail, ZoneDetail } from "@/types";
import {
  addProductionBatchSite,
  assignProductionBatchKiln,
  createProductionBatch,
  listProductionBatches,
  loadProductionBatch,
  saveProductionBatchKilnDensity,
  setProductionBatchModel,
  setProductionBatchPlaces,
} from "./actions";
import type { ProductionBatchDetail, ProductionBatchKiln, ProductionBatchSummary } from "./types";

const inputClass =
  "min-h-12 w-full rounded-xl border border-border bg-white px-3 text-base text-brand-dark";

export default function ProductionBatchesPage() {
  const [rows, setRows] = useState<ProductionBatchSummary[]>([]);
  const [zones, setZones] = useState<ZoneDetail[]>([]);
  const [feedstocks, setFeedstocks] = useState<FeedstockDetail[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProductionBatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    const [batches, zoneResult, feedstockRows] = await Promise.all([
      listProductionBatches(),
      listZones(),
      listFeedstocks().catch(() => [] as FeedstockDetail[]),
    ]);
    if (batches.error || !batches.data) {
      setError(batches.error || "Could not load production batches.");
      setRows([]);
    } else {
      setRows(batches.data);
    }
    setZones((zoneResult.data ?? []).filter((zone) => zone.registry === "rainbow" || zone.registry === "both"));
    setFeedstocks(feedstockRows);
    setLoading(false);
  }

  async function open(id: string) {
    setSelectedId(id);
    setDetail(null);
    setError(null);
    const result = await loadProductionBatch(id);
    if (result.error || !result.data) {
      setError(result.error || "Could not open this production batch.");
      return;
    }
    setDetail(result.data);
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Production batches"
        description="Create the batch first. Hub, mobile, sites, and kilns are added on the batch. A kiln shows only that batch’s feedstock."
      />
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      {selectedId && detail ? (
        <BatchDetail
          detail={detail}
          onBack={() => {
            setSelectedId(null);
            setDetail(null);
            void load();
          }}
          onChanged={(next) => {
            setDetail(next);
            void load();
          }}
        />
      ) : (
        <>
          <CreateBatch
            zones={zones}
            feedstocks={feedstocks}
            onCreated={(id) => {
              void load();
              void open(id);
            }}
          />
          {loading ? <p className="text-sm text-text-secondary">Loading batches…</p> : null}
          {!loading && rows.length === 0 ? (
            <p className="text-sm text-text-secondary">No production batch has been created yet.</p>
          ) : null}
          <div className="space-y-3">
            {rows.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => void open(row.id)}
                className="flex min-h-12 w-full flex-col items-start gap-1 rounded-2xl border border-border bg-white px-4 py-3 text-left"
              >
                <span className="text-base font-medium text-brand-dark">{row.zone_name}</span>
                <span className="text-sm text-text-secondary">
                  {row.feedstock_name} · day {row.days} ·{" "}
                  {row.dry_biochar_tonnes.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t ·{" "}
                  {row.kiln_count} kilns
                </span>
                <span className="text-sm text-text-secondary">{row.batch_code}</span>
                <span className="text-xs font-medium text-brand-dark">
                  {row.ended_on ? "Closed" : "Open"}
                  {row.operation_model ? ` · ${modelLabel(row.operation_model)}` : ""}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function CreateBatch({
  zones,
  feedstocks,
  onCreated,
}: {
  zones: ZoneDetail[];
  feedstocks: FeedstockDetail[];
  onCreated: (id: string) => void;
}) {
  const [zoneId, setZoneId] = useState("");
  const [feedstockId, setFeedstockId] = useState("");
  const [startedOn, setStartedOn] = useState("");
  const [model, setModel] = useState<"" | "hub" | "mobile" | "both">("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const choices = feedstocks.filter((item) => item.zone_id === zoneId);

  async function save() {
    setSaving(true);
    setError("");
    try {
      if (model !== "hub" && model !== "mobile" && model !== "both") {
        throw new Error("Choose hub, mobile, or hub and mobile.");
      }
      const created = await createProductionBatch({
        zone_id: zoneId,
        feedstock_id: feedstockId,
        started_on: startedOn,
        operation_model: model,
      });
      onCreated(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The batch could not be created.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-4 rounded-2xl border border-border bg-white p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h2 className="text-lg font-medium text-brand-dark">New production batch</h2>
      <p className="text-sm text-text-secondary">
        Every batch has a start date, a feedstock, and an operating model. Sites and kontikkis are added after it exists.
      </p>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Zone</span>
        <select
          required
          className={inputClass}
          value={zoneId}
          onChange={(event) => {
            setZoneId(event.target.value);
            setFeedstockId("");
          }}
        >
          <option value="">Select a Rainbow zone</option>
          {zones.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.name}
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
          disabled={!zoneId}
          onChange={(event) => setFeedstockId(event.target.value)}
        >
          <option value="">{zoneId ? "Select feedstock" : "Choose the zone first"}</option>
          {choices.map((item) => (
            <option key={item.id} value={item.id}>
              {item.biomass_type}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Operating model</span>
        <select
          required
          className={inputClass}
          value={model}
          onChange={(event) => setModel(event.target.value as "" | "hub" | "mobile" | "both")}
        >
          <option value="">Select hub, mobile, or both</option>
          <option value="hub">Hub</option>
          <option value="mobile">Mobile</option>
          <option value="both">Hub and mobile</option>
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Start date</span>
        <input
          required
          type="date"
          className={inputClass}
          value={startedOn}
          onChange={(event) => setStartedOn(event.target.value)}
        />
      </label>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <button
        type="submit"
        disabled={saving}
        className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50"
      >
        {saving ? "Creating…" : "Create production batch"}
      </button>
    </form>
  );
}

function BatchDetail({
  detail,
  onBack,
  onChanged,
}: {
  detail: ProductionBatchDetail;
  onBack: () => void;
  onChanged: (next: ProductionBatchDetail) => void;
}) {
  const [model, setModel] = useState(detail.operation_model ?? "");
  const [siteIds, setSiteIds] = useState(
    detail.places.filter((place) => place.zone_site_id).map((place) => place.zone_site_id as string),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setModel(detail.operation_model ?? "");
    setSiteIds(
      detail.places.filter((place) => place.zone_site_id).map((place) => place.zone_site_id as string),
    );
  }, [detail]);

  async function saveModel() {
    if (model !== "hub" && model !== "mobile" && model !== "both") return;
    setSaving(true);
    setError("");
    try {
      onChanged(await setProductionBatchModel(detail.id, model));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The batch could not be updated.");
    } finally {
      setSaving(false);
    }
  }

  async function saveSites() {
    setSaving(true);
    setError("");
    try {
      onChanged(await setProductionBatchPlaces(detail.id, siteIds));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The sites could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const closed = Boolean(detail.ended_on);

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="min-h-12 text-sm font-medium text-brand-dark">
        All batches
      </button>
      <section className="space-y-1 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-medium text-brand-dark">{detail.zone_name}</h2>
        <p className="text-sm text-text-secondary">
          {detail.feedstock_name} · day {detail.days} ·{" "}
          {detail.dry_biochar_tonnes.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t
        </p>
        <p className="text-sm text-text-secondary">{detail.batch_code}</p>
        <p className="text-sm font-medium text-brand-dark">{closed ? "Closed" : "Open"}</p>
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-medium text-brand-dark">How this batch runs</h2>
        <select
          className={inputClass}
          value={model}
          disabled={closed || saving}
          onChange={(event) => setModel(event.target.value)}
        >
          <option value="">Select hub, mobile, or both</option>
          <option value="hub">Hub</option>
          <option value="mobile">Mobile</option>
          <option value="both">Hub and mobile</option>
        </select>
        <button
          type="button"
          disabled={closed || saving || !model}
          onClick={() => void saveModel()}
          className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50"
        >
          Save
        </button>
        {model === "hub" || model === "both" ? (
          <div className="space-y-2">
            <p className="text-sm font-medium text-brand-dark">Hub sites</p>
            {detail.zone_sites.length === 0 ? (
              <p className="text-sm text-text-secondary">Add the first site for this batch.</p>
            ) : (
              detail.zone_sites.map((site) => {
                const place = site.site_location?.place_name?.trim();
                return (
                  <label key={site.id} className="flex min-h-12 items-start gap-3 py-2 text-sm text-brand-dark">
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5"
                      checked={siteIds.includes(site.id)}
                      disabled={closed || saving}
                      onChange={(event) => {
                        setSiteIds((current) =>
                          event.target.checked
                            ? [...current, site.id]
                            : current.filter((id) => id !== site.id),
                        );
                      }}
                    />
                    <span>
                      <span className="block font-medium">{site.site_name}</span>
                      <span className="block text-text-secondary">
                        {site.site_manager_name?.trim() || "No site manager"}
                        {place ? ` · ${place}` : ""}
                      </span>
                    </span>
                  </label>
                );
              })
            )}
            <AddSite batchId={detail.id} disabled={closed || saving} onChanged={onChanged} />
            <button
              type="button"
              disabled={closed || saving}
              onClick={() => void saveSites()}
              className="min-h-14 rounded-xl border border-brand-dark px-4 text-sm font-medium text-brand-dark disabled:opacity-50"
            >
              Save hub sites
            </button>
          </div>
        ) : null}
        {error ? <p className="text-sm text-status-error">{error}</p> : null}
      </section>

      {detail.places.map((place) => (
        <section key={place.id} className="space-y-3 rounded-2xl border border-border bg-white p-4">
          <h2 className="text-lg font-medium text-brand-dark">{place.site_name}</h2>
          <AssignKiln
            batchId={detail.id}
            placeId={place.id}
            kilns={detail.unassigned_kilns}
            disabled={closed}
            onChanged={onChanged}
          />
          {place.kilns.map((kiln) => (
            <KilnDensity key={kiln.id} batchId={detail.id} kiln={kiln} disabled={closed} onChanged={onChanged} />
          ))}
        </section>
      ))}
    </div>
  );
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
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [location, setLocation] = useState<LocationValue | null>(null);
  const [boundary, setBoundary] = useState<GeoPoint[]>([]);
  const [managerName, setManagerName] = useState("");
  const [managerEmail, setManagerEmail] = useState("");
  const [managerMobile, setManagerMobile] = useState("");
  const [affiliation, setAffiliation] = useState<AffiliationFields>(EMPTY_AFFILIATION);
  const [partners, setPartners] = useState<Array<{ id: string; org_name: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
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
  }, [open]);

  async function save() {
    if (!location?.lat || !location.lng) {
      setError("Choose the site location.");
      return;
    }
    if (boundary.length < 3) {
      setError("Draw at least three corners for the site.");
      return;
    }
    if (!isAffiliationComplete(affiliation)) {
      setError("Choose the site affiliation.");
      return;
    }
    const geojson = boundaryPointsToGeojson(boundary);
    if (!geojson) {
      setError("Draw at least three corners for the site.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      onChanged(
        await addProductionBatchSite(batchId, {
          site_name: name.trim(),
          site_location: location,
          boundary_geojson: JSON.parse(geojson) as unknown,
          site_manager_name: managerName.trim(),
          site_manager_email: managerEmail.trim(),
          site_manager_mobile: managerMobile.trim(),
          ...affiliationToDb(affiliation),
        }),
      );
      setOpen(false);
      setName("");
      setLocation(null);
      setBoundary([]);
      setManagerName("");
      setManagerEmail("");
      setManagerMobile("");
      setAffiliation(EMPTY_AFFILIATION);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The site could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="min-h-14 rounded-xl border border-brand-dark px-4 text-sm font-medium text-brand-dark disabled:opacity-50"
      >
        Add a site
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-brand-surface p-3">
      <h3 className="text-base font-medium text-brand-dark">New site</h3>
      <input
        className={inputClass}
        placeholder="Site name"
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <LocationPicker value={location} onChange={setLocation} />
      <SiteBoundaryMap points={boundary} onChange={setBoundary} focus={location} />
      <input
        className={inputClass}
        placeholder="Site manager name"
        value={managerName}
        onChange={(event) => setManagerName(event.target.value)}
      />
      <input
        className={inputClass}
        type="email"
        placeholder="Site manager email"
        value={managerEmail}
        onChange={(event) => setManagerEmail(event.target.value)}
      />
      <input
        className={inputClass}
        placeholder="Site manager mobile"
        value={managerMobile}
        onChange={(event) => setManagerMobile(event.target.value)}
      />
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Affiliation</span>
        <select
          className={inputClass}
          value={affiliationToSelectValue(affiliation)}
          onChange={(event) => setAffiliation(selectValueToAffiliation(event.target.value))}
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
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save site"}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => setOpen(false)}
          className="min-h-14 rounded-xl border border-brand-dark px-4 text-sm font-medium text-brand-dark"
        >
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
  const [kontikkiId, setKontikkiId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function assign() {
    setSaving(true);
    setError("");
    try {
      onChanged(await assignProductionBatchKiln(batchId, placeId, kontikkiId));
      setKontikkiId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The kontikki could not be assigned.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Unassigned kontikkis</span>
        <select
          className={inputClass}
          value={kontikkiId}
          disabled={disabled || saving}
          onChange={(event) => setKontikkiId(event.target.value)}
        >
          <option value="">Select a kontikki</option>
          {kilns.map((kiln) => (
            <option key={kiln.id} value={kiln.id}>
              {kiln.kontikki_code}
              {kiln.kontikki_name ? ` · ${kiln.kontikki_name}` : ""}
            </option>
          ))}
        </select>
      </label>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <button
        type="button"
        disabled={disabled || saving || !kontikkiId}
        onClick={() => void assign()}
        className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50"
      >
        Assign kontikki
      </button>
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
  const [runs, setRuns] = useState({
    density_run_1_kg_m3: kiln.density_run_1_kg_m3 == null ? "" : String(kiln.density_run_1_kg_m3),
    density_run_2_kg_m3: kiln.density_run_2_kg_m3 == null ? "" : String(kiln.density_run_2_kg_m3),
    density_run_3_kg_m3: kiln.density_run_3_kg_m3 == null ? "" : String(kiln.density_run_3_kg_m3),
    density_run_1_on: kiln.density_run_1_on ?? "",
    density_run_2_on: kiln.density_run_2_on ?? "",
    density_run_3_on: kiln.density_run_3_on ?? "",
    density_video_url: kiln.density_video_url ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setSaving(true);
    setError("");
    try {
      onChanged(
        await saveProductionBatchKilnDensity(batchId, kiln.id, {
          density_run_1_kg_m3: Number(runs.density_run_1_kg_m3),
          density_run_2_kg_m3: Number(runs.density_run_2_kg_m3),
          density_run_3_kg_m3: Number(runs.density_run_3_kg_m3),
          density_run_1_on: runs.density_run_1_on,
          density_run_2_on: runs.density_run_2_on,
          density_run_3_on: runs.density_run_3_on,
          density_video_url: runs.density_video_url,
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "The density could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-3 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div>
        <h3 className="text-base font-medium text-brand-dark">
          {kiln.kontikki_code}
          {kiln.kontikki_name && kiln.kontikki_name !== kiln.kontikki_code
            ? ` · ${kiln.kontikki_name}`
            : ""}
        </h3>
        <p className="text-sm text-text-secondary">Feedstock: {kiln.feedstock_name}</p>
        {kiln.biochar_bulk_density_kg_m3 != null ? (
          <p className="text-sm text-text-secondary">
            Dry bulk density {kiln.biochar_bulk_density_kg_m3} kg/m³
          </p>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {(
          [
            ["density_run_1_kg_m3", "density_run_1_on", "Run 1 (kg/m³)", "Run 1 date"],
            ["density_run_2_kg_m3", "density_run_2_on", "Run 2 (kg/m³)", "Run 2 date"],
            ["density_run_3_kg_m3", "density_run_3_on", "Run 3 (kg/m³)", "Run 3 date"],
          ] as const
        ).map(([valueKey, dateKey, valueLabel, dateLabel]) => (
          <div key={valueKey} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-sm font-medium text-brand-dark">{valueLabel}</span>
              <input
                required
                type="number"
                min={100}
                max={700}
                step="0.01"
                className={inputClass}
                value={runs[valueKey]}
                disabled={disabled}
                onChange={(event) => setRuns((prev) => ({ ...prev, [valueKey]: event.target.value }))}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium text-brand-dark">{dateLabel}</span>
              <input
                required
                type="date"
                className={inputClass}
                value={runs[dateKey]}
                disabled={disabled}
                onChange={(event) => setRuns((prev) => ({ ...prev, [dateKey]: event.target.value }))}
              />
            </label>
          </div>
        ))}
      </div>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-brand-dark">Videos (Google Drive)</span>
        <input
          required
          type="url"
          className={inputClass}
          value={runs.density_video_url}
          disabled={disabled}
          placeholder="https://drive.google.com/..."
          onChange={(event) => setRuns((prev) => ({ ...prev, density_video_url: event.target.value }))}
        />
      </label>
      {error ? <p className="text-sm text-status-error">{error}</p> : null}
      <button
        type="submit"
        disabled={disabled || saving}
        className="min-h-14 rounded-xl bg-brand-dark px-4 text-sm font-medium text-white disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save density runs"}
      </button>
    </form>
  );
}

function modelLabel(model: "hub" | "mobile" | "both"): string {
  if (model === "hub") return "Hub";
  if (model === "mobile") return "Mobile";
  return "Hub and mobile";
}
