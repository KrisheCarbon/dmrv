import type { LocationValue, ZoneClass, ZoneStatus } from "@/types";

export function isLocationComplete(
  location: LocationValue | null | undefined,
): boolean {
  return Boolean(location?.lat && location?.lng);
}

export function validateZoneCore(input: {
  name: string;
  contactName: string;
  email: string;
  mobileNumber: string;
  zoneLocation: LocationValue | null;
}): string | null {
  if (!input.name.trim()) return "Zone name is required.";
  if (!input.contactName.trim()) return "Zone head name is required.";
  if (!input.email.trim()) return "Email is required.";
  if (!input.mobileNumber.trim()) return "Mobile number is required.";
  if (!isLocationComplete(input.zoneLocation)) {
    return "Zone location is required.";
  }
  return null;
}

export function formatZoneClass(value?: string) {
  if (value === "artisan_pro") return "Artisan Pro";
  if (value === "csink") return "CSink";
  if (value === "not_registered") return "Not Registered";
  return value ?? "—";
}

export interface ZoneSavePayload {
  registry_zone_id?: string | null;
  name: string;
  zone_class: string;
  status: ZoneStatus;
  zone_location: LocationValue;
  contact_name?: string | null;
  email?: string | null;
  mobile_number?: string | null;
  contract_url?: string | null;
  training_cert_url?: string | null;
  other_document_url?: string | null;
  other_document_urls?: string[] | null;
}

export function buildZoneSavePayload(input: {
  registryZoneId: string;
  name: string;
  zoneClass: ZoneClass;
  status: ZoneStatus;
  zoneLocation: LocationValue;
  contactName: string;
  email: string;
  mobileNumber: string;
  contractUrl?: string | null;
  trainingCertUrl?: string | null;
  otherDocumentUrl?: string | null;
  otherDocumentUrls?: string[] | null;
}): ZoneSavePayload {
  const payload: ZoneSavePayload = {
    registry_zone_id: input.registryZoneId.trim() || null,
    name: input.name.trim(),
    zone_class: input.zoneClass,
    status: input.status,
    zone_location: input.zoneLocation,
    contact_name: input.contactName.trim(),
    email: input.email.trim(),
    mobile_number: input.mobileNumber.trim(),
  };
  if (input.contractUrl !== undefined) payload.contract_url = input.contractUrl;
  if (input.trainingCertUrl !== undefined) {
    payload.training_cert_url = input.trainingCertUrl;
  }
  if (input.otherDocumentUrl !== undefined) {
    payload.other_document_url = input.otherDocumentUrl;
  }
  if (input.otherDocumentUrls !== undefined) {
    payload.other_document_urls = input.otherDocumentUrls;
  }
  return payload;
}

export function normalizeOtherDocumentPaths(zone: {
  other_document_urls?: string[] | null;
  other_document_url?: string | null;
}): string[] {
  if (zone.other_document_urls?.length) {
    return zone.other_document_urls.filter(Boolean);
  }
  if (zone.other_document_url) {
    return [zone.other_document_url];
  }
  return [];
}
