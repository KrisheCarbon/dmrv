"use client";

import { useEffect, useState } from "react";
import { browserData } from "@/lib/awsDataBrowser";

export interface ClusterOption {
  id: string;
  name: string;
  registry?: string | null;
  operation_model?: "hub" | "mobile" | "both" | null;
  sites: Array<{ id: string; site_name: string }>;
}

interface KontikkiClusterOperatorFieldsProps {
  mode: "create" | "edit";
  clusterId: string;
  kontikkiId: string;
  kontikkiName: string;
  useModel: "hub" | "mobile";
  clusterSiteId: string;
  onKontikkiIdChange: (kontikkiId: string) => void;
  onKontikkiNameChange: (name: string) => void;
  onUseModelChange: (useModel: "hub" | "mobile") => void;
  onClusterSiteChange: (clusterSiteId: string) => void;
  onClusterChange: (
    clusterId: string,
    registry: string,
    operationModel: "hub" | "mobile" | "both" | "",
  ) => void;
}

const inputClass =
  "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition focus:border-brand-green focus:ring-2 focus:ring-brand-green/20";

const lockedInputClass =
  "w-full cursor-not-allowed rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-700 outline-none";

export default function KontikkiClusterOperatorFields({
  mode,
  clusterId,
  kontikkiId,
  kontikkiName,
  onKontikkiIdChange,
  onKontikkiNameChange,
  onClusterChange,
}: KontikkiClusterOperatorFieldsProps) {
  const [clusters, setClusters] = useState<ClusterOption[]>([]);

  useEffect(() => {
    async function fetchClusters() {
      const db = await browserData();
      const withRegistry = await db
        .from("clusters")
        .select(
          "id, name, registry, operation_model, cluster_sites(id, site_name)",
        )
        .order("name");

      if (!withRegistry.error) {
        setClusters(
          (withRegistry.data ?? []).map((cluster) => ({
            id: cluster.id,
            name: cluster.name,
            registry: cluster.registry,
            operation_model: cluster.operation_model,
            sites: (cluster.cluster_sites ?? [])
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
        .from("clusters")
        .select("id, name")
        .order("name");
      setClusters(
        (fallback.data ?? []).map((cluster) => ({
          ...cluster,
          sites: [],
        })),
      );
    }

    fetchClusters();
  }, []);

  useEffect(() => {
    if (!clusterId || clusters.length === 0) return;
    const selected = clusters.find((cluster) => cluster.id === clusterId);
    if (!selected) return;
    onClusterChange(
      clusterId,
      selected.registry ?? "",
      selected.operation_model === "hub" ||
        selected.operation_model === "mobile" ||
        selected.operation_model === "both"
        ? selected.operation_model
        : "",
    );
    // Notify once the cluster list resolves the registry for the current id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusterId, clusters]);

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
        <label className="text-sm font-medium text-neutral-700">Cluster *</label>
        <select
          className={inputClass}
          value={clusterId}
          onChange={(e) => {
            const nextId = e.target.value;
            const selected = clusters.find((cluster) => cluster.id === nextId);
            const model = selected?.operation_model;
            onClusterChange(
              nextId,
              selected?.registry ?? "",
              model === "hub" || model === "mobile" || model === "both"
                ? model
                : "",
            );
          }}
        >
          <option value="">Select cluster</option>
          {clusters.map((cluster) => (
            <option key={cluster.id} value={cluster.id}>
              {cluster.name}
              {cluster.registry === "rainbow" ? " · Rainbow" : ""}
              {cluster.registry === "csi" ? " · CSI" : ""}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
