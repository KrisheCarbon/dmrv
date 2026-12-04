"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import LocationPicker from "@/components/maps/Locationpicker";
import SiteBoundaryMap from "@/components/maps/SiteBoundaryMap";
import SignedStorageLink from "@/components/SignedStorageLink";
import { ZONE_DOCS_BUCKET, ORGANIZATION_DOCUMENT_ACCEPT } from "@/lib/privateStorage";
import { browserData } from "@/lib/awsDataBrowser";
import {
  deleteZoneDoc,
  fileNameFromZoneDocPath,
  uploadZoneDoc,
  uploadZoneOtherDoc,
  type ZoneDocType,
} from "@/lib/uploadZoneDocs";
import { createZone, listZoneClusterClaims, updateZone } from "./actions";
import { listClusters, listClusterVillages } from "../clusters/actions";
import { unwrapQuery } from "@/lib/queryResult";
import {
  affiliationFromZone,
  affiliationToSelectValue,
  buildZoneSavePayload,
  createEmptySiteDraft,
  EMPTY_AFFILIATION,
  extractSupervisorIds,
  formatSiteModel,
  splitClusterAssignments,
  validateZoneClusters,
  isSiteComplete,
  resolveSiteAffiliation,
  selectValueToAffiliation,
  siteToDraft,
  validateZoneCore,
  validateZoneSites,
  normalizeOtherDocumentPaths,
} from "./zoneLib";
import type { ZoneSavePayload } from "./zoneLib";
import type { ClusterVillageRecord } from "@krishecarbon/shared";
import type {
  AffiliationFields,
  ZoneClass,
  ZoneDetail,
  ZoneStatus,
  LocationValue,
  ZoneRegistry,
  ZoneSiteDraft,
  ZoneSiteModel,
} from "@/types";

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
const operationModelOptions: Array<{
  value: ZoneSiteModel;
  title: string;
  description: string;
  detail: string;
}> = [
  {
    value: "hub",
    title: "Hub",
    description: "Zone works from fixed project sites.",
    detail: "Next, choose the hub clusters, then register the sites.",
  },
  {
    value: "mobile",
    title: "Mobile",
    description: "Zone operates without fixed project sites.",
    detail: "Next, choose the clusters this mobile zone covers.",
  },
  {
    value: "both",
    title: "Hub + Mobile",
    description: "Zone has fixed sites and mobile operations.",
    detail: "Next, say which clusters are hub and which are mobile.",
  },
];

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

  const [zoneId, setZoneId] = useState<string | null>(data?.id ?? null);
  const [generatedZoneCode, setGeneratedZoneCode] = useState(
    data?.zone_code ?? null,
  );
  const [registryZoneId, setRegistryZoneId] = useState(
    data?.registry_zone_id ?? "",
  );
  const [registry, setRegistry] = useState<ZoneRegistry | "">(
    data?.registry ?? "",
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
  const [productionStartedOn, setProductionStartedOn] = useState(
    data?.production_started_on?.slice(0, 10) ?? "",
  );
  const [affiliation, setAffiliation] = useState(
    data ? affiliationFromZone(data) : EMPTY_AFFILIATION,
  );
  const [operationModel, setOperationModel] = useState<ZoneSiteModel | "">(
    data?.operation_model ?? "",
  );
  const [confirmedSites, setConfirmedSites] = useState<ZoneSiteDraft[]>(
    () => (data?.zone_sites ?? []).map(siteToDraft),
  );
  const [draftSites, setDraftSites] = useState<ZoneSiteDraft[]>([]);
  const [supervisorIds, setSupervisorIds] = useState<string[]>(() =>
    extractSupervisorIds(data?.zone_supervisors),
  );
  const initialClusters = splitClusterAssignments(
    data?.zone_clusters,
    data?.operation_model,
  );
  const [hubClusterIds, setHubClusterIds] = useState<string[]>(
    initialClusters.hub,
  );
  const [mobileClusterIds, setMobileClusterIds] = useState<string[]>(
    initialClusters.mobile,
  );
  const [villages, setVillages] = useState<ClusterVillageRecord[]>([]);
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
  const operationModelSectionRef = useRef<HTMLElement>(null);
  const previousOperationModel = useRef(operationModel);

  const usesHub = operationModel === "hub" || operationModel === "both";
  const sitesRequired = usesHub && hubClusterIds.length > 0;
  const selectedOperationModel = operationModelOptions.find(
    (option) => option.value === operationModel,
  );

  useEffect(() => {
    void listClusterVillages()
      .then((result) => {
        setVillages(unwrapQuery(result, "Failed to load villages"));
      })
      .catch(() => setVillages([]));
  }, []);

  useEffect(() => {
    const ready = sitesRequired && hubClusterIds.length > 0;
    if (ready && draftSites.length === 0) {
      setDraftSites([createEmptySiteDraft()]);
    }
    if (!sitesRequired) {
      setDraftSites([]);
      if (!isEdit) setConfirmedSites([]);
    }
  }, [sitesRequired, hubClusterIds.length, draftSites.length, isEdit]);

  useEffect(() => {
    if (previousOperationModel.current === operationModel) return;
    previousOperationModel.current = operationModel;
    if (!operationModel) return;

    const main = document.getElementById("admin-main-scroll");
    if (!main) return;

    requestAnimationFrame(() => {
      const maxScroll = Math.max(0, main.scrollHeight - main.clientHeight);
      if (main.scrollTop > maxScroll) {
        main.scrollTop = maxScroll;
      }

      operationModelSectionRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "auto",
      });
    });
  }, [operationModel]);

  function handleOperationModelChange(model: ZoneSiteModel) {
    if (model === operationModel) return;
    setOperationModel(model);
    setError(null);
    if (model === "hub") setMobileClusterIds([]);
    if (model === "mobile") setHubClusterIds([]);
  }

  function hubVillageIds() {
    const hub = new Set(hubClusterIds);
    return new Set(
      villages
        .filter((village) => hub.has(village.cluster_id))
        .map((village) => village.id),
    );
  }

  function pruneSiteVillages(sites: ZoneSiteDraft[]) {
    const allowed = hubVillageIds();
    return sites.map((site) => ({
      ...site,
      villageIds: site.villageIds.filter((id) => allowed.has(id)),
    }));
  }

  async function handleSave() {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setError(null);

    if (!registry) {
      setError("Select a registry: CSI or Rainbow.");
      setSaving(false);
      saveInFlight.current = false;
      return;
    }

    if (!zoneLocation || !operationModel) {
      setError("Zone location and operating model are required.");
      setSaving(false);
      saveInFlight.current = false;
      return;
    }

    const coreError = validateZoneCore({
      name,
      contactName,
      email,
      mobileNumber,
      productionStartedOn,
      zoneLocation,
      affiliation,
      operationModel,
      registry,
    });
    if (coreError) {
      setError(coreError);
      setSaving(false);
      saveInFlight.current = false;
      return;
    }

    const clusterError = validateZoneClusters(
      operationModel,
      hubClusterIds,
      mobileClusterIds,
    );
    if (clusterError) {
      setError(clusterError);
      setSaving(false);
      saveInFlight.current = false;
      return;
    }

    const sitesToSave = sitesRequired ? pruneSiteVillages(confirmedSites) : [];
    if (sitesRequired) {
      const sitesError = validateZoneSites(sitesToSave);
      if (sitesError) {
        setError(sitesError);
        setSaving(false);
        saveInFlight.current = false;
        return;
      }
    }

    try {
      const payload = buildZoneSavePayload({
        registryZoneId,
        registry,
        name,
        zoneClass,
        status,
        zoneLocation,
        contactName,
        email,
        mobileNumber,
        productionStartedOn,
        affiliation,
        operationModel,
        confirmedSites: sitesToSave,
        supervisorIds,
        hubClusterIds,
        mobileClusterIds,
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
          <div className="space-y-1">
            <label className={labelClass}>Registry *</label>
            <select
              className={`${inputClass} ${data?.registry ? "bg-neutral-50 text-neutral-700" : ""}`}
              value={registry}
              disabled={Boolean(data?.registry)}
              onChange={(e) =>
                setRegistry(e.target.value as ZoneRegistry | "")
              }
            >
              <option value="">Select registry</option>
              <option value="csi">CSI</option>
              <option value="rainbow">Rainbow</option>
              {registry === "both" ? (
                <option value="both">CSI + Rainbow (legacy)</option>
              ) : null}
            </select>
            <p className="text-xs text-neutral-500">
              {data?.registry
                ? "Locked. CSI and Rainbow use different production tables, so this cannot be changed after registration."
                : "Choose CSI or Rainbow now. This cannot be changed later because the two registries store different production data."}
            </p>
          </div>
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
          <p className={sectionEyebrowClass}>Contact</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Contact details
          </h3>
          <p className="mt-1 text-sm text-neutral-500">
            The main contact and operating location for this zone.
          </p>
        </div>
        <input
          placeholder="Contact name *"
          className={inputClass}
          value={contactName}
          onChange={(e) => setContactName(e.target.value)}
        />
        <div className="space-y-1.5">
          <label className={labelClass} htmlFor="production-started-on">
            Production start date
            {registry === "rainbow" || registry === "both" ? " *" : ""}
          </label>
          <input
            id="production-started-on"
            type="date"
            className={inputClass}
            value={productionStartedOn}
            onChange={(e) => setProductionStartedOn(e.target.value)}
          />
          <p className="text-xs text-neutral-500">
            The site composite sample is due 6 months after a production batch starts, or at 200 tonnes from each kiln's dry bulk density.
          </p>
        </div>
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
        <AffiliationSelect
          label="Affiliation"
          required
          value={affiliation}
          onChange={setAffiliation}
        />
        <div className="space-y-2">
          <label className={labelClass}>Zone location *</label>
          <LocationPicker
            value={zoneLocation}
            onChange={setZoneLocation}
          />
        </div>
      </section>

      <section
        ref={operationModelSectionRef}
        className={`${sectionClass} scroll-mt-6`}
      >
        <div>
          <p className={sectionEyebrowClass}>Model</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Operating model *
          </h3>
          <p className="mt-1 text-sm text-neutral-500">
            Choose how this zone operates. Clusters come next. Hub sites
            come after the hub clusters are chosen.
          </p>
        </div>
        <div
          role="radiogroup"
          aria-label="Operating model"
          className="grid gap-3 sm:grid-cols-3"
        >
          {operationModelOptions.map((option) => {
            const selected = operationModel === option.value;

            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => handleOperationModelChange(option.value)}
                className={`flex min-h-28 flex-col justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${
                  selected
                    ? "border-brand-dark-hover bg-white text-neutral-950 shadow-sm ring-2 ring-brand-green/25"
                    : "border-neutral-200 bg-white text-neutral-700 hover:border-neutral-400"
                }`}
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="font-semibold">{option.title}</span>
                  <span
                    className={`h-3 w-3 rounded-full border ${
                      selected
                        ? "border-brand-dark-hover bg-brand-green"
                        : "border-neutral-300 bg-white"
                    }`}
                  />
                </span>
                <span>
                  <span className="block leading-5 text-neutral-600">
                    {option.description}
                  </span>
                  <span className="mt-3 block text-xs font-medium text-neutral-500">
                    {option.detail}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {selectedOperationModel ? (
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-600">
            <span className="font-semibold text-neutral-950">
              {selectedOperationModel.title}
            </span>{" "}
            selected.{" "}
            {operationModel === "both"
              ? "Choose which clusters belong to the hub and which belong to mobile."
              : operationModel === "hub"
                ? "Choose the clusters that come under the hub."
                : "Choose the clusters this mobile zone covers."}
          </div>
        ) : null}
      </section>

      {operationModel ? (
        <ClusterAssignmentSection
          zoneId={zoneId}
          model={operationModel}
          hubIds={hubClusterIds}
          mobileIds={mobileClusterIds}
          onHubChange={setHubClusterIds}
          onMobileChange={setMobileClusterIds}
        />
      ) : null}

      {usesHub && hubClusterIds.length > 0 ? (
        <ProjectSitesSection
          confirmedSites={confirmedSites}
          onConfirmedChange={setConfirmedSites}
          draftSites={draftSites}
          onDraftChange={setDraftSites}
          required={confirmedSites.length === 0}
          villages={villages.filter((village) =>
            hubClusterIds.includes(village.cluster_id),
          )}
        />
      ) : usesHub ? (
        <section className={sectionClass}>
          <p className={sectionEyebrowClass}>Project sites</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Sites come after the hub clusters
          </h3>
          <p className="mt-1 text-sm text-neutral-500">
            Choose the clusters under the hub. Then add site 1, site 2, and
            the rest. Villages from those clusters can be added on each site,
            and that step can be left empty.
          </p>
        </section>
      ) : operationModel ? (
        <section className={`${sectionClass} space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className={sectionEyebrowClass}>Project sites</p>
              <h3 className="mt-1 text-lg font-semibold text-neutral-950">
                Not required for {formatSiteModel(operationModel)}
              </h3>
              <p className="mt-1 text-sm text-neutral-500">
                This keeps mobile-only zones simple. Switch back to Hub or
                Hub + Mobile if you need to manage fixed project sites.
              </p>
            </div>
            {confirmedSites.length > 0 ? (
              <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-700 ring-1 ring-neutral-200">
                {confirmedSites.length} saved in this form
              </span>
            ) : null}
          </div>
          {confirmedSites.length > 0 ? (
            <p className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-600">
              Saving as mobile removes the project sites on this zone.
              A site already used by a biomass collection stays until that
              collection is moved.
            </p>
          ) : null}
        </section>
      ) : null}

      <SupervisorSection ids={supervisorIds} onChange={setSupervisorIds} />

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

function AffiliationSelect({
  value,
  onChange,
  label = "Affiliation",
  required = false,
}: {
  value: AffiliationFields;
  onChange: (value: AffiliationFields) => void;
  label?: string;
  required?: boolean;
}) {
  const [partners, setPartners] = useState<
    Array<{ id: string; org_name: string }>
  >([]);

  useEffect(() => {
    let ignore = false;
    browserData()
      .then((db) =>
        db
          .from("partner_organizations")
          .select("id, org_name")
          .is("deleted_at", null)
          .order("org_name"),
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
    <div className="space-y-1">
      <label className={labelClass}>
        {label}
        {required ? " *" : ""}
      </label>
      <select
        className={inputClass}
        value={affiliationToSelectValue(value)}
        onChange={(e) => onChange(selectValueToAffiliation(e.target.value))}
      >
        <option value="">Select affiliation</option>
        <option value="individual">Individual contributor</option>
        <option value="krishe">From Krishe</option>
        {partners.map((p) => (
          <option key={p.id} value={p.id}>
            {p.org_name}
          </option>
        ))}
      </select>
    </div>
  );
}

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

function ClusterAssignmentSection({
  zoneId,
  model,
  hubIds,
  mobileIds,
  onHubChange,
  onMobileChange,
}: {
  zoneId?: string | null;
  model: ZoneSiteModel;
  hubIds: string[];
  mobileIds: string[];
  onHubChange: (ids: string[]) => void;
  onMobileChange: (ids: string[]) => void;
}) {
  const [clusters, setClusters] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [taken, setTaken] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const [clusterResult, claimResult] = await Promise.all([
          listClusters(),
          listZoneClusterClaims(),
        ]);
        const clusterRows = unwrapQuery(clusterResult, "Failed to load clusters");
        const claims = unwrapQuery(
          claimResult,
          "Failed to load cluster assignments",
        );
        setClusters(
          clusterRows.map((cluster) => ({
            id: cluster.id,
            name: cluster.name.trim() || "Unnamed cluster",
          })),
        );
        setTaken(
          new Map(
            claims
              .filter((claim) => claim.zone_id !== zoneId)
              .map((claim) => [claim.cluster_id, claim.zone_name]),
          ),
        );
      } catch {
        setClusters([]);
        setTaken(new Map());
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [zoneId]);

  const showHub = model === "hub" || model === "both";
  const showMobile = model === "mobile" || model === "both";

  return (
    <section className={sectionClass}>
      <div>
        <p className={sectionEyebrowClass}>Clusters</p>
        <h3 className="mt-1 text-lg font-semibold text-neutral-950">
          {model === "both"
            ? "Which clusters are hub, and which are mobile?"
            : model === "hub"
              ? "Which clusters come under the hub?"
              : "Which clusters does mobile cover?"}
        </h3>
        <p className="mt-1 text-sm text-neutral-500">
          A cluster can belong to one zone only. In this zone it is either hub
          or mobile, not both.
        </p>
      </div>
      {showHub ? (
        <ClusterPicker
          label="Hub clusters"
          help="These clusters sit under the hub for this zone."
          ids={hubIds}
          blockedIds={mobileIds}
          taken={taken}
          clusters={clusters}
          loading={loading}
          onChange={onHubChange}
        />
      ) : null}
      {showMobile ? (
        <ClusterPicker
          label="Mobile clusters"
          help="These clusters sit under mobile for this zone."
          ids={mobileIds}
          blockedIds={hubIds}
          taken={taken}
          clusters={clusters}
          loading={loading}
          onChange={onMobileChange}
        />
      ) : null}
    </section>
  );
}

function ClusterPicker({
  label,
  help,
  ids,
  blockedIds,
  taken,
  clusters,
  loading,
  onChange,
}: {
  label: string;
  help: string;
  ids: string[];
  blockedIds: string[];
  taken: Map<string, string>;
  clusters: Array<{ id: string; name: string }>;
  loading: boolean;
  onChange: (ids: string[]) => void;
}) {
  const blocked = new Set([...blockedIds, ...taken.keys()]);
  const selected = clusters.filter((cluster) => ids.includes(cluster.id));
  const available = clusters.filter(
    (cluster) => !ids.includes(cluster.id) && !blocked.has(cluster.id),
  );

  return (
    <div className="space-y-2">
      <div>
        <p className={labelClass}>{label} *</p>
        <p className="text-sm text-neutral-500">{help}</p>
      </div>
      <select
        className={inputClass}
        value=""
        disabled={loading || available.length === 0}
        onChange={(event) => {
          const value = event.target.value;
          if (value && !ids.includes(value)) onChange([...ids, value]);
          event.target.value = "";
        }}
      >
        <option value="">
          {loading
            ? "Loading clusters..."
            : available.length === 0
              ? "No clusters left to add"
              : "Add cluster..."}
        </option>
        {available.map((cluster) => (
          <option key={cluster.id} value={cluster.id}>
            {cluster.name}
          </option>
        ))}
      </select>
      {selected.length > 0 ? (
        <div className="flex flex-wrap gap-2 pt-1">
          {selected.map((cluster) => (
            <span
              key={cluster.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm text-neutral-800"
            >
              {cluster.name}
              <button
                type="button"
                onClick={() => onChange(ids.filter((id) => id !== cluster.id))}
                className="ml-0.5 rounded-full px-1 text-neutral-400 transition hover:bg-neutral-200 hover:text-neutral-700"
                aria-label={`Remove ${cluster.name}`}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">No clusters selected yet.</p>
      )}
    </div>
  );
}

function SupervisorSection({
  ids,
  onChange,
}: {
  ids: string[];
  onChange: (ids: string[]) => void;
}) {
  const [supervisors, setSupervisors] = useState<
    Array<{ id: string; full_name: string }>
  >([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchSupervisors() {
      setLoading(true);

      const db = await browserData();
      const { data } = await db
        .from("users")
        .select("id, full_name")
        .eq("role", "supervisor")
        .order("full_name");

      setSupervisors(
        (data ?? []).map((user) => ({
          id: user.id,
          full_name: user.full_name?.trim() || "Unnamed supervisor",
        })),
      );

      setLoading(false);
    }

    fetchSupervisors();
  }, []);

  const selectedSupervisors = supervisors.filter((supervisor) =>
    ids.includes(supervisor.id),
  );
  const availableSupervisors = supervisors.filter(
    (supervisor) => !ids.includes(supervisor.id),
  );

  function addSupervisor(supervisorId: string) {
    if (!supervisorId || ids.includes(supervisorId)) return;
    onChange([...ids, supervisorId]);
  }

  function removeSupervisor(supervisorId: string) {
    onChange(ids.filter((id) => id !== supervisorId));
  }

  return (
    <section className={sectionClass}>
      <div className="space-y-2">
        <div>
          <p className={sectionEyebrowClass}>Team</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Supervisors
          </h3>
          <p className="mt-0.5 text-xs text-neutral-500">
            Select one or more supervisors for this zone. They can also
            operate any kontikki at this site.
          </p>
        </div>

        <select
          className={inputClass}
          value=""
          disabled={loading || availableSupervisors.length === 0}
          onChange={(e) => {
            addSupervisor(e.target.value);
            e.target.value = "";
          }}
        >
          <option value="">
            {loading
              ? "Loading supervisors..."
              : availableSupervisors.length === 0
                ? selectedSupervisors.length > 0
                  ? "All supervisors selected"
                  : "No supervisors available"
                : "Add supervisor..."}
          </option>
          {availableSupervisors.map((supervisor) => (
            <option key={supervisor.id} value={supervisor.id}>
              {supervisor.full_name}
            </option>
          ))}
        </select>

        {selectedSupervisors.length > 0 ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {selectedSupervisors.map((supervisor) => (
              <span
                key={supervisor.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm text-neutral-800"
              >
                <span className="text-neutral-500" aria-hidden>
                  &#9679;
                </span>
                {supervisor.full_name}
                <button
                  type="button"
                  onClick={() => removeSupervisor(supervisor.id)}
                  className="ml-0.5 rounded-full px-1 text-neutral-400 transition hover:bg-neutral-200 hover:text-neutral-700"
                  aria-label={`Remove ${supervisor.full_name}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-neutral-500">No supervisors selected yet.</p>
        )}

        {!loading && supervisors.length === 0 ? (
          <p className="text-xs text-amber-700">
            No supervisor accounts found. Add supervisors under Users first.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function VillagePicker({
  villages,
  ids,
  onChange,
}: {
  villages: ClusterVillageRecord[];
  ids: string[];
  onChange: (ids: string[]) => void;
}) {
  const selected = villages.filter((village) => ids.includes(village.id));
  const available = villages.filter((village) => !ids.includes(village.id));

  return (
    <div className="space-y-2">
      <div>
        <p className={labelClass}>Villages</p>
        <p className="text-sm text-neutral-500">
          Optional. These are the villages in the hub clusters chosen above.
        </p>
      </div>
      <select
        className={inputClass}
        value=""
        disabled={available.length === 0}
        onChange={(event) => {
          const value = event.target.value;
          if (value && !ids.includes(value)) onChange([...ids, value]);
          event.target.value = "";
        }}
      >
        <option value="">
          {villages.length === 0
            ? "No villages in the hub clusters"
            : available.length === 0
              ? "All of those villages are added"
              : "Add a village..."}
        </option>
        {available.map((village) => (
          <option key={village.id} value={village.id}>
            {village.village_name}
            {village.cluster_name ? ` · ${village.cluster_name}` : ""}
          </option>
        ))}
      </select>
      {selected.length > 0 ? (
        <div className="flex flex-wrap gap-2 pt-1">
          {selected.map((village) => (
            <span
              key={village.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-sm text-neutral-800"
            >
              {village.village_name}
              <button
                type="button"
                onClick={() => onChange(ids.filter((id) => id !== village.id))}
                className="ml-0.5 rounded-full px-1 text-neutral-400"
                aria-label={`Remove ${village.village_name}`}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ProjectSitesSection({
  confirmedSites,
  onConfirmedChange,
  draftSites,
  onDraftChange,
  required,
  villages,
}: {
  confirmedSites: ZoneSiteDraft[];
  onConfirmedChange: (sites: ZoneSiteDraft[]) => void;
  draftSites: ZoneSiteDraft[];
  onDraftChange: (
    sites:
      | ZoneSiteDraft[]
      | ((current: ZoneSiteDraft[]) => ZoneSiteDraft[]),
  ) => void;
  required?: boolean;
  villages: ClusterVillageRecord[];
}) {
  function updateDraft(clientId: string, patch: Partial<ZoneSiteDraft>) {
    onDraftChange((current) =>
      current.map((s) =>
        s.clientId === clientId ? { ...s, ...patch } : s,
      ),
    );
  }

  function confirmSite(clientId: string) {
    const site = draftSites.find((s) => s.clientId === clientId);
    if (!site || !isSiteComplete(site)) return;
    onConfirmedChange([...confirmedSites, site]);
    const remaining = draftSites.filter((s) => s.clientId !== clientId);
    onDraftChange(
      remaining.length > 0 ? remaining : [createEmptySiteDraft()],
    );
  }

  function editSite(clientId: string) {
    const site = confirmedSites.find((s) => s.clientId === clientId);
    if (!site) return;
    onConfirmedChange(
      confirmedSites.filter((s) => s.clientId !== clientId),
    );
    const hasEmptyDraft =
      draftSites.length === 1 &&
      !draftSites[0].site_name.trim() &&
      !draftSites[0].site_location &&
      draftSites[0].boundaryPoints.length === 0;
    onDraftChange(
      hasEmptyDraft ? [site] : [site, ...draftSites],
    );
  }

  function removeSite(clientId: string) {
    onConfirmedChange(
      confirmedSites.filter((s) => s.clientId !== clientId),
    );
  }

  function removeDraft(clientId: string) {
    const remaining = draftSites.filter((s) => s.clientId !== clientId);
    onDraftChange(
      remaining.length > 0 ? remaining : [createEmptySiteDraft()],
    );
  }

  return (
    <section className={`${sectionClass}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={sectionEyebrowClass}>Project sites</p>
          <h3 className="mt-1 text-lg font-semibold text-neutral-950">
            Project sites{required ? " *" : ""}
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            Draw each site as a polygon. A kiln run is accepted only inside that boundary. Save each site, then submit the zone once at the bottom.
          </p>
        </div>
        
        {confirmedSites.length > 0 ? (
          <span className="rounded-full bg-brand-green/10 px-3 py-1 text-xs font-medium text-brand-dark ring-1 ring-brand-green/30">
            {confirmedSites.length} ready
          </span>
        ) : null}
      </div>

      {confirmedSites.length > 0 ? (
        <div className="space-y-2">
          {confirmedSites.map((site, index) => {
            const location = site.site_location;
            return (
              <div
                key={site.clientId}
                className="rounded-xl border border-neutral-200 bg-white p-4 text-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 mb-1">
                  <p className="font-medium">
                    Site {index + 1}: {site.site_name}
                  </p>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-brand-green/10 px-2.5 py-1 text-xs font-medium text-brand-dark ring-1 ring-brand-green/30">
                      Ready
                    </span>
                    <button
                      type="button"
                      onClick={() => editSite(site.clientId)}
                      className="rounded-full px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSite(site.clientId)}
                      className="rounded-full px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <p className="text-slate-500">
                  {resolveSiteAffiliation(site)} · {site.site_manager_name}
                  {site.villageIds.length
                    ? ` · ${site.villageIds.length} village${site.villageIds.length === 1 ? "" : "s"}`
                    : ""}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {location?.place_name ??
                    (location
                      ? `${location.lat}, ${location.lng}`
                      : "No location")}
                  {" · "}
                  {site.boundaryPoints.length >= 3
                    ? `${site.boundaryPoints.length} boundary corners`
                    : "Boundary not drawn"}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="space-y-4">
        {draftSites.map((site, index) => {
          const siteNumber = confirmedSites.length + index + 1;
          const complete = isSiteComplete(site);

          return (
            <div
              key={site.clientId}
              className="space-y-4 rounded-xl border border-neutral-200 bg-white p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-medium text-slate-700">
                  Site {siteNumber}
                </h4>
                {draftSites.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => removeDraft(site.clientId)}
                    className="rounded-full px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    Remove
                  </button>
                ) : null}
              </div>

              <input
                placeholder="Site name *"
                className={inputClass}
                value={site.site_name}
                onChange={(e) =>
                  updateDraft(site.clientId, { site_name: e.target.value })
                }
              />
              <VillagePicker
                villages={villages}
                ids={site.villageIds}
                onChange={(villageIds) =>
                  updateDraft(site.clientId, { villageIds })
                }
              />
              <div className="space-y-1">
                <label className={labelClass}>Site boundary *</label>
                <p className="text-sm text-slate-500">
                  Tap the map to trace the site. The kiln must run inside this polygon.
                </p>
                <SiteBoundaryMap
                  points={site.boundaryPoints}
                  focus={
                    site.site_location
                      ? { lat: site.site_location.lat, lng: site.site_location.lng }
                      : null
                  }
                  onChange={(boundaryPoints) =>
                    updateDraft(site.clientId, { boundaryPoints })
                  }
                />
              </div>
              <div className="space-y-1">
                <label className={labelClass}>Site location *</label>
                <LocationPicker
                  value={site.site_location}
                  onChange={(loc) =>
                    updateDraft(site.clientId, { site_location: loc })
                  }
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  placeholder="Site manager name *"
                  className={inputClass}
                  value={site.site_manager_name}
                  onChange={(e) =>
                    updateDraft(site.clientId, {
                      site_manager_name: e.target.value,
                    })
                  }
                />
                <input
                  type="email"
                  placeholder="Site manager email *"
                  className={inputClass}
                  value={site.site_manager_email}
                  onChange={(e) =>
                    updateDraft(site.clientId, {
                      site_manager_email: e.target.value,
                    })
                  }
                />
                <input
                  placeholder="Site manager mobile *"
                  className={inputClass}
                  value={site.site_manager_mobile}
                  onChange={(e) =>
                    updateDraft(site.clientId, {
                      site_manager_mobile: e.target.value,
                    })
                  }
                />
              </div>
              <AffiliationSelect
                label="Site affiliation"
                required
                value={site}
                onChange={(aff) => updateDraft(site.clientId, aff)}
              />
              {complete ? (
                <button
                  type="button"
                  onClick={() => confirmSite(site.clientId)}
                  className="rounded-lg bg-neutral-950 px-4 py-2 text-sm font-medium text-white transition hover:bg-neutral-800"
                >
                  Save site
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => onDraftChange([...draftSites, createEmptySiteDraft()])}
        className="rounded-lg border border-neutral-200 bg-white px-4 py-2 text-sm font-medium text-neutral-700 transition hover:border-neutral-400 hover:bg-neutral-50"
      >
        + Add site
      </button>
    </section>
  );
}
