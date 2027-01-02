"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import LocationPicker from "@/components/maps/Locationpicker";
import SignedStorageLink from "@/components/SignedStorageLink";
import { ZONE_DOCS_BUCKET, ORGANIZATION_DOCUMENT_ACCEPT } from "@/lib/privateStorage";
import {
  deleteZoneDoc,
  fileNameFromZoneDocPath,
  uploadZoneDoc,
  uploadZoneOtherDoc,
  type ZoneDocType,
} from "@/lib/uploadZoneDocs";
import { createZone, updateZone } from "./actions";
import { unwrapQuery } from "@/lib/queryResult";
import { buildZoneSavePayload, validateZoneCore, normalizeOtherDocumentPaths } from "./zoneLib";
import type { ZoneSavePayload } from "./zoneLib";
import type { ZoneClass, ZoneDetail, ZoneStatus, LocationValue } from "@/types";

interface ZoneFormProps {
  mode: "create" | "edit";
  data?: ZoneDetail;
  onCancel?: () => void;
}

const sectionClass = "space-y-4 border-t border-neutral-100 pt-6 first:border-t-0 first:pt-0";
const inputClass =
  "w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-brand-green focus:ring-2 focus:ring-brand-green/20";
const labelClass = "text-sm font-medium text-neutral-800";
const sectionEyebrowClass =
  "text-xs font-medium uppercase tracking-[0.18em] text-neutral-500";
type ZoneDocState = {
  pendingFile: File | null;
  existingUrl: string | null;
  removed: boolean;
};

function createDocState(existingPath?: string | null): ZoneDocState {
  return {
    pendingFile: null,
    existingUrl: existingPath ?? null,
    removed: false,
  };
}

async function resolveDocumentUrl(
  doc: ZoneDocState,
  zoneId: string,
  type: ZoneDocType,
  savedPath?: string | null,
): Promise<string | null | undefined> {
  if (doc.pendingFile) {
    if (savedPath) {
      await deleteZoneDoc({ path: savedPath }).catch(() => undefined);
    }
    return uploadZoneDoc({
      file: doc.pendingFile,
      zoneId,
      type,
    });
  }

  if (doc.removed) {
    if (savedPath) {
      await deleteZoneDoc({ path: savedPath }).catch(() => undefined);
    }
    return null;
  }

  return undefined;
}

type PendingOtherDocument = {
  clientId: string;
  file: File;
};

async function resolveOtherDocumentUrls(
  zoneId: string,
  savedPaths: string[],
  pendingFiles: PendingOtherDocument[],
  removedPaths: string[],
): Promise<string[] | undefined> {
  if (pendingFiles.length === 0 && removedPaths.length === 0) {
    return undefined;
  }

  for (const path of removedPaths) {
    await deleteZoneDoc({ path }).catch(() => undefined);
  }

  const remaining = savedPaths.filter((path) => !removedPaths.includes(path));
  const uploaded = await Promise.all(
    pendingFiles.map(({ file }) =>
      uploadZoneOtherDoc({ file, zoneId }),
    ),
  );

  return [...remaining, ...uploaded];
}

async function buildDocumentPatch(
  zoneId: string,
  docs: {
    contract: ZoneDocState;
    trainingCert: ZoneDocState;
  },
  saved: {
    contractUrl?: string | null;
    trainingCertUrl?: string | null;
  },
  otherDocs: {
    savedPaths: string[];
    pendingFiles: PendingOtherDocument[];
    removedPaths: string[];
  },
): Promise<Partial<ZoneSavePayload>> {
  const patch: Partial<ZoneSavePayload> = {};

  const contractUrl = await resolveDocumentUrl(
    docs.contract,
    zoneId,
    "contract",
    saved.contractUrl,
  );
  if (contractUrl !== undefined) patch.contract_url = contractUrl;

  const trainingCertUrl = await resolveDocumentUrl(
    docs.trainingCert,
    zoneId,
    "training_cert",
    saved.trainingCertUrl,
  );
  if (trainingCertUrl !== undefined) patch.training_cert_url = trainingCertUrl;

  const otherDocumentUrls = await resolveOtherDocumentUrls(
    zoneId,
    otherDocs.savedPaths,
    otherDocs.pendingFiles,
    otherDocs.removedPaths,
  );
  if (otherDocumentUrls !== undefined) {
    patch.other_document_urls = otherDocumentUrls;
    patch.other_document_url = null;
  }

  return patch;
}

export default function ZoneForm({
  mode,
  data,
  onCancel,
}: ZoneFormProps) {
  const router = useRouter();
  const isEdit = mode === "edit";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const zoneId = data?.id ?? null;
  const generatedZoneCode = data?.zone_code ?? null;
  const [registryZoneId, setRegistryZoneId] = useState(
    data?.registry_zone_id ?? "",
  );
  const [name, setName] = useState(data?.name ?? "");
  const [zoneClass, setZoneClass] = useState<ZoneClass>(
    (data?.zone_class as ZoneClass) ?? "artisan_pro",
  );
  const [status, setStatus] = useState<ZoneStatus>(
    (data?.status as ZoneStatus) ?? "active",
  );
  const [zoneLocation, setZoneLocation] =
    useState<LocationValue | null>(data?.zone_location ?? null);
  const [contactName, setContactName] = useState(data?.contact_name ?? "");
  const [email, setEmail] = useState(data?.email ?? "");
  const [mobileNumber, setMobileNumber] = useState(data?.mobile_number ?? "");
  const [contractDoc, setContractDoc] = useState(() =>
    createDocState(data?.contract_url),
  );
  const [trainingCertDoc, setTrainingCertDoc] = useState(() =>
    createDocState(data?.training_cert_url),
  );
  const [savedOtherDocumentPaths] = useState(() =>
    normalizeOtherDocumentPaths(data ?? {}),
  );
  const [pendingOtherDocuments, setPendingOtherDocuments] = useState<
    PendingOtherDocument[]
  >([]);
  const [removedOtherDocumentPaths, setRemovedOtherDocumentPaths] = useState<
    string[]
  >([]);
  const saveInFlight = useRef(false);

  async function handleSave() {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setError(null);

    if (!zoneLocation) {
      setError("Zone location is required.");
      setSaving(false);
      saveInFlight.current = false;
      return;
    }

    const coreError = validateZoneCore({
      name,
      contactName,
      email,
      mobileNumber,
      zoneLocation,
    });
    if (coreError) {
      setError(coreError);
      setSaving(false);
      saveInFlight.current = false;
      return;
    }

    try {
      const payload = buildZoneSavePayload({
        registryZoneId,
        name,
        zoneClass,
        status,
        zoneLocation,
        contactName,
        email,
        mobileNumber,
        contractUrl: data?.contract_url,
        trainingCertUrl: data?.training_cert_url,
        otherDocumentUrls: normalizeOtherDocumentPaths(data ?? {}),
      });

      if (isEdit && zoneId) {
        const docPatch = await buildDocumentPatch(
          zoneId,
          {
            contract: contractDoc,
            trainingCert: trainingCertDoc,
          },
          {
            contractUrl: data?.contract_url,
            trainingCertUrl: data?.training_cert_url,
          },
          {
            savedPaths: savedOtherDocumentPaths,
            pendingFiles: pendingOtherDocuments,
            removedPaths: removedOtherDocumentPaths,
          },
        );
        Object.assign(payload, docPatch);
        unwrapQuery(
          await updateZone(zoneId, payload),
          "Failed to save zone",
        );
        router.push(`/network/zones/${zoneId}`);
        return;
      }

      const result = await createZone(payload);
      const docPatch = await buildDocumentPatch(
        result.id,
        {
          contract: contractDoc,
          trainingCert: trainingCertDoc,
        },
        {},
        {
          savedPaths: savedOtherDocumentPaths,
          pendingFiles: pendingOtherDocuments,
          removedPaths: removedOtherDocumentPaths,
        },
      );
      if (Object.keys(docPatch).length > 0) {
        unwrapQuery(
          await updateZone(result.id, docPatch),
          "Failed to save zone",
        );
      }
      router.push(`/network/zones/${result.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save zone");
      setSaving(false);
      saveInFlight.current = false;
    }
  }

  return (
    <div className="space-y-6 rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm shadow-neutral-200/40">
      <section className={sectionClass}>
        <div>
          <p className={sectionEyebrowClass}>Zone</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Zone details
          </h3>
          <p className="mt-1 text-sm text-neutral-500">
            Core identity and registration information.
          </p>
        </div>

        {generatedZoneCode ? (
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3">
            <p className="text-xs text-neutral-500">Generated zone ID</p>
            <p className="text-sm font-medium font-mono">{generatedZoneCode}</p>
          </div>
        ) : (
          <p className="text-xs text-neutral-500">
            A system-generated zone ID (e.g. BP-…) is assigned when you save.
          </p>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <input
            placeholder="Registry zone ID (optional)"
            className={inputClass}
            value={registryZoneId}
            onChange={(e) => setRegistryZoneId(e.target.value)}
          />
          <input
            placeholder="Zone name *"
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <select
            className={inputClass}
            value={zoneClass}
            onChange={(e) =>
              setZoneClass(e.target.value as ZoneClass)
            }
          >
            <option value="artisan_pro">Artisan Pro</option>
            <option value="csink">CSink</option>
            <option value="not_registered">Not Registered</option>
          </select>
          <div className="space-y-1">
            <label className={labelClass}>Status *</label>
            <select
              className={inputClass}
              value={status}
              onChange={(e) => setStatus(e.target.value as ZoneStatus)}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>
      </section>

      <section className={`${sectionClass}`}>
        <div>
          <p className={sectionEyebrowClass}>Zone head</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Zone head
          </h3>
          <p className="mt-1 text-sm text-neutral-500">
            The person who heads this zone and where the zone is.
          </p>
        </div>
        <input
          placeholder="Zone head name *"
          className={inputClass}
          value={contactName}
          onChange={(e) => setContactName(e.target.value)}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <input
            type="email"
            placeholder="Email *"
            className={inputClass}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <input
            placeholder="Mobile number *"
            className={inputClass}
            value={mobileNumber}
            onChange={(e) => setMobileNumber(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <label className={labelClass}>Zone location *</label>
          <LocationPicker
            value={zoneLocation}
            onChange={setZoneLocation}
          />
        </div>
      </section>

      <section className={`${sectionClass}`}>
        <div>
          <p className={sectionEyebrowClass}>Files</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Documents{isEdit ? "" : " (optional)"}
          </h3>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <DocumentUpload
            label="Contract"
            doc={contractDoc}
            onFileChange={(file) =>
              setContractDoc((current) => ({
                ...current,
                pendingFile: file,
                removed: false,
              }))
            }
            onRemove={() =>
              setContractDoc((current) => ({
                ...current,
                pendingFile: null,
                removed: true,
              }))
            }
          />
          <DocumentUpload
            label="Training certification"
            doc={trainingCertDoc}
            onFileChange={(file) =>
              setTrainingCertDoc((current) => ({
                ...current,
                pendingFile: file,
                removed: false,
              }))
            }
            onRemove={() =>
              setTrainingCertDoc((current) => ({
                ...current,
                pendingFile: null,
                removed: true,
              }))
            }
          />
          <div className="sm:col-span-2">
            <MultiDocumentUpload
              label="Other documents"
              savedPaths={savedOtherDocumentPaths.filter(
                (path) => !removedOtherDocumentPaths.includes(path),
              )}
              pendingFiles={pendingOtherDocuments}
              onAddFiles={(files) => {
                setPendingOtherDocuments((current) => [
                  ...current,
                  ...Array.from(files).map((file) => ({
                    clientId: crypto.randomUUID(),
                    file,
                  })),
                ]);
              }}
              onRemoveSaved={(path) =>
                setRemovedOtherDocumentPaths((current) =>
                  current.includes(path) ? current : [...current, path],
                )
              }
              onRemovePending={(clientId) =>
                setPendingOtherDocuments((current) =>
                  current.filter((item) => item.clientId !== clientId),
                )
              }
            />
          </div>
        </div>
      </section>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <div className="flex justify-end gap-2 border-t border-neutral-100 pt-4">
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="rounded-xl border border-neutral-200 px-4 py-2 text-sm font-medium text-neutral-700 transition hover:bg-neutral-50"
          >
            Cancel
          </button>
        ) : null}
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="rounded-xl bg-brand-dark px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-dark-hover disabled:opacity-50"
        >
          {saving ? "Saving..." : isEdit ? "Save changes" : "Create zone"}
        </button>
      </div>
    </div>
  );
}

// --- Inline sub-components ---

function MultiDocumentUpload({
  label,
  savedPaths,
  pendingFiles,
  onAddFiles,
  onRemoveSaved,
  onRemovePending,
}: {
  label: string;
  savedPaths: string[];
  pendingFiles: PendingOtherDocument[];
  onAddFiles: (files: FileList) => void;
  onRemoveSaved: (path: string) => void;
  onRemovePending: (clientId: string) => void;
}) {
  const inputKey = useRef(0);
  const hasAttachments = savedPaths.length > 0 || pendingFiles.length > 0;

  function handleAddFiles(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files?.length) {
      onAddFiles(event.target.files);
      inputKey.current += 1;
    }
  }

  return (
    <div>
      <label className="mb-1.5 block text-[11px] uppercase tracking-wide text-slate-600">
        {label}
      </label>
      {hasAttachments ? (
        <div className="mb-3 space-y-2">
          {savedPaths.map((path) => (
            <div
              key={path}
              className="flex items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white px-4 py-3"
            >
              <div className="min-w-0">
                <SignedStorageLink
                  bucket={ZONE_DOCS_BUCKET}
                  path={path}
                  className="truncate text-sm font-medium text-brand-dark hover:underline"
                >
                  {fileNameFromZoneDocPath(path)}
                </SignedStorageLink>
                <p className="mt-1 text-xs text-neutral-500">Saved document</p>
              </div>
              <button
                type="button"
                onClick={() => onRemoveSaved(path)}
                className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50"
              >
                Remove
              </button>
            </div>
          ))}
          {pendingFiles.map((item) => (
            <div
              key={item.clientId}
              className="flex items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-neutral-900">
                  {item.file.name}
                </p>
                <p className="mt-1 text-xs text-neutral-500">
                  Ready to upload on save
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRemovePending(item.clientId)}
                className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <label className="group flex min-h-28 cursor-pointer items-center justify-between gap-4 rounded-xl border border-dashed border-neutral-300 bg-white px-5 py-4 transition hover:border-neutral-500 hover:bg-neutral-50">
        <span className="min-w-0 text-left">
          <span className="block text-sm font-medium text-neutral-800">
            {hasAttachments ? "Add more documents" : "Select files or drag and drop here"}
          </span>
          <span className="mt-1 block text-xs text-neutral-500">
            PDF or image (JPG, PNG, WEBP). Multiple allowed.
          </span>
        </span>
        <span className="shrink-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-neutral-800 shadow-sm">
          Upload
        </span>
        <input
          key={inputKey.current}
          type="file"
          multiple
          accept={ORGANIZATION_DOCUMENT_ACCEPT}
          onChange={handleAddFiles}
          className="hidden"
        />
      </label>
    </div>
  );
}

function DocumentUpload({
  label,
  doc,
  onFileChange,
  onRemove,
}: {
  label: string;
  doc: ZoneDocState;
  onFileChange: (file: File | null) => void;
  onRemove: () => void;
}) {
  const inputKey = useRef(0);
  const hasAttachment =
    !doc.removed && Boolean(doc.pendingFile || doc.existingUrl);
  const displayName = doc.pendingFile
    ? doc.pendingFile.name
    : doc.existingUrl
      ? fileNameFromZoneDocPath(doc.existingUrl)
      : null;

  function handleRemove() {
    inputKey.current += 1;
    onRemove();
  }

  return (
    <div>
      <label className="mb-1.5 block text-[11px] uppercase tracking-wide text-slate-600">
        {label}
      </label>
      {hasAttachment ? (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white px-4 py-3">
          <div className="min-w-0">
            {doc.pendingFile ? (
              <p className="truncate text-sm font-medium text-neutral-900">
                {displayName}
              </p>
            ) : doc.existingUrl ? (
              <SignedStorageLink
                bucket={ZONE_DOCS_BUCKET}
                path={doc.existingUrl}
                className="truncate text-sm font-medium text-brand-dark hover:underline"
              >
                {displayName}
              </SignedStorageLink>
            ) : null}
            <p className="mt-1 text-xs text-neutral-500">
              {doc.pendingFile ? "Ready to upload on save" : "Saved document"}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRemove}
            className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-50"
          >
            Remove
          </button>
        </div>
      ) : null}
      <label className="group flex min-h-28 cursor-pointer items-center justify-between gap-4 rounded-xl border border-dashed border-neutral-300 bg-white px-5 py-4 transition hover:border-neutral-500 hover:bg-neutral-50">
        <span className="min-w-0 text-left">
          <span className="block text-sm font-medium text-neutral-800">
            {hasAttachment ? "Replace document" : "Select file or drag and drop here"}
          </span>
          <span className="mt-1 block text-xs text-neutral-500">
            PDF or image (JPG, PNG, WEBP)
          </span>
        </span>
        <span className="shrink-0 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-neutral-800 shadow-sm">
          Upload
        </span>
        <input
          key={inputKey.current}
          type="file"
          accept={ORGANIZATION_DOCUMENT_ACCEPT}
          onChange={(e: ChangeEvent<HTMLInputElement>) =>
            onFileChange(e.target.files?.[0] ?? null)
          }
          className="hidden"
        />
      </label>
    </div>
  );
}
