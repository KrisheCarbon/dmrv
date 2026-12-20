"use client";

import { useEffect, useState } from "react";
import { browserData } from "@/lib/awsDataBrowser";

export interface ZoneOption {
  id: string;
  name: string;
  zone_code?: string | null;
  registry?: string | null;
  operation_model?: "hub" | "mobile" | "both" | null;
  sites: Array<{ id: string; site_name: string }>;
}

interface KontikkiZoneOperatorFieldsProps {
  mode: "create" | "edit";
  zoneId: string;
  kontikkiId: string;
  kontikkiName: string;
  useModel: "hub" | "mobile";
  zoneSiteId: string;
  onKontikkiIdChange: (kontikkiId: string) => void;
  onKontikkiNameChange: (name: string) => void;
  onUseModelChange: (useModel: "hub" | "mobile") => void;
  onZoneSiteChange: (zoneSiteId: string) => void;
  onZoneChange: (
    zoneId: string,
    registry: string,
    operationModel: "hub" | "mobile" | "both" | "",
  ) => void;
}

const inputClass =
  "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition focus:border-brand-green focus:ring-2 focus:ring-brand-green/20";

const lockedInputClass =
  "w-full cursor-not-allowed rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-700 outline-none";

export default function KontikkiZoneOperatorFields({
  mode,
  zoneId,
  kontikkiId,
  kontikkiName,
  onKontikkiIdChange,
  onKontikkiNameChange,
  onZoneChange,
}: KontikkiZoneOperatorFieldsProps) {
  const [zones, setZones] = useState<ZoneOption[]>([]);

  useEffect(() => {
    async function fetchZones() {
      const db = await browserData();
      const withRegistry = await db
        .from("zones")
        .select(
          "id, name, zone_code, registry, operation_model, zone_sites(id, site_name)",
        )
        .order("name");

      if (!withRegistry.error) {
        setZones(
          (withRegistry.data ?? []).map((zone) => ({
            id: zone.id,
            name: zone.name,
            zone_code: zone.zone_code,
            registry: zone.registry,
            operation_model: zone.operation_model,
            sites: (zone.zone_sites ?? [])
              .map((site: { id: string; site_name?: string | null }) => ({
                id: site.id,
                site_name: site.site_name?.trim() || "Unnamed site",
              }))
              .sort((a: { site_name: string }, b: { site_name: string }) =>
                a.site_name.localeCompare(b.site_name),
              ),
          })),
        );
        return;
      }

      const fallback = await db
        .from("zones")
        .select("id, name, zone_code")
        .order("name");
      setZones(
        (fallback.data ?? []).map((zone) => ({
          ...zone,
          sites: [],
        })),
      );
    }

    fetchZones();
  }, []);

  useEffect(() => {
    if (!zoneId || zones.length === 0) return;
    const selected = zones.find((zone) => zone.id === zoneId);
    if (!selected) return;
    onZoneChange(
      zoneId,
      selected.registry ?? "",
      selected.operation_model === "hub" ||
        selected.operation_model === "mobile" ||
        selected.operation_model === "both"
        ? selected.operation_model
        : "",
    );
    // Notify once the zone list resolves the registry for the current id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoneId, zones]);

  const idLocked = mode === "edit" && kontikkiId.trim().length > 0;

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <label className="text-sm font-medium text-neutral-700">
          Kontikki ID *
        </label>
        <input
          className={idLocked ? lockedInputClass : inputClass}
          placeholder="e.g. SG-001"
          value={kontikkiId}
          readOnly={idLocked}
          onChange={(e) => onKontikkiIdChange(e.target.value)}
        />
        <p className="text-xs text-neutral-500">
          {idLocked
            ? "This ID is fixed and cannot be changed."
            : "Required. SG kiln IDs use a hyphen, such as SG-001. Once this kontikki is saved, the ID cannot be changed."}
        </p>
      </div>

      <div className="space-y-1.5">
        <label className="text-sm font-medium text-neutral-700">
          Kontikki name
        </label>
        <input
          className={inputClass}
          placeholder="Optional"
          value={kontikkiName}
          onChange={(e) => onKontikkiNameChange(e.target.value)}
        />
        <p className="text-xs text-neutral-500">
          {mode === "create"
            ? "Leave this empty and the kontikki ID is used as the name."
            : "You can change this. An existing kontikki stays blank until a name is written."}
        </p>
      </div>

      <div className="space-y-1.5">
        <label className="text-sm font-medium text-neutral-700">Zone *</label>
        <select
          className={inputClass}
          value={zoneId}
          onChange={(e) => {
            const nextId = e.target.value;
            const selected = zones.find((zone) => zone.id === nextId);
            const model = selected?.operation_model;
            onZoneChange(
              nextId,
              selected?.registry ?? "",
              model === "hub" || model === "mobile" || model === "both"
                ? model
                : "",
            );
          }}
        >
          <option value="">Select zone</option>
          {zones.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.zone_code
                ? `${zone.name} (${zone.zone_code})`
                : zone.name}
              {zone.registry === "rainbow" ? " · Rainbow" : ""}
              {zone.registry === "csi" ? " · CSI" : ""}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
