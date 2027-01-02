import { feedstockOptionLabel } from "@krishecarbon/shared";
import type {
  FeedstockDetail,
  FeedstockLabStatus,
  FeedstockClusterRef,
  MethaneCompensationStrategy,
} from "@/types";
import { buildSearchIndex } from "@/lib/searchIndex";

export { feedstockOptionLabel };

export type FeedstockSavePayload = {
  name?: string | null;
  biomass_type: string;
  cluster_id: string;
  feedstock_class?: "woody" | "other" | null;
  yield_ratio?: number | null;
  carbon_content_percent?: number | null;
  hc_ratio?: number | null;
  lab_status?: FeedstockLabStatus;
  lab_submission_date?: string | null;
  lab_analysis_date?: string | null;
  biomass_preparation_instruction?: string | null;
  methane_compensation_strategy?: MethaneCompensationStrategy | null;
  lab_report_doc_url?: string | null;
  lab_report_image_url?: string | null;
  ghg_avoidance_approval_doc_url?: string | null;
  ghg_avoidance_approval_image_url?: string | null;
};

export type FeedstockUpdatePayload = Partial<FeedstockSavePayload>;

export const LAB_STATUS_OPTIONS: {
  value: FeedstockLabStatus;
  label: string;
}[] = [
  { value: "estimated", label: "Estimated" },
  { value: "waiting_for_results", label: "Waiting for results" },
  { value: "analysis_completed", label: "Analysis completed" },
  { value: "superseded", label: "Superseded" },
];

export const METHANE_STRATEGY_OPTIONS: {
  value: MethaneCompensationStrategy;
  label: string;
}[] = [
  {
    value: "offsetting_from_scp_fraction",
    label: "Offsetting from SCP fraction",
  },
  {
    value: "csi_approved_avoidance_of_ghg",
    label: "CSI approved avoidance of GHG",
  },
];

export function formatLabStatus(status?: FeedstockLabStatus | string | null) {
  const match = LAB_STATUS_OPTIONS.find((option) => option.value === status);
  return match?.label ?? status ?? "—";
}

export function formatMethaneStrategy(
  strategy?: MethaneCompensationStrategy | string | null,
) {
  const match = METHANE_STRATEGY_OPTIONS.find(
    (option) => option.value === strategy,
  );
  return match?.label ?? strategy ?? "—";
}

export function resolveFeedstockCluster(
  feedstock: Pick<FeedstockDetail, "cluster" | "cluster_id">,
): FeedstockClusterRef | null {
  const cluster = Array.isArray(feedstock.cluster)
    ? feedstock.cluster[0]
    : feedstock.cluster;

  if (cluster?.id) {
    return cluster;
  }

  if (feedstock.cluster_id) {
    return { id: feedstock.cluster_id };
  }

  return null;
}

export function clusterLabel(cluster: FeedstockClusterRef | null): string {
  if (!cluster) return "—";
  return cluster.name?.trim() || cluster.id;
}

export function feedstockSearchIndex(feedstock: FeedstockDetail): string {
  const cluster = resolveFeedstockCluster(feedstock);
  return buildSearchIndex(
    feedstock.id,
    feedstock.name,
    feedstockOptionLabel(feedstock),
    feedstock.biomass_type,
    feedstock.feedstock_class,
    clusterLabel(cluster),
    cluster?.name,
    cluster?.id,
    feedstock.cluster_id,
    feedstock.lab_status,
    formatLabStatus(feedstock.lab_status),
    feedstock.carbon_content_percent,
    feedstock.hc_ratio,
    feedstock.biomass_preparation_instruction,
    feedstock.methane_compensation_strategy,
    formatMethaneStrategy(feedstock.methane_compensation_strategy),
    feedstock.lab_submission_date,
    feedstock.lab_analysis_date,
    formatDate(feedstock.lab_submission_date),
    formatDate(feedstock.lab_analysis_date),
    feedstock.created_at,
    feedstock.updated_at,
  );
}

export function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString();
}
