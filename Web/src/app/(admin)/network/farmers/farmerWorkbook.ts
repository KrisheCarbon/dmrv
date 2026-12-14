import type { ExcelSheet } from "@/components/DownloadExcelButton";
import { excelEntryColumns } from "@/lib/excelEntry";
import {
  soilTestStatusLabel,
  type FarmFieldRecord,
  type FarmerConsentRecord,
  type SoilReportRecord,
  type SoilTestRecord,
} from "@krishecarbon/shared";
import type { FarmDetail } from "@/types";

export interface FarmerExportRow extends FarmDetail {
  profile_complete?: boolean;
  latest_sample_status?: string | null;
  has_report?: boolean;
  has_biomass?: boolean;
}

function text(value: unknown): string | null {
  if (value == null) return null;
  const cleaned = String(value).trim();
  return cleaned || null;
}

function day(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

function yesNo(value: boolean | null | undefined): string | null {
  if (value == null) return null;
  return value ? "Yes" : "No";
}

function acres(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function title(value: string | null | undefined): string | null {
  const cleaned = text(value);
  if (!cleaned) return null;
  return cleaned.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function personName(
  user?: { full_name?: string | null } | null,
  fallback?: string | null,
): string | null {
  return text(user?.full_name) ?? text(fallback);
}

function reportAttached(report: SoilReportRecord): string {
  const url = text(report.document_url);
  if (!url) return "No";
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return "Yes";
}

export function buildFarmerWorkbook(input: {
  farmers: FarmerExportRow[];
  fields: FarmFieldRecord[];
  tests: SoilTestRecord[];
  consents: FarmerConsentRecord[];
  includeMobile: boolean;
}): ExcelSheet<any>[] {
  const farmers = input.farmers;
  const ids = new Set(farmers.map((farmer) => farmer.id));
  const byFarmer = new Map(farmers.map((farmer) => [farmer.id, farmer]));
  const fields = input.fields.filter((field) => ids.has(field.farm_id));
  const tests = input.tests.filter((test) => ids.has(test.farm_id));
  const consents = input.consents.filter((consent) => ids.has(consent.farm_id));
  const testsByFarmer = new Map<string, SoilTestRecord[]>();
  for (const test of tests) {
    const list = testsByFarmer.get(test.farm_id) ?? [];
    list.push(test);
    testsByFarmer.set(test.farm_id, list);
  }

  const farmerColumns: ExcelSheet<FarmerExportRow>["columns"] = [
    { label: "Farmer", value: (row) => text(row.farmer_name) },
    { label: "Farmer code", value: (row) => text(row.farmer_code) },
    { label: "Father or spouse", value: (row) => text(row.father_spouse_name) },
    { label: "Agri ID", value: (row) => text(row.agri_id) },
    ...(input.includeMobile
      ? [{ label: "Mobile", value: (row: FarmerExportRow) => text(row.mobile_number) }]
      : []),
    { label: "Village", value: (row) => text(row.village) },
    { label: "Mandal", value: (row) => text(row.mandal) },
    { label: "District", value: (row) => text(row.district) },
    { label: "State", value: (row) => text(row.state) },
    { label: "Address", value: (row) => text(row.address) },
    { label: "Cluster", value: (row) => text(row.cluster?.name) },
    { label: "Total acres", value: (row) => acres(row.total_land_size) },
    { label: "Owned acres", value: (row) => acres(row.owned_land_size) },
    { label: "Leased acres", value: (row) => acres(row.leased_land_size) },
    { label: "Interested in biochar", value: (row) => yesNo(row.interested_in_biochar) },
    { label: "Prior biochar", value: (row) => yesNo(row.prior_biochar_exp) },
    { label: "Prior biochar acres", value: (row) => acres(row.prior_biochar_acreage) },
    { label: "Estimated biomass (t)", value: (row) => acres(row.estimated_biomass) },
    { label: "Profile complete", value: (row) => yesNo(row.profile_complete) },
    { label: "Farmer onboarded", value: (row) => day(row.created_at) },
    {
      label: "Farms",
      value: (row) => fields.filter((field) => field.farm_id === row.id).length,
    },
    {
      label: "Soil test",
      value: (row) => (farmerHasSoilTest(row, testsByFarmer) ? "Yes" : "No"),
    },
    {
      label: "Soil tests",
      value: (row) => testsByFarmer.get(row.id)?.length ?? (row.latest_sample_status ? 1 : 0),
    },
    {
      label: "Latest soil status",
      value: (row) => {
        const latest = latestTest(testsByFarmer.get(row.id) ?? []);
        if (latest) return soilTestStatusLabel(latest.status);
        return row.latest_sample_status ? soilTestStatusLabel(row.latest_sample_status) : null;
      },
    },
    {
      label: "Latest soil date",
      value: (row) => day(latestTest(testsByFarmer.get(row.id) ?? [])?.sample_date),
    },
    {
      label: "Latest collected by",
      value: (row) => {
        const latest = latestTest(testsByFarmer.get(row.id) ?? []);
        return latest ? personName(latest.collected_by_user, latest.collected_by) : null;
      },
    },
    {
      label: "Has soil report",
      value: (row) => {
        const reported = (testsByFarmer.get(row.id) ?? []).some(
          (test) => (test.reports?.length ?? 0) > 0,
        );
        return reported || row.has_report ? "Yes" : "No";
      },
    },
    {
      label: "Biomass collected",
      value: (row) => (row.has_biomass ? "Yes" : "No"),
    },
    ...excelEntryColumns<FarmerExportRow>({
      by: (row) => row.entered_by_name,
      started: (row) => row.created_at,
      received: (row) => row.uploaded_at ?? row.created_at,
    }),
  ];

  const cropRows = farmers.flatMap((farmer) =>
    (farmer.crops ?? []).map((crop) => ({ farmer, crop })),
  );

  const reportRows = tests.flatMap((test) =>
    (test.reports ?? []).map((report) => ({ test, report })),
  );

  return [
    { name: "Farmers", columns: farmerColumns, rows: farmers },
    {
      name: "Farms",
      columns: [
        { label: "Farmer", value: (row) => farmerLabel(byFarmer.get(row.farm_id), row.farm) },
        { label: "Farmer code", value: (row) => text(byFarmer.get(row.farm_id)?.farmer_code) },
        { label: "Plot", value: (row) => text(row.field_code) },
        { label: "Ownership", value: (row) => title(row.ownership_type) },
        { label: "Land reference", value: (row) => text(row.land_reference) },
        { label: "Lease start", value: (row) => day(row.lease_start) },
        { label: "Lease end", value: (row) => day(row.lease_end) },
        { label: "Status", value: (row) => title(row.status) },
        { label: "Acres", value: (row) => acres(row.calculated_area) },
        { label: "Water source", value: (row) => text(row.water_source) },
        { label: "Crop", value: (row) => text(row.crop_name) },
        { label: "Season", value: (row) => text(row.season) },
        { label: "Sowing", value: (row) => day(row.sowing_date) },
        { label: "Harvest", value: (row) => day(row.harvest_date) },
        { label: "Notes", value: (row) => text(row.notes) },
        ...excelEntryColumns<FarmFieldRecord>({
          by: (row) => row.entered_by_name,
          started: (row) => row.created_at,
          received: (row) => row.uploaded_at ?? row.created_at,
        }),
      ],
      rows: fields,
    },
    {
      name: "Crops",
      columns: [
        { label: "Farmer", value: (row) => text(row.farmer.farmer_name) },
        { label: "Farmer code", value: (row) => text(row.farmer.farmer_code) },
        { label: "Crop", value: (row) => text(row.crop.crop) },
        { label: "Acres", value: (row) => acres(row.crop.acreage) },
        { label: "Sowing", value: (row) => day(row.crop.sowing_date) },
        { label: "Harvest", value: (row) => day(row.crop.estimated_harvest_date) },
        { label: "Biomass rate (t/acre)", value: (row) => acres(row.crop.biomass_rate) },
        ...excelEntryColumns<{ farmer: FarmerExportRow; crop: FarmDetail["crops"][number] }>({
          by: (row) => row.farmer.entered_by_name,
          started: (row) => row.farmer.created_at,
          received: (row) => row.farmer.uploaded_at ?? row.farmer.created_at,
        }),
      ],
      rows: cropRows,
    },
    {
      name: "Soil tests",
      columns: [
        { label: "Farmer", value: (row) => farmerLabel(byFarmer.get(row.farm_id), row.farm) },
        { label: "Farmer code", value: (row) => text(byFarmer.get(row.farm_id)?.farmer_code) },
        {
          label: "Plots",
          value: (row) =>
            text(
              (row.fields ?? [])
                .map((field: { field_code?: string | null }) => field.field_code)
                .filter(Boolean)
                .join(", "),
            ),
        },
        { label: "Sample code", value: (row) => text(row.sample_code) },
        { label: "Soil test", value: () => "Yes" },
        { label: "Sample date", value: (row) => day(row.sample_date) },
        {
          label: "Collected by",
          value: (row) => personName(row.collected_by_user, row.collected_by),
        },
        { label: "Collector role", value: (row) => title(row.collected_by_role) },
        { label: "Status", value: (row) => soilTestStatusLabel(row.status) },
        {
          label: "Submitted to",
          value: (row) => personName(row.submitted_to_supervisor),
        },
        { label: "Received", value: (row) => day(row.received_at) },
        { label: "Received by", value: (row) => personName(row.received_by_user) },
        { label: "Last crop", value: (row) => text(row.last_crop) },
        { label: "Next crop", value: (row) => text(row.next_crop) },
        {
          label: "Sample places",
          value: (row) =>
            text(
              (row.sample_sites ?? [])
                .map((site: { name?: string | null }) => site.name)
                .filter(Boolean)
                .join(", "),
            ),
        },
        { label: "Reports", value: (row) => row.reports?.length ?? 0 },
        {
          label: "Latest report",
          value: (row) => day(latestReport(row.reports)?.report_date),
        },
        {
          label: "Report source",
          value: (row) => text(latestReport(row.reports)?.source),
        },
        ...excelEntryColumns<SoilTestRecord>({
          by: (row) => row.entered_by_name,
          started: (row) => row.created_at,
          received: (row) => row.uploaded_at ?? row.created_at,
        }),
        {
          label: "Results",
          value: (row) => text(latestReport(row.reports)?.results_summary),
        },
      ],
      rows: tests,
    },
    {
      name: "Soil reports",
      columns: [
        { label: "Farmer", value: (row) => farmerLabel(byFarmer.get(row.test.farm_id), row.test.farm) },
        { label: "Sample code", value: (row) => text(row.test.sample_code) },
        { label: "Sample date", value: (row) => day(row.test.sample_date) },
        { label: "Report date", value: (row) => day(row.report.report_date) },
        { label: "Source", value: (row) => text(row.report.source) },
        { label: "Results", value: (row) => text(row.report.results_summary) },
        { label: "Document", value: (row) => reportAttached(row.report) },
      ],
      rows: reportRows,
    },
    {
      name: "Consent",
      columns: [
        { label: "Farmer", value: (row) => farmerLabel(byFarmer.get(row.farm_id), row.farm) },
        { label: "Farmer code", value: (row) => text(byFarmer.get(row.farm_id)?.farmer_code) },
        { label: "Agreement", value: (row) => title(row.agreement_type) },
        { label: "Status", value: (row) => title(row.consent_status) },
        { label: "Consent date", value: (row) => day(row.consent_date) },
        { label: "Valid from", value: (row) => day(row.valid_from) },
        { label: "Valid to", value: (row) => day(row.valid_to) },
        { label: "Reference", value: (row) => text(row.agreement_reference) },
        { label: "Notes", value: (row) => text(row.evidence_notes) },
        ...excelEntryColumns<FarmerConsentRecord>({
          by: (row) => row.entered_by_name,
          started: (row) => row.created_at,
          received: (row) => row.uploaded_at ?? row.created_at,
        }),
      ],
      rows: consents,
    },
  ];
}

function farmerHasSoilTest(
  farmer: FarmerExportRow,
  testsByFarmer: Map<string, SoilTestRecord[]>,
): boolean {
  return (testsByFarmer.get(farmer.id)?.length ?? 0) > 0 || Boolean(farmer.latest_sample_status);
}

function latestTest(tests: SoilTestRecord[]): SoilTestRecord | null {
  return [...tests].sort((left, right) => (right.sample_date ?? "").localeCompare(left.sample_date ?? ""))[0] ?? null;
}

function latestReport(reports?: SoilReportRecord[] | null): SoilReportRecord | null {
  return [...(reports ?? [])].sort((left, right) =>
    (right.report_date ?? "").localeCompare(left.report_date ?? ""),
  )[0] ?? null;
}

function farmerLabel(
  farmer?: FarmDetail | null,
  nested?: { farmer_name?: string | null } | null,
): string | null {
  return text(farmer?.farmer_name) ?? text(nested?.farmer_name);
}
