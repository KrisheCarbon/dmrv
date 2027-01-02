import type { AffiliationFields } from "@/types";

// --- Affiliation ---

export const EMPTY_AFFILIATION: AffiliationFields = {
  partner_organization_id: "",
  is_individual_contributor: false,
  is_from_krishe: false,
};

export function affiliationToSelectValue(fields: AffiliationFields): string {
  if (fields.is_individual_contributor) return "individual";
  if (fields.is_from_krishe) return "krishe";
  return fields.partner_organization_id || "";
}

export function selectValueToAffiliation(value: string): AffiliationFields {
  if (value === "individual") {
    return {
      partner_organization_id: "",
      is_individual_contributor: true,
      is_from_krishe: false,
    };
  }
  if (value === "krishe") {
    return {
      partner_organization_id: "",
      is_individual_contributor: false,
      is_from_krishe: true,
    };
  }
  return {
    partner_organization_id: value,
    is_individual_contributor: false,
    is_from_krishe: false,
  };
}

export function isAffiliationComplete(fields: AffiliationFields): boolean {
  if (fields.is_individual_contributor || fields.is_from_krishe) return true;
  return Boolean(fields.partner_organization_id);
}

export function affiliationToDb(fields: AffiliationFields) {
  return {
    partner_organization_id:
      fields.is_individual_contributor || fields.is_from_krishe
        ? null
        : fields.partner_organization_id || null,
    is_individual_contributor: fields.is_individual_contributor,
    is_from_krishe: fields.is_from_krishe,
  };
}

export function affiliationFromCluster(row: {
  partner_organization_id?: string | null;
  is_individual_contributor?: boolean;
  is_from_krishe?: boolean;
}): AffiliationFields {
  return {
    partner_organization_id: row.partner_organization_id ?? "",
    is_individual_contributor: Boolean(row.is_individual_contributor),
    is_from_krishe: Boolean(row.is_from_krishe),
  };
}

export function formatClusterRegistry(value?: string | null) {
  if (value === "csi") return "CSI";
  if (value === "rainbow") return "Rainbow";
  if (value === "both") return "CSI + Rainbow";
  return value ?? "—";
}

