"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { listClusters } from "@/app/(admin)/network/clusters/actions";
import { unwrapQuery } from "@/lib/queryResult";
import {
  uploadFeedstockAsset,
  type FeedstockAssetType,
} from "@/lib/uploadFeedstockAssets";
import {
  fileNameFromStoragePath,
  ORGANIZATION_DOCUMENT_ACCEPT,
} from "@/lib/privateStorage";
import {
  createFeedstock,
  updateFeedstock,
  type FeedstockUpdatePayload,
} from "./actions";
import {
  LAB_STATUS_OPTIONS,
  METHANE_STRATEGY_OPTIONS,
  type FeedstockSavePayload,
} from "./feedstockLib";
import type {
  ClusterDetail,
  FeedstockDetail,
  FeedstockLabStatus,
  MethaneCompensationStrategy,
} from "@/types";

interface FeedstockFormProps {
  mode: "create" | "edit";
  data?: FeedstockDetail | null;
  onCancel: () => void;
  onSuccess?: (id: string) => void;
}

interface FeedstockFormState {
  name: string;
  biomass_type: string;
  cluster_id: string;
  feedstock_class: "" | "woody" | "other";
  yield_percent: string;
  carbon_content_percent: string;
  hc_ratio: string;
  lab_status: FeedstockLabStatus;
  lab_submission_date: string;
  lab_analysis_date: string;
  biomass_preparation_instruction: string;
  methane_compensation_strategy: MethaneCompensationStrategy;
}

const sectionClass =
  "space-y-4 border-t border-neutral-100 pt-6 first:border-t-0 first:pt-0";
const inputClass =
  "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-brand-green focus:ring-2 focus:ring-brand-green/20";
const labelClass = "text-sm font-medium text-neutral-700";

function toDateInput(value?: string | null) {
  if (!value) return "";
  return value.slice(0, 10);
}

function feedstockToFormState(feedstock: FeedstockDetail): FeedstockFormState {
  const cluster = Array.isArray(feedstock.cluster)
    ? feedstock.cluster[0]
    : feedstock.cluster;

  return {
    name: feedstock.name ?? "",
    biomass_type: feedstock.biomass_type,
    cluster_id: cluster?.id ?? feedstock.cluster_id ?? "",
    feedstock_class:
      feedstock.feedstock_class === "woody" || feedstock.feedstock_class === "other"
        ? feedstock.feedstock_class
        : "",
    yield_percent:
      feedstock.yield_ratio == null ? "" : String(Number(feedstock.yield_ratio) * 100),
    carbon_content_percent:
      feedstock.carbon_content_percent == null
        ? ""
        : String(feedstock.carbon_content_percent),
    hc_ratio: feedstock.hc_ratio == null ? "" : String(feedstock.hc_ratio),
    lab_status: feedstock.lab_status ?? "estimated",
    lab_submission_date: toDateInput(feedstock.lab_submission_date),
    lab_analysis_date: toDateInput(feedstock.lab_analysis_date),
    biomass_preparation_instruction:
      feedstock.biomass_preparation_instruction ?? "",
    methane_compensation_strategy:
      feedstock.methane_compensation_strategy ?? "offsetting_from_scp_fraction",
  };
}

function emptyFormState(): FeedstockFormState {
  return {
    name: "",
    biomass_type: "",
    cluster_id: "",
    feedstock_class: "",
    yield_percent: "",
    carbon_content_percent: "",
    hc_ratio: "",
    lab_status: "estimated",
    lab_submission_date: "",
    lab_analysis_date: "",
    biomass_preparation_instruction: "",
    methane_compensation_strategy: "offsetting_from_scp_fraction",
  };
}

interface PendingFile {
  clientId: string;
  file: File;
}

interface FileUploadState {
  savedPath: string | null;
  pending: PendingFile | null;
  removeSaved: boolean;
}

function emptyFileUpload(savedPath: string | null = null): FileUploadState {
  return { savedPath, pending: null, removeSaved: false };
}

function fileUploadFromFeedstock(
  docUrl?: string | null,
  imageUrl?: string | null,
): FileUploadState {
  return emptyFileUpload(docUrl ?? imageUrl ?? null);
}

function activeSavedPath(upload: FileUploadState): string | null {
  if (!upload.savedPath || upload.removeSaved || upload.pending) return null;
  return upload.savedPath;
}

function DocumentUploadSection({
  title,
  hint,
  upload,
  onAddFiles,
  onRemoveSaved,
  onRemovePending,
}: {
  title: string;
  hint: string;
  upload: FileUploadState;
  onAddFiles: (files: FileList | null) => void;
  onRemoveSaved: () => void;
  onRemovePending: () => void;
}) {
  const savedPath = activeSavedPath(upload);

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium text-neutral-800">{title}</p>
        <p className="mt-0.5 text-xs text-neutral-500">{hint}</p>
      </div>

      <div className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-neutral-600">
            Take a photo or drag and drop files here.
          </p>
          <div className="flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50">
              Upload
              <input
                type="file"
                accept={ORGANIZATION_DOCUMENT_ACCEPT}
                className="hidden"
                onChange={(e) => onAddFiles(e.target.files)}
              />
            </label>
          </div>
        </div>
      </div>

      {savedPath || upload.pending ? (
        <ul className="space-y-2">
          {savedPath ? (
            <li className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-3 py-2">
              <span className="truncate text-sm text-neutral-700">
                {fileNameFromStoragePath(savedPath)}
              </span>
              <button
                type="button"
                onClick={onRemoveSaved}
                className="text-sm text-red-600 transition hover:text-red-700"
              >
                Delete
              </button>
            </li>
          ) : null}
          {upload.pending ? (
            <li className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-3 py-2">
              <span className="truncate text-sm text-neutral-700">
                {upload.pending.file.name}
              </span>
              <button
                type="button"
                onClick={onRemovePending}
                className="text-sm text-red-600 transition hover:text-red-700"
              >
                Delete
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

function hasLabReport(upload: FileUploadState): boolean {
  return Boolean(activeSavedPath(upload) || upload.pending);
}

function applyFileUploadToPayload(
  upload: FileUploadState,
  docKey: "lab_report_doc_url" | "ghg_avoidance_approval_doc_url",
  imageKey: "lab_report_image_url" | "ghg_avoidance_approval_image_url",
  target: FeedstockUpdatePayload,
): File | null {
  if (upload.pending) {
    return upload.pending.file;
  }

  if (upload.removeSaved) {
    target[docKey] = null;
    target[imageKey] = null;
  }

  return null;
}

export default function FeedstockForm({
  mode,
  data = null,
  onCancel,
  onSuccess,
}: FeedstockFormProps) {
  const router = useRouter();
  const isEdit = mode === "edit";

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clusters, setClusters] = useState<ClusterDetail[]>([]);
  const [clustersLoading, setClustersLoading] = useState(true);
  const [labReportUpload, setLabReportUpload] = useState<FileUploadState>(() =>
    fileUploadFromFeedstock(
      data?.lab_report_doc_url,
      data?.lab_report_image_url,
    ),
  );
  const [ghgApprovalUpload, setGhgApprovalUpload] = useState<FileUploadState>(
    () =>
      fileUploadFromFeedstock(
        data?.ghg_avoidance_approval_doc_url,
        data?.ghg_avoidance_approval_image_url,
      ),
  );
  const [form, setForm] = useState<FeedstockFormState>(() =>
    data ? feedstockToFormState(data) : emptyFormState(),
  );

  useEffect(() => {
    async function loadClusters() {
      setClustersLoading(true);
      try {
        const rows = unwrapQuery(
          await listClusters(),
          "Failed to load clusters",
        );
        setClusters(rows);
      } catch {
        setClusters([]);
      } finally {
        setClustersLoading(false);
      }
    }

    loadClusters();
  }, []);

  function updateField<K extends keyof FeedstockFormState>(
    key: K,
    value: FeedstockFormState[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function buildPayload(): FeedstockSavePayload | null {
    if (!form.biomass_type.trim()) {
      setError("Biomass type is required.");
      return null;
    }

    if (!form.cluster_id) {
      setError("Cluster is required.");
      return null;
    }

    const registry = clusters.find((cluster) => cluster.id === form.cluster_id)?.registry;
    const name = form.name.trim();
    const needsClass = registry === "rainbow" || registry === "both";
    if (needsClass && form.feedstock_class !== "woody" && form.feedstock_class !== "other") {
      setError("Choose woody or other for this feedstock.");
      return null;
    }
    const yieldPercent = Number(form.yield_percent);
    if (needsClass && (!form.yield_percent || Number.isNaN(yieldPercent) || yieldPercent <= 0 || yieldPercent > 100)) {
      setError("Enter the biochar yield as a percent of feedstock, greater than 0 and at most 100.");
      return null;
    }
    const yieldRatio = needsClass ? yieldPercent / 100 : null;
    if (registry === "rainbow") {
      return {
        name: name || null,
        biomass_type: form.biomass_type.trim(),
        cluster_id: form.cluster_id,
        feedstock_class: form.feedstock_class === "woody" || form.feedstock_class === "other" ? form.feedstock_class : null,
        yield_ratio: yieldRatio,
        biomass_preparation_instruction:
          form.biomass_preparation_instruction.trim() || null,
      };
    }

    const carbonContent = Number(form.carbon_content_percent);
    if (
      !form.carbon_content_percent ||
      Number.isNaN(carbonContent) ||
      carbonContent <= 0 ||
      carbonContent > 100
    ) {
      setError("Carbon content must be between 0 and 100%.");
      return null;
    }

    const hcRatio = Number(form.hc_ratio);
    if (!form.hc_ratio || Number.isNaN(hcRatio) || hcRatio >= 0.4) {
      setError(
        "Catalog H/C must be under 0.4.",
      );
      return null;
    }

    if (!form.lab_submission_date) {
      setError("Lab submission date is required.");
      return null;
    }

    if (!form.lab_analysis_date) {
      setError("Lab analysis date is required.");
      return null;
    }

    return {
      name: name || null,
      biomass_type: form.biomass_type.trim(),
      cluster_id: form.cluster_id,
      feedstock_class:
        form.feedstock_class === "woody" || form.feedstock_class === "other" ? form.feedstock_class : null,
      yield_ratio: yieldRatio,
      carbon_content_percent: carbonContent,
      hc_ratio: hcRatio,
      lab_status: form.lab_status,
      lab_submission_date: form.lab_submission_date,
      lab_analysis_date: form.lab_analysis_date,
      biomass_preparation_instruction:
        form.biomass_preparation_instruction.trim() || null,
      methane_compensation_strategy: form.methane_compensation_strategy,
    };
  }

  function addFile(
    files: FileList | null,
    setUpload: Dispatch<SetStateAction<FileUploadState>>,
  ) {
    const file = files?.[0];
    if (!file) return;

    setUpload((prev) => ({
      ...prev,
      pending: { clientId: crypto.randomUUID(), file },
      removeSaved: false,
    }));
  }

  function removeSavedFile(
    setUpload: Dispatch<SetStateAction<FileUploadState>>,
  ) {
    setUpload((prev) => ({ ...prev, removeSaved: true }));
  }

  function removePendingFile(
    setUpload: Dispatch<SetStateAction<FileUploadState>>,
  ) {
    setUpload((prev) => ({ ...prev, pending: null }));
  }

  async function uploadFileIfNeeded(
    feedstockId: string,
    file: File | null,
    type: FeedstockAssetType,
    docKey: "lab_report_doc_url" | "ghg_avoidance_approval_doc_url",
    imageKey: "lab_report_image_url" | "ghg_avoidance_approval_image_url",
    target: FeedstockUpdatePayload,
  ) {
    if (!file) return;

    target[docKey] = await uploadFeedstockAsset({
      file,
      feedstockId,
      type,
    });
    target[imageKey] = null;
  }

  async function applyFileUploads(
    feedstockId: string,
    target: FeedstockUpdatePayload,
  ) {
    const labReportFile = applyFileUploadToPayload(
      labReportUpload,
      "lab_report_doc_url",
      "lab_report_image_url",
      target,
    );
    const ghgFile = applyFileUploadToPayload(
      ghgApprovalUpload,
      "ghg_avoidance_approval_doc_url",
      "ghg_avoidance_approval_image_url",
      target,
    );

    await uploadFileIfNeeded(
      feedstockId,
      labReportFile,
      "lab_report",
      "lab_report_doc_url",
      "lab_report_image_url",
      target,
    );
    await uploadFileIfNeeded(
      feedstockId,
      ghgFile,
      "ghg_avoidance_approval",
      "ghg_avoidance_approval_doc_url",
      "ghg_avoidance_approval_image_url",
      target,
    );
  }

  async function handleSubmit() {
    setError(null);

    const payload = buildPayload();
    if (!payload) return;

    if (!hasLabReport(labReportUpload)) {
      setError("Lab report is required.");
      return;
    }

    setLoading(true);

    try {
      if (isEdit && data) {
        const updatePayload: FeedstockUpdatePayload = { ...payload };
        await applyFileUploads(data.id, updatePayload);
        await updateFeedstock(data.id, updatePayload);

        if (onSuccess) {
          onSuccess(data.id);
        } else {
          router.push(`/biochar/feedstock/${data.id}`);
        }
        return;
      }

      const feedstock = await createFeedstock(payload);
      const filePayload: FeedstockUpdatePayload = {};
      await applyFileUploads(feedstock.id, filePayload);
      await updateFeedstock(feedstock.id, filePayload);

      if (onSuccess) {
        onSuccess(feedstock.id);
      } else {
        router.push(`/biochar/feedstock/${feedstock.id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save feedstock");
      setLoading(false);
    }
  }

  const savedCluster = Array.isArray(data?.cluster)
    ? data?.cluster[0]
    : data?.cluster;
  const registry =
    clusters.find((cluster) => cluster.id === form.cluster_id)?.registry ??
    savedCluster?.registry;
  const rainbowOnly = registry === "rainbow";

  return (
    <div className="space-y-6 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm shadow-neutral-200/40">
      <section className={sectionClass}>
        <h3 className="text-lg font-semibold text-neutral-950">
          Feedstock details
        </h3>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label className={labelClass}>Name</label>
            <input
              className={inputClass}
              value={form.name}
              onChange={(e) => updateField("name", e.target.value)}
              placeholder={
                form.biomass_type.trim()
                  ? `${form.biomass_type.trim()} - 1`
                  : "cotton - 1"
              }
            />
            <p className="text-xs text-neutral-500">
              This is the name on a batch, such as cotton - 1. Leave it blank and the next number is filled in. Biomass type stays the material, such as cotton or corn cobs.
            </p>
          </div>
          <div className="space-y-1.5">
            <label className={labelClass}>Biomass type *</label>
            <input
              className={inputClass}
              value={form.biomass_type}
              onChange={(e) => updateField("biomass_type", e.target.value)}
              placeholder="e.g. Rice husk"
            />
          </div>
          <div className="space-y-1.5">
            <label className={labelClass}>Cluster *</label>
            <select
              className={inputClass}
              value={form.cluster_id}
              onChange={(e) =>
                updateField("cluster_id", e.target.value)
              }
              disabled={clustersLoading}
            >
              <option value="">
                {clustersLoading ? "Loading clusters..." : "Select cluster"}
              </option>
              {clusters.map((cluster) => (
                <option key={cluster.id} value={cluster.id}>
                  {cluster.name}
                  {cluster.registry ? ` · ${cluster.registry.toUpperCase()}` : ""}
                </option>
              ))}
            </select>
          </div>
          {rainbowOnly || registry === "both" ? (
            <div className="space-y-1.5">
              <label className={labelClass}>Woody or other *</label>
              <select
                className={inputClass}
                value={form.feedstock_class}
                onChange={(e) =>
                  updateField(
                    "feedstock_class",
                    e.target.value === "woody" || e.target.value === "other" ? e.target.value : "",
                  )
                }
              >
                <option value="">Select woody or other</option>
                <option value="woody">Woody · mean moisture 20%</option>
                <option value="other">Other · mean moisture 15%</option>
              </select>
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                One production batch uses this one feedstock. Corn cobs are other.
              </p>
            </div>
          ) : null}
          {rainbowOnly || registry === "both" ? (
            <div className="space-y-1.5">
              <label className={labelClass}>Biochar yield (%) *</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.1"
                className={inputClass}
                value={form.yield_percent}
                onChange={(e) => updateField("yield_percent", e.target.value)}
                placeholder="e.g. 25"
              />
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Dry biochar kg divided by fresh biomass kg. Kiln runs record biochar; feedstock quantity is backtracked from this ratio.
              </p>
            </div>
          ) : null}
        </div>
        {rainbowOnly || registry === "both" ? (
          <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
            Rainbow lab samples, pollutant tests, and methane are saved on this feedstock after you create it. One organic-carbon and H/Corg sample covers 200 tonnes or 6 months. Pollutants are once a year. Dry bulk density is entered on each kontikki.
          </p>
        ) : null}
      </section>

      {rainbowOnly ? null : (
        <section className={sectionClass}>
          <h3 className="text-lg font-semibold text-neutral-950">
            Biochar characteristics
          </h3>
              <div className="space-y-1.5">
                <label className={labelClass}>Carbon content (%) *</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  className={inputClass}
                  value={form.carbon_content_percent}
                  onChange={(e) =>
                    updateField("carbon_content_percent", e.target.value)
                  }
                />
              </div>
              <div className="space-y-1.5">
                <label className={labelClass}>Catalog H/C (&lt; 0.4) *</label>
                <input
                  type="number"
                  min={0}
                  max={0.3999}
                  step="0.0001"
                  className={inputClass}
                  value={form.hc_ratio}
                  onChange={(e) => updateField("hc_ratio", e.target.value)}
                />
                <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                  CSI catalog value. Rainbow uses a separate lab sample on this feedstock.
                </p>
              </div>
        </section>
      )}

      {rainbowOnly ? null : <section className={sectionClass}>
        <h3 className="text-lg font-semibold text-neutral-950">
          Lab status and dates
        </h3>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label className={labelClass}>Lab status *</label>
            <select
              className={inputClass}
              value={form.lab_status}
              onChange={(e) =>
                updateField(
                  "lab_status",
                  e.target.value as FeedstockLabStatus,
                )
              }
            >
              {LAB_STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className={labelClass}>Lab submission date *</label>
            <input
              type="date"
              className={inputClass}
              value={form.lab_submission_date}
              onChange={(e) =>
                updateField("lab_submission_date", e.target.value)
              }
            />
          </div>
          <div className="space-y-1.5">
            <label className={labelClass}>Lab analysis date *</label>
            <input
              type="date"
              className={inputClass}
              value={form.lab_analysis_date}
              onChange={(e) => updateField("lab_analysis_date", e.target.value)}
            />
          </div>
        </div>
      </section>}

      <section className={sectionClass}>
        <h3 className="text-lg font-semibold text-neutral-950">
          Preparation and methane compensation
        </h3>

        <div className="grid grid-cols-1 gap-4">
          <div className="space-y-1.5">
            <label className={labelClass}>
              Biomass preparation instruction
            </label>
            <textarea
              rows={3}
              className={inputClass}
              value={form.biomass_preparation_instruction}
              onChange={(e) =>
                updateField("biomass_preparation_instruction", e.target.value)
              }
              placeholder="Optional notes on drying, sizing, or pre-treatment."
            />
          </div>
          {rainbowOnly ? null : <div className="space-y-1.5 md:max-w-xl">
            <label className={labelClass}>
              Methane compensation strategy *
            </label>
            <select
              className={inputClass}
              value={form.methane_compensation_strategy}
              onChange={(e) =>
                updateField(
                  "methane_compensation_strategy",
                  e.target.value as MethaneCompensationStrategy,
                )
              }
            >
              {METHANE_STRATEGY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>}
        </div>
      </section>

      {rainbowOnly ? null : <section className={sectionClass}>
        <h3 className="text-lg font-semibold text-neutral-950">
          Lab report and GHG approval
        </h3>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <DocumentUploadSection
            title="Lab report *"
            hint="Upload the lab report as a PDF or image."
            upload={labReportUpload}
            onAddFiles={(files) => addFile(files, setLabReportUpload)}
            onRemoveSaved={() => removeSavedFile(setLabReportUpload)}
            onRemovePending={() => removePendingFile(setLabReportUpload)}
          />
          <DocumentUploadSection
            title="GHG avoidance approval - Optional"
            hint="Upload approval as a PDF or image."
            upload={ghgApprovalUpload}
            onAddFiles={(files) => addFile(files, setGhgApprovalUpload)}
            onRemoveSaved={() => removeSavedFile(setGhgApprovalUpload)}
            onRemovePending={() => removePendingFile(setGhgApprovalUpload)}
          />
        </div>
      </section>}

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className="flex justify-end gap-2 border-t border-neutral-100 pt-4">
        <button
          type="button"
          onClick={onCancel}
          disabled={loading}
          className="rounded-xl border border-neutral-200 px-4 py-2 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={handleSubmit}
          className="rounded-xl bg-brand-dark px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-dark-hover disabled:opacity-50"
        >
          {loading
            ? "Saving..."
            : isEdit
              ? "Save changes"
              : "Create feedstock"}
        </button>
      </div>
    </div>
  );
}
