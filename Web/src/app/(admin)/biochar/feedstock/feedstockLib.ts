import type {
  FeedstockDetail,
  FeedstockLabStatus,
  FeedstockZoneRef,
  MethaneCompensationStrategy,
} from "@/types";
import { buildSearchIndex } from "@/lib/searchIndex";

export type FeedstockSavePayload = {
  biomass_type: string;
  zone_id: string;
  biochar_bulk_density_kg_m3: number;
  density_run_1_kg_m3?: number | null;
  density_run_2_kg_m3?: number | null;
  density_run_3_kg_m3?: number | null;
  density_video_url?: string | null;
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

export function resolveFeedstockZone(
  feedstock: Pick<FeedstockDetail, "zone" | "zone_id">,
): FeedstockZoneRef | null {
  const zone = Array.isArray(feedstock.zone)
    ? feedstock.zone[0]
    : feedstock.zone;

  if (zone?.id) {
    return zone;
  }

  if (feedstock.zone_id) {
    return { id: feedstock.zone_id };
  }

  return null;
}

export function zoneLabel(zone: FeedstockZoneRef | null) {
  if (!zone) return "—";
  if (zone.name && zone.zone_code) {
    return `${zone.name} (${zone.zone_code})`;
  }
  return zone.name ?? zone.zone_code ?? zone.id;
}

export function feedstockSearchIndex(feedstock: FeedstockDetail): string {
  const zone = resolveFeedstockZone(feedstock);
  return buildSearchIndex(
    feedstock.id,
    feedstock.biomass_type,
    zoneLabel(zone),
    zone?.name,
    zone?.zone_code,
    zone?.id,
    feedstock.zone_id,
    feedstock.lab_status,
    formatLabStatus(feedstock.lab_status),
    feedstock.biochar_bulk_density_kg_m3,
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
