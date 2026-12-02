"use client";

import { useEffect, useMemo, useState } from "react";
import { browserData } from "@/lib/awsDataBrowser";
import { formatRoleLabel } from "@/lib/roles";

export interface ZoneOption {
  id: string;
  name: string;
  zone_code?: string | null;
  registry?: string | null;
  operation_model?: "hub" | "mobile" | "both" | null;
  sites: Array<{ id: string; site_name: string }>;
}

export interface OperatorOption {
  id: string;
  full_name: string;
  role: string;
}

interface KontikkiZoneOperatorFieldsProps {
  mode: "create" | "edit";
  zoneId: string;
  operatorIds: string[];
  kontikkiId: string;
  kontikkiName: string;
  useModel: "hub" | "mobile";
  zoneSiteId: string;
  kontikkiRecordId?: string | null;
  onKontikkiIdChange: (kontikkiId: string) => void;
  onKontikkiNameChange: (name: string) => void;
  onUseModelChange: (useModel: "hub" | "mobile") => void;
  onZoneSiteChange: (zoneSiteId: string) => void;
  onZoneChange: (
    zoneId: string,
    registry: string,
    operationModel: "hub" | "mobile" | "both" | "",
  ) => void;
  onOperatorIdsChange: (operatorIds: string[]) => void;
}

const inputClass =
  "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition focus:border-brand-green focus:ring-2 focus:ring-brand-green/20";

function operatorLabel(operator: OperatorOption) {
  const name = operator.full_name.trim() || "Unnamed";
  if (operator.role === "climapreneur") return name;
  return `${name} (${formatRoleLabel(operator.role)})`;
}

const lockedInputClass =
  "w-full cursor-not-allowed rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-700 outline-none";

export default function KontikkiZoneOperatorFields({
  mode,
  zoneId,
  operatorIds,
  kontikkiId,
  kontikkiName,
  useModel,
  zoneSiteId,
  kontikkiRecordId,
  onKontikkiIdChange,
  onKontikkiNameChange,
  onUseModelChange,
  onZoneSiteChange,
  onZoneChange,
  onOperatorIdsChange,
}: KontikkiZoneOperatorFieldsProps) {
  const [zones, setZones] = useState<ZoneOption[]>([]);
  const [operators, setOperators] = useState<OperatorOption[]>([]);
  const [loadingOperators, setLoadingOperators] = useState(true);
  const [blockedOperatorIds, setBlockedOperatorIds] = useState<Set<string>>(new Set());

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

  useEffect(() => {
    async function fetchOperators() {
      const showLoading = operators.length === 0;
      if (showLoading) setLoadingOperators(true);

      const db = await browserData();
      const climapreneursQuery = db
        .from("users")
        .select("id, full_name, role")
        .eq("role", "climapreneur")
        .order("full_name");

      const assignedQuery =
        operatorIds.length > 0
          ? db
              .from("users")
              .select("id, full_name, role")
              .in("id", operatorIds)
          : Promise.resolve({ data: [] as OperatorOption[] });

      const supervisorLinksQuery = zoneId
        ? db
            .from("zone_supervisors")
            .select("supervisor_id")
            .eq("zone_id", zoneId)
        : Promise.resolve({ data: [] as Array<{ supervisor_id: string }> });

      const [climapreneursRes, assignedRes, supervisorLinksRes] =
        await Promise.all([
          climapreneursQuery,
          assignedQuery,
          supervisorLinksQuery,
        ]);

      const supervisorIds = (supervisorLinksRes.data ?? []).map(
        (row) => row.supervisor_id as string,
      );
      const supervisorsRes =
        supervisorIds.length > 0
          ? await db
              .from("users")
              .select("id, full_name, role")
              .in("id", supervisorIds)
              .order("full_name")
          : { data: [] as OperatorOption[] };

      const byId = new Map<string, OperatorOption>();
      for (const row of [
        ...(climapreneursRes.data ?? []),
        ...(supervisorsRes.data ?? []),
        ...(assignedRes.data ?? []),
      ]) {
        byId.set(row.id, {
          id: row.id,
          full_name: row.full_name?.trim() || "Unnamed",
          role: row.role ?? "climapreneur",
        });
      }

      setOperators(
        [...byId.values()].sort((a, b) =>
          a.full_name.localeCompare(b.full_name),
        ),
      );

      const [kilnRes, linkRes] = await Promise.all([
        db.from("kontikkis").select("id, use_model"),
        db.from("kontikki_operators").select("operator_id, kontikki_id"),
      ]);
      const blocked = new Set<string>();
      if (!kilnRes.error && !linkRes.error) {
        const useByKiln = new Map(
          (kilnRes.data ?? []).map((kiln) => [kiln.id as string, kiln.use_model as string]),
        );
        for (const link of linkRes.data ?? []) {
          if (link.kontikki_id === kontikkiRecordId) continue;
          const other = useByKiln.get(link.kontikki_id as string);
          if (
            (useModel === "hub" && other === "mobile") ||
            (useModel === "mobile" && other === "hub")
          ) {
            blocked.add(link.operator_id as string);
          }
        }
      }
      setBlockedOperatorIds(blocked);
      setLoadingOperators(false);
    }

    fetchOperators();
    // operatorIds joined: refetch when the assigned set changes, not on array identity.
  }, [zoneId, operatorIds.join(","), useModel, kontikkiRecordId]);

  const selectedZone = zones.find((zone) => zone.id === zoneId);
  const operationModel = selectedZone?.operation_model ?? "";
  const sites = selectedZone?.sites ?? [];
  const idLocked = mode === "edit" && kontikkiId.trim().length > 0;
  const showHubSite = Boolean(selectedZone) && useModel === "hub";

  const selectedOperators = useMemo(
    () => operators.filter((operator) => operatorIds.includes(operator.id)),
    [operators, operatorIds],
  );
  const availableOperators = useMemo(
    () =>
      operators.filter(
        (operator) =>
          !operatorIds.includes(operator.id) && !blockedOperatorIds.has(operator.id),
      ),
    [operators, operatorIds, blockedOperatorIds],
  );

  function addOperator(operatorId: string) {
    if (!operatorId || operatorIds.includes(operatorId)) return;
    onOperatorIdsChange([...operatorIds, operatorId]);
  }

  function removeOperator(operatorId: string) {
    onOperatorIdsChange(operatorIds.filter((id) => id !== operatorId));
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <label className="text-sm font-medium text-neutral-700">
          Kontikki ID *
        </label>
        <input
          className={idLocked ? lockedInputClass : inputClass}
          placeholder="e.g. AE001"
          value={kontikkiId}
          readOnly={idLocked}
          onChange={(e) => onKontikkiIdChange(e.target.value)}
        />
        <p className="text-xs text-neutral-500">
          {idLocked
            ? "This ID is fixed and cannot be changed."
            : "Required. Once this kontikki is saved, the ID cannot be changed."}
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

      {zoneId && operationModel === "mobile" ? (
        <p className="text-sm text-neutral-600">
          This zone is mobile, so this kontikki is mobile. It is not tied to a
          hub site.
        </p>
      ) : null}

      {zoneId && operationModel === "hub" ? (
        <p className="text-sm text-neutral-600">
          This zone is a hub, so this kontikki sits at one of its sites.
        </p>
      ) : null}

      {zoneId && operationModel === "both" ? (
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-neutral-700">
            Under this zone *
          </label>
          <select
            className={inputClass}
            value={useModel}
            onChange={(e) => {
              const next = e.target.value === "mobile" ? "mobile" : "hub";
              onUseModelChange(next);
              if (next === "mobile") onZoneSiteChange("");
            }}
          >
            <option value="hub">Hub</option>
            <option value="mobile">Mobile</option>
          </select>
          <p className="text-xs text-neutral-500">
            Hub kontikkis belong to a site. Mobile kontikkis do not.
          </p>
        </div>
      ) : null}

      {showHubSite ? (
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-neutral-700">
            Hub site{mode === "create" ? " *" : ""}
          </label>
          <select
            className={inputClass}
            value={zoneSiteId}
            onChange={(e) => onZoneSiteChange(e.target.value)}
          >
            <option value="">
              {mode === "create" ? "Select site" : "No site selected"}
            </option>
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.site_name}
              </option>
            ))}
          </select>
          {sites.length === 0 ? (
            <p className="text-xs text-amber-700">
              This zone has no hub sites yet. Add a site on the zone before
              registering a hub kontikki.
            </p>
          ) : (
            <p className="text-xs text-neutral-500">
              {mode === "create"
                ? "Choose the site this kontikki works at."
                : "Existing kontikkis can stay without a site until you choose one."}
            </p>
          )}
        </div>
      ) : null}

      <div className="space-y-2">
        <div>
          <label className="text-sm font-medium text-neutral-700">
            Operators *
          </label>
          <p className="mt-0.5 text-xs text-neutral-500">
            Climapreneurs, plus supervisors assigned to this zone, can operate
            this kontikki. An operator on a mobile kontikki cannot also be on a
            hub kontikki.
          </p>
        </div>

        <select
          className={inputClass}
          value=""
          disabled={loadingOperators || availableOperators.length === 0}
          onChange={(e) => {
            addOperator(e.target.value);
            e.target.value = "";
          }}
        >
          <option value="">
            {loadingOperators
              ? "Loading operators..."
              : availableOperators.length === 0
                ? selectedOperators.length > 0
                  ? "All eligible operators selected"
                  : "No operators available"
                : "Add operator..."}
          </option>
          {availableOperators.map((operator) => (
            <option key={operator.id} value={operator.id}>
              {operatorLabel(operator)}
            </option>
          ))}
        </select>

        {selectedOperators.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {selectedOperators.map((operator) => (
              <span
                key={operator.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm text-neutral-800"
              >
                <span className="text-neutral-500" aria-hidden>
                  &#9679;
                </span>
                {operatorLabel(operator)}
                <button
                  type="button"
                  onClick={() => removeOperator(operator.id)}
                  className="ml-0.5 rounded-full px-1 text-neutral-400 transition hover:bg-neutral-200 hover:text-neutral-700"
                  aria-label={`Remove ${operator.full_name}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-neutral-500">No operators selected yet.</p>
        )}

        {!loadingOperators && operators.length === 0 ? (
          <p className="text-xs text-amber-700">
            No eligible operators found. Add climapreneurs under Users, or assign
            a supervisor to this zone.
          </p>
        ) : null}
      </div>
    </div>
  );
}
