import {
  consentEffectiveExpiry,
  consentMarkTone,
  isFarmerProfileComplete,
  soilSampleToneFromStatuses,
  soilTestStatusLabel,
  type ConsentMarkTone,
  type FarmerConsentRecord,
  type FarmFieldRecord,
  type SoilSampleTone,
  type SoilTestRecord,
} from "@krishecarbon/shared";

export interface FarmerChecklistState {
  hasCompleteProfile: boolean;
  hasFarms: boolean;
  farmCount: number;
  sampleTone: SoilSampleTone;
  sampleLabel: string;
  hasReport: boolean;
  hasBiomass: boolean;
  consentTone: ConsentMarkTone;
}

export function sampleToneToChecklist(
  tone: SoilSampleTone,
): "ok" | "warn" | "error" | "none" {
  if (tone === "accepted") return "ok";
  if (tone === "rejected") return "error";
  if (tone === "collected") return "warn";
  return "none";
}

export function sampleToneLabel(tone: SoilSampleTone): string {
  if (tone === "accepted") return "Accepted";
  if (tone === "rejected") return "Rejected";
  if (tone === "collected") return "Collected";
  return "Not collected";
}

export function sampleToneClass(tone: SoilSampleTone): string {
  if (tone === "accepted") return "text-emerald-800";
  if (tone === "rejected") return "text-red-700";
  if (tone === "collected") return "text-amber-800";
  return "text-neutral-500";
}

export function consentExpiryLabel(
  consent:
    | {
        valid_to?: string | null;
        consent_date?: string | null;
        consent_status?: string | null;
        created_at?: string | null;
      }
    | null
    | undefined,
): string {
  if (!consent) return "No consent";
  const expiry = consentEffectiveExpiry({
    consentDate: consent.consent_date,
    validTo: consent.valid_to,
    recordedOn: consent.created_at,
  });
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (expiry < todayIso) return `Expired ${expiry}`;
  return `Active until ${expiry}`;
}

export function buildFarmerChecklist(
  fields: FarmFieldRecord[],
  tests: SoilTestRecord[],
  consents: FarmerConsentRecord[] = [],
  farmer?: Parameters<typeof isFarmerProfileComplete>[0] & {
    has_biomass?: boolean;
  },
): FarmerChecklistState {
  const statuses = tests.map((test) => test.status);
  const sampleTone = soilSampleToneFromStatuses(statuses);
  const latest = tests[0];
  return {
    hasCompleteProfile: farmer ? isFarmerProfileComplete(farmer) : true,
    hasFarms: fields.length > 0,
    farmCount: fields.length,
    sampleTone,
    sampleLabel: latest
      ? soilTestStatusLabel(latest.status)
      : sampleToneLabel(sampleTone),
    hasReport: tests.some(
      (test) =>
        (test.reports?.length ?? 0) > 0 || test.status === "reported",
    ),
    hasBiomass: Boolean(farmer?.has_biomass),
    consentTone: consentMarkTone(
      consents.map((consent) => ({
        consentDate: consent.consent_date,
        validTo: consent.valid_to,
        recordedOn: consent.created_at,
      })),
    ),
  };
}
