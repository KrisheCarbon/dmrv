/** Farmers Network — fields, soil samples, consent, and land helpers. */

/** 1 hectare = 2.47105 acres. Field area is always entered in acres. */
export const ACRES_PER_HECTARE = 2.47105;

export function acresToHectares(acres: number): number {
  if (!Number.isFinite(acres) || acres <= 0) return 0;
  return acres / ACRES_PER_HECTARE;
}

export function hectaresToAcres(hectares: number): number {
  if (!Number.isFinite(hectares) || hectares <= 0) return 0;
  return hectares * ACRES_PER_HECTARE;
}

/** True when plot area is strictly more than 1 hectare. */
export function isOverOneHectare(acres: number): boolean {
  return Number(acres) > ACRES_PER_HECTARE;
}

export function formatHectaresFromAcres(acres: number, digits = 2): string {
  return acresToHectares(acres).toFixed(digits);
}

export const FIELD_OWNERSHIP_TYPES = ["Owned", "Leased"] as const;
export type FieldOwnershipType = (typeof FIELD_OWNERSHIP_TYPES)[number];

export const FIELD_STATUS_VALUES = ["active", "inactive"] as const;
export type FieldStatusValue = (typeof FIELD_STATUS_VALUES)[number];

export const FIELD_SEASONS = ["Summer", "Monsoon", "Winter", "Year-round"] as const;
export type FieldSeason = (typeof FIELD_SEASONS)[number];

const LEGACY_SEASON_MAP: Record<string, FieldSeason> = {
  Zaid: "Summer",
  Kharif: "Monsoon",
  Rabi: "Winter",
  Annual: "Year-round",
  Summer: "Summer",
  Monsoon: "Monsoon",
  Winter: "Winter",
  "Year-round": "Year-round",
};

export const FIELD_SEASON_MONTHS: Record<FieldSeason, string> = {
  Summer: "March–June",
  Monsoon: "June–October",
  Winter: "November–March",
  "Year-round": "All months",
};

export function normalizeFieldSeason(
  season: string | null | undefined,
): FieldSeason {
  return LEGACY_SEASON_MAP[season || ""] || "Monsoon";
}

/** Display label with months, e.g. "Monsoon (June–October)". */
export function fieldSeasonLabel(season: string | null | undefined): string {
  const value = normalizeFieldSeason(season);
  return `${value} (${FIELD_SEASON_MONTHS[value]})`;
}

export const FIELD_WATER_SOURCES = [
  "Borewell",
  "Canal",
  "Rainfed",
  "Tank / pond",
  "River",
  "Other",
] as const;

export type ParsedFieldWaterSource = {
  sources: string[];
  other: string;
};

/** Read a stored water-source string, including older single values. */
export function parseFieldWaterSource(
  value: string | null | undefined,
): ParsedFieldWaterSource {
  const raw = (value || "").trim();
  if (!raw) return { sources: [], other: "" };

  const known = new Set<string>(FIELD_WATER_SOURCES);
  let other = "";
  let listPart = raw;
  const otherIndex = raw.search(/(?:^|,\s*)Other:\s*/);
  if (otherIndex >= 0) {
    const match = raw.slice(otherIndex).match(/^(?:,\s*)?Other:\s*([\s\S]*)$/);
    if (match) {
      other = match[1].trim();
      listPart = raw.slice(0, otherIndex).replace(/,\s*$/, "");
    }
  }

  const sources: string[] = [];
  for (const part of listPart
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)) {
    if (part === "Other") {
      if (!sources.includes("Other")) sources.push("Other");
    } else if (known.has(part)) {
      sources.push(part);
    }
  }
  if (other && !sources.includes("Other")) sources.push("Other");
  return { sources, other };
}

/** Store selected sources, with the typed Other label after "Other:". */
export function formatFieldWaterSource(sources: string[], other: string): string {
  const ordered = FIELD_WATER_SOURCES.filter(
    (source) => sources.includes(source) && source !== "Other",
  );
  if (!sources.includes("Other")) return ordered.join(", ");
  const text = other.trim();
  return [...ordered, text ? `Other: ${text}` : "Other"].join(", ");
}

export const SOIL_TEST_STATUS_VALUES = [
  "collected",
  "submitted",
  "stored",
  "accepted",
  "rejected",
  "received",
  "reported",
] as const;
export type SoilTestStatus = (typeof SOIL_TEST_STATUS_VALUES)[number];

export type SoilSampleTone = "none" | "collected" | "rejected" | "accepted";

/**
 * Where a soil sample is on its way to the lab. A climapreneur's sample waits
 * for a supervisor to pick it up; a supervisor's own sample, or one a
 * supervisor has picked up, is ready to test; a sample with a lab report is
 * tested. "submitted" and "stored" are older statuses kept for existing rows.
 */
export type SoilSampleStage =
  | "waiting_pickup"
  | "ready_to_test"
  | "tested"
  | "rejected";

export function soilSampleStage(status: string | null | undefined): SoilSampleStage {
  if (status === "reported") return "tested";
  if (status === "rejected") return "rejected";
  if (status === "accepted" || status === "received" || status === "stored") {
    return "ready_to_test";
  }
  return "waiting_pickup";
}

export const SOIL_SAMPLE_TRACK_STEPS = [
  { key: "collected", label: "Collected" },
  { key: "ready_to_test", label: "Ready to test" },
  { key: "tested", label: "Tested" },
] as const;

/** Number of tracker steps done (1–3). A rejected sample stops after step 1. */
export function soilSampleStepsDone(status: string | null | undefined): number {
  const stage = soilSampleStage(status);
  if (stage === "tested") return 3;
  if (stage === "ready_to_test") return 2;
  return 1;
}

export function soilTestStatusLabel(status: string | null | undefined): string {
  if (!status) return "Not started";
  const stage = soilSampleStage(status);
  if (stage === "tested") return "Tested";
  if (stage === "ready_to_test") return "Ready to test";
  if (stage === "rejected") return "Rejected";
  return "Waiting for supervisor pickup";
}

/** Farmers-list color: yellow = collected/pending, red = rejected, green = accepted. */
export function soilSampleToneFromStatuses(
  statuses: Array<string | null | undefined>,
): SoilSampleTone {
  const list = statuses.filter((status): status is string => Boolean(status));
  if (list.length === 0) return "none";
  if (list.includes("rejected")) return "rejected";
  if (list.some((status) => status === "collected")) return "collected";
  if (list.some((status) => status === "submitted" || status === "stored")) {
    return "collected";
  }
  if (
    list.some(
      (status) =>
        status === "accepted" ||
        status === "received" ||
        status === "reported",
    )
  ) {
    return "accepted";
  }
  return "none";
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export function parseBoundaryGeojson(
  value: string | Record<string, unknown> | null | undefined,
): GeoPoint[] {
  if (!value) return [];
  try {
    const parsed =
      typeof value === "string" ? (JSON.parse(value) as Record<string, unknown>) : value;
    const coordinates = parsed?.coordinates as unknown;
    const ring = Array.isArray(coordinates) ? coordinates[0] : null;
    if (!Array.isArray(ring)) return [];
    const points: GeoPoint[] = [];
    for (const pair of ring) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const longitude = Number(pair[0]);
      const latitude = Number(pair[1]);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
      points.push({ latitude, longitude });
    }
    if (points.length >= 2) {
      const first = points[0];
      const last = points[points.length - 1];
      if (first.latitude === last.latitude && first.longitude === last.longitude) {
        points.pop();
      }
    }
    return points;
  } catch {
    return [];
  }
}

export function boundaryPointsToGeojson(points: GeoPoint[]): string | null {
  if (points.length < 3) return null;
  const ring = points.map((point) => [point.longitude, point.latitude]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([...first]);
  }
  return JSON.stringify({
    type: "Polygon",
    coordinates: [ring],
  });
}

function toRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Approximate spherical polygon area in square metres (WGS84). */
export function polygonAreaSquareMeters(points: GeoPoint[]): number {
  if (points.length < 3) return 0;
  const radius = 6378137;
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    area +=
      (toRad(next.longitude) - toRad(current.longitude)) *
      (2 + Math.sin(toRad(current.latitude)) + Math.sin(toRad(next.latitude)));
  }
  return Math.abs((area * radius * radius) / 2);
}

export function roundAcres(acres: number, digits = 2): number {
  if (!Number.isFinite(acres) || acres <= 0) return 0;
  const factor = 10 ** digits;
  return Math.round(acres * factor) / factor;
}

/** Allow 0.25 acres or 25% of the larger value, whichever is greater. */
export const FARM_AREA_TOLERANCE_ACRES = 0.25;
export const FARM_AREA_TOLERANCE_RATIO = 0.25;

export function farmAreaToleranceAcres(
  enteredAcres: number,
  mappedAcres: number,
): number {
  const scale = Math.max(enteredAcres, mappedAcres, 0);
  return Math.max(
    FARM_AREA_TOLERANCE_ACRES,
    FARM_AREA_TOLERANCE_RATIO * scale,
  );
}

/** True when entered acres and map-estimated acres are close enough. */
export function farmAreasAreNearby(
  enteredAcres: number,
  mappedAcres: number,
): boolean {
  if (!Number.isFinite(enteredAcres) || !Number.isFinite(mappedAcres)) return true;
  if (enteredAcres <= 0 || mappedAcres <= 0) return true;
  return (
    Math.abs(enteredAcres - mappedAcres) <=
    farmAreaToleranceAcres(enteredAcres, mappedAcres)
  );
}

/** True when harvest is after sowing, or either date is still empty. */
export function isHarvestAfterSowing(
  sowingDate?: string | null,
  harvestDate?: string | null,
): boolean {
  const sowing = String(sowingDate || "").trim();
  const harvest = String(harvestDate || "").trim();
  if (!sowing || !harvest) return true;
  return harvest > sowing;
}

/** Approximate plot area in acres from a drawn / KML polygon. */
export function polygonAreaAcres(points: GeoPoint[]): number {
  const hectares = polygonAreaSquareMeters(points) / 10000;
  return roundAcres(hectaresToAcres(hectares));
}

export function polygonCentroid(points: GeoPoint[]): GeoPoint | null {
  if (points.length === 0) return null;
  let latitude = 0;
  let longitude = 0;
  for (const point of points) {
    latitude += point.latitude;
    longitude += point.longitude;
  }
  return {
    latitude: latitude / points.length,
    longitude: longitude / points.length,
  };
}

function dropClosingDuplicate(points: GeoPoint[]): GeoPoint[] {
  if (points.length < 2) return points;
  const first = points[0];
  const last = points[points.length - 1];
  if (first.latitude === last.latitude && first.longitude === last.longitude) {
    return points.slice(0, -1);
  }
  return points;
}

function parseLngLatTuples(text: string): GeoPoint[] {
  const points: GeoPoint[] = [];
  const tuples = text.trim().split(/\s+/);
  for (const tuple of tuples) {
    const parts = tuple.split(",");
    if (parts.length < 2) continue;
    const longitude = Number(parts[0]);
    const latitude = Number(parts[1]);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    points.push({ latitude, longitude });
  }
  return dropClosingDuplicate(points);
}

export function parseKmlCoordinates(xml: string): GeoPoint[] {
  const matches = xml.match(/<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/gi);
  if (!matches) return [];
  let best: GeoPoint[] = [];
  for (const match of matches) {
    const inner = match.replace(/<\/?coordinates\b[^>]*>/gi, "");
    const points = parseLngLatTuples(inner);
    if (points.length > best.length) best = points;
  }
  return best;
}

function parseGeojsonDocument(value: unknown): GeoPoint[] {
  if (!value || typeof value !== "object") return [];
  const doc = value as Record<string, unknown>;
  if (doc.type === "Feature") {
    return parseBoundaryGeojson(doc.geometry as Record<string, unknown>);
  }
  if (doc.type === "FeatureCollection" && Array.isArray(doc.features)) {
    for (const feature of doc.features) {
      const points = parseGeojsonDocument(feature);
      if (points.length >= 3) return points;
    }
    return [];
  }
  return parseBoundaryGeojson(doc);
}

/** Parse a KML or GeoJSON file into polygon corners. */
export function parseBoundaryFileText(text: string): GeoPoint[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return parseGeojsonDocument(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }
  return parseKmlCoordinates(trimmed);
}

export interface FarmFieldRecord {
  id: string;
  farm_id: string;
  field_code: string;
  ownership_type: FieldOwnershipType | string;
  land_reference?: string | null;
  lease_start?: string | null;
  lease_end?: string | null;
  status: FieldStatusValue | string;
  latitude?: number | null;
  longitude?: number | null;
  boundary_geojson?: string | Record<string, unknown> | null;
  calculated_area?: number | null;
  water_source?: string | null;
  photos?: string[];
  notes?: string | null;
  crop_name?: string | null;
  season?: string | null;
  sowing_date?: string | null;
  harvest_date?: string | null;
  crop_photos?: string[];
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  uploaded_at?: string | null;
  entered_by_name?: string | null;
  farm?: {
    id: string;
    farmer_name?: string | null;
    total_land_size?: number | null;
  } | null;
}

export interface FarmFieldUpsertPayload {
  id?: string;
  farm_id: string;
  field_code?: string;
  ownership_type: FieldOwnershipType | string;
  land_reference?: string | null;
  lease_start?: string | null;
  lease_end?: string | null;
  status?: FieldStatusValue | string;
  latitude?: number | null;
  longitude?: number | null;
  boundary_geojson?: string | Record<string, unknown> | null;
  calculated_area?: number | null;
  water_source?: string | null;
  photos?: string[];
  notes?: string | null;
  crop_name?: string | null;
  season?: string | null;
  sowing_date?: string | null;
  harvest_date?: string | null;
  crop_photos?: string[];
  /** Phone clock when this plot was first saved on the device. */
  created_at?: string;
}

/** Where one consent photo was taken. Same order as `photos`. */
export interface ConsentPhotoCapture {
  latitude?: number | null;
  longitude?: number | null;
  captured_at?: string | null;
  /** SHA-256 of the photo after GPS and time were written into the file. */
  sha256?: string | null;
}

export interface FarmerConsentRecord {
  id: string;
  farm_id: string;
  agreement_type: string;
  consent_status: string;
  consent_date: string;
  valid_from?: string | null;
  valid_to: string;
  /** Plots this form covers. Empty means every farm of the farmer. */
  farm_field_ids?: string[] | null;
  agreement_reference?: string | null;
  photos?: string[];
  photo_captures?: ConsentPhotoCapture[];
  evidence_notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  uploaded_at?: string | null;
  entered_by_name?: string | null;
  farm?: {
    id: string;
    farmer_name?: string | null;
  } | null;
}

export interface FarmerConsentUpsertPayload {
  id?: string;
  farm_id: string;
  agreement_type?: string;
  consent_status?: string;
  consent_date?: string;
  valid_from?: string | null;
  valid_to?: string | null;
  /** Used when no expiry date is entered. Blank means one year from the signed date. */
  expiry_years?: number | null;
  /** Plots this form covers. Empty means every farm of the farmer. */
  farm_field_ids?: string[] | null;
  agreement_reference?: string | null;
  photos?: string[];
  photo_captures?: ConsentPhotoCapture[];
  evidence_notes?: string | null;
  /** Phone clock when this consent was first saved on the device. */
  created_at?: string;
}

export type ConsentMarkTone = "none" | "ok" | "warn" | "error";

function dateOnly(value: string | null | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? "").trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

function localToday(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Calendar date plus whole years. 29 Feb lands on 28 Feb when the target year has no 29th. */
export function addCalendarYears(isoDate: string, years: number): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match || !Number.isFinite(years)) return null;
  const year = Number(match[1]) + Math.trunc(years);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const clamped = Math.min(day, last);
  return new Date(Date.UTC(year, month - 1, clamped)).toISOString().slice(0, 10);
}

function daysUntil(expiry: string, today: string): number | null {
  const end = dateOnly(expiry);
  const start = dateOnly(today);
  if (!end || !start) return null;
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const startMs = Date.parse(`${start}T00:00:00Z`);
  if (!Number.isFinite(endMs) || !Number.isFinite(startMs)) return null;
  return Math.round((endMs - startMs) / 86400000);
}

/**
 * Dates saved on a consent. A blank expiry becomes one year after the signed
 * date. A blank signed date starts that year today.
 */
export function resolveConsentDates(input: {
  signedDate?: string | null;
  expiryDate?: string | null;
  expiryYears?: number | null;
  today?: string;
}): { consentDate: string; validTo: string } {
  const today = dateOnly(input.today) ?? localToday();
  const signed = dateOnly(input.signedDate) ?? today;
  const explicit = dateOnly(input.expiryDate);
  if (explicit) return { consentDate: signed, validTo: explicit };
  const years =
    input.expiryYears != null && input.expiryYears > 0 ? Math.trunc(input.expiryYears) : 1;
  return { consentDate: signed, validTo: addCalendarYears(signed, years) ?? signed };
}

/** Expiry used by the farmer mark. A missing date lasts one year from the signed or recorded date. */
export function consentEffectiveExpiry(
  input: {
    consentDate?: string | null;
    validTo?: string | null;
    recordedOn?: string | null;
  },
  today = localToday(),
): string {
  const explicit = dateOnly(input.validTo);
  if (explicit) return explicit;
  const start = dateOnly(input.consentDate) || dateOnly(input.recordedOn) || today;
  return addCalendarYears(start, 1) ?? start;
}

/**
 * Green: a consent is on file and today is still on or before its expiry.
 * Yellow: it has expired, and that was less than a year ago.
 * Red: it has been expired for more than a year.
 * Empty: nothing stored.
 * When several forms exist, the strongest one is shown.
 */
export function consentMarkTone(
  consents: Array<{
    consentDate?: string | null;
    validTo?: string | null;
    recordedOn?: string | null;
  }>,
  today = localToday(),
): ConsentMarkTone {
  if (consents.length === 0) return "none";
  let best: ConsentMarkTone = "error";
  for (const consent of consents) {
    const expiry = consentEffectiveExpiry(consent, today);
    const left = daysUntil(expiry, today);
    const tone: ConsentMarkTone =
      left == null ? "warn" : left >= 0 ? "ok" : left < -365 ? "error" : "warn";
    if (tone === "ok") return "ok";
    if (tone === "warn") best = "warn";
  }
  return best;
}

export const MIN_SOIL_SAMPLE_SITES = 4;

export interface SoilSampleSite {
  id: string;
  name: string;
  photo_uri?: string | null;
  photo_url?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  captured_at?: string | null;
  /** SHA-256 of the photo after GPS and time were written into the file. */
  sha256?: string | null;
}

export function soilSampleSiteName(index: number): string {
  return `Point ${index + 1}`;
}

export function createSoilSampleSites(
  count = MIN_SOIL_SAMPLE_SITES,
): SoilSampleSite[] {
  return Array.from({ length: Math.max(count, 0) }, (_, index) => ({
    id: `point-${index + 1}`,
    name: soilSampleSiteName(index),
    photo_uri: null,
    photo_url: null,
    latitude: null,
    longitude: null,
    captured_at: null,
  }));
}

export function parseSoilSampleSites(value: unknown): SoilSampleSite[] {
  let raw = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const sites: SoilSampleSite[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const site = item as Record<string, unknown>;
    const id = String(site.id || "").trim();
    const name = String(site.name || "").trim();
    if (!id && !name) continue;
    const latitude = Number(site.latitude);
    const longitude = Number(site.longitude);
    sites.push({
      id: id || `point-${sites.length + 1}`,
      name: name || soilSampleSiteName(sites.length),
      photo_uri: typeof site.photo_uri === "string" ? site.photo_uri : null,
      photo_url: typeof site.photo_url === "string" ? site.photo_url : null,
      latitude: Number.isFinite(latitude) ? latitude : null,
      longitude: Number.isFinite(longitude) ? longitude : null,
      captured_at: typeof site.captured_at === "string" ? site.captured_at : null,
      sha256: evidenceSha256(site.sha256),
    });
  }
  return sites;
}

export function completedSoilSampleSites(sites: SoilSampleSite[]): SoilSampleSite[] {
  return sites.filter((site) => Boolean(site.photo_uri || site.photo_url));
}

export function soilSampleSitesForApi(sites: SoilSampleSite[]): SoilSampleSite[] {
  return completedSoilSampleSites(sites).map((site) => ({
    id: site.id,
    name: site.name,
    photo_url: site.photo_url || null,
    latitude: site.latitude ?? null,
    longitude: site.longitude ?? null,
    captured_at: site.captured_at ?? null,
    sha256: site.sha256 ?? null,
  }));
}

/** A lowercase SHA-256 hex digest, or null when the value is not one. */
export function evidenceSha256(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(hex) ? hex : null;
}

const EARTH_RADIUS_M = 6378137;

/** Great-circle distance in metres. */
export function distanceMeters(from: GeoPoint, to: GeoPoint): number {
  const lat1 = toRad(from.latitude);
  const lat2 = toRad(to.latitude);
  const dLat = lat2 - lat1;
  const dLng = toRad(to.longitude - from.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Local east/north metres of `point` relative to `origin`. Accurate over a few kilometres. */
function projectMeters(origin: GeoPoint, point: GeoPoint): { x: number; y: number } {
  const lat = toRad(origin.latitude);
  return {
    x: toRad(point.longitude - origin.longitude) * Math.cos(lat) * EARTH_RADIUS_M,
    y: toRad(point.latitude - origin.latitude) * EARTH_RADIUS_M,
  };
}

/** Shortest distance from a point to a line segment, in metres. */
function distanceToSegmentMeters(point: GeoPoint, start: GeoPoint, end: GeoPoint): number {
  const a = projectMeters(point, start);
  const b = projectMeters(point, end);
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  if (len2 === 0) return Math.hypot(a.x, a.y);
  const t = Math.max(0, Math.min(1, (-a.x * abx + -a.y * aby) / len2));
  return Math.hypot(a.x + t * abx, a.y + t * aby);
}

/**
 * Metres from a point to a polygon.
 * 0 when the point is inside. Otherwise the distance to the nearest edge.
 * Returns null when the ring is not a polygon.
 */
export function distanceToPolygonMeters(point: GeoPoint, polygon: GeoPoint[]): number | null {
  if (polygon.length < 3) return null;
  if (isPointInPolygon(point, polygon)) return 0;
  let best = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const distance = distanceToSegmentMeters(point, polygon[i], polygon[(i + 1) % polygon.length]);
    if (distance < best) best = distance;
  }
  return Number.isFinite(best) ? best : null;
}

/** Nearest mapped boundary. 0 when the point is inside any ring. */
export function nearestBoundaryDistanceMeters(
  point: GeoPoint,
  boundaries: GeoPoint[][],
): number | null {
  let best: number | null = null;
  for (const polygon of boundaries) {
    const distance = distanceToPolygonMeters(point, polygon);
    if (distance == null) continue;
    if (distance === 0) return 0;
    best = best == null ? distance : Math.min(best, distance);
  }
  return best;
}

/** Ray-casting test; points exactly on an edge may fall either way. */
export function isPointInPolygon(point: GeoPoint, polygon: GeoPoint[]): boolean {
  if (polygon.length < 3) return false;
  const x = point.longitude;
  const y = point.latitude;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].longitude;
    const yi = polygon[i].latitude;
    const xj = polygon[j].longitude;
    const yj = polygon[j].latitude;
    const crosses =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** First farm whose mapped boundary contains the point, or null. */
export function farmContainingPoint<
  T extends { boundary_geojson?: string | Record<string, unknown> | null },
>(point: GeoPoint, farms: T[]): T | null {
  for (const farm of farms) {
    if (isPointInPolygon(point, parseBoundaryGeojson(farm.boundary_geojson))) {
      return farm;
    }
  }
  return null;
}

export function hasMappedBoundary(
  boundary: string | Record<string, unknown> | null | undefined,
): boolean {
  return parseBoundaryGeojson(boundary).length >= 3;
}

/** Collector tag when the user has no assigned collector code yet. */
export function fallbackCollectorCode(userId: string): string {
  const hex = userId.replace(/[^0-9a-f]/gi, "").slice(0, 8) || "0";
  return `U${(parseInt(hex, 16) % 46656).toString(36).toUpperCase().padStart(3, "0")}`;
}

/** Up to four letters of the village name, e.g. "Kondapur" → "KOND". */
export function soilSampleVillagePart(village: string | null | undefined): string {
  const letters = (village ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return letters.slice(0, 4) || "VILL";
}

/**
 * Human-readable sample number written on the sample bag:
 * VILLAGE-YYMMDD-COLLECTOR-NN, e.g. KOND-261010-C14-01. The collector code is
 * unique per user and NN counts that collector's samples for the day, so the
 * number can be issued offline without colliding with another collector.
 */
export function formatSoilSampleCode(input: {
  village: string | null | undefined;
  sampleDate: string;
  collectorCode: string;
  serial: number;
}): string {
  const date = input.sampleDate.replace(/-/g, "").slice(2, 8);
  const serial = String(Math.max(1, Math.floor(input.serial))).padStart(2, "0");
  return [
    soilSampleVillagePart(input.village),
    date,
    input.collectorCode.toUpperCase(),
    serial,
  ].join("-");
}

/** Serial (NN) of a sample code issued to a collector on a date, else null. */
export function soilSampleCodeSerial(
  code: string | null | undefined,
  sampleDate: string,
  collectorCode: string,
): number | null {
  if (!code) return null;
  const parts = code.split("-");
  if (parts.length !== 4) return null;
  const date = sampleDate.replace(/-/g, "").slice(2, 8);
  if (parts[1] !== date || parts[2] !== collectorCode.toUpperCase()) return null;
  const serial = Number(parts[3]);
  return Number.isInteger(serial) ? serial : null;
}

export interface SoilReportRecord {
  id: string;
  farm_id: string;
  soil_test_id?: string | null;
  report_date: string;
  source?: string | null;
  results_summary?: string | null;
  document_url?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SoilTestRecord {
  id: string;
  sample_code?: string | null;
  farm_id: string;
  field_ids: string[];
  sample_date: string;
  sample_lat?: number | null;
  sample_lng?: number | null;
  sample_photo_url?: string | null;
  sample_sites?: SoilSampleSite[];
  info_sheet_photo_url?: string | null;
  info_sheet_lat?: number | null;
  info_sheet_lng?: number | null;
  /** Crop harvested from these farms before sampling. */
  last_crop?: string | null;
  /** Crop the farmer plans to sow next. */
  next_crop?: string | null;
  receive_photo_url?: string | null;
  submitted_to_supervisor_id?: string | null;
  collected_by?: string | null;
  collected_by_role?: string | null;
  status: SoilTestStatus | string;
  received_at?: string | null;
  received_by?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  uploaded_at?: string | null;
  entered_by_name?: string | null;
  farm?: {
    id: string;
    farmer_name?: string | null;
    village?: string | null;
  } | null;
  fields?: Array<{
    id: string;
    field_code?: string | null;
    calculated_area?: number | null;
  }>;
  submitted_to_supervisor?: {
    id: string;
    full_name?: string | null;
  } | null;
  collected_by_user?: {
    id: string;
    full_name?: string | null;
  } | null;
  received_by_user?: {
    id: string;
    full_name?: string | null;
  } | null;
  reports?: SoilReportRecord[];
}

export interface SoilTestUpsertPayload {
  id?: string;
  sample_code?: string | null;
  farm_id: string;
  field_ids: string[];
  sample_date?: string;
  sample_lat?: number | null;
  sample_lng?: number | null;
  sample_photo_url?: string | null;
  sample_sites?: SoilSampleSite[];
  info_sheet_photo_url?: string | null;
  info_sheet_lat?: number | null;
  info_sheet_lng?: number | null;
  last_crop?: string | null;
  next_crop?: string | null;
  submitted_to_supervisor_id?: string | null;
  status?: string;
  /** Phone clock when this sample was first saved on the device. */
  created_at?: string;
}

export interface SoilTestReviewPayload {
  decision: "accept" | "reject" | "store";
  receive_photo_url?: string | null;
}

export interface SoilTestSubmitPayload {
  submitted_to_supervisor_id: string;
}

export interface SoilTestReportPayload {
  document_url: string;
  report_date?: string;
  source?: string | null;
  results_summary?: string | null;
}

export interface SoilTestFormOptions {
  farms: Array<{
    id: string;
    farmer_name: string;
    village?: string | null;
  }>;
  supervisors: Array<{
    id: string;
    full_name: string;
  }>;
}

export const FARMER_NETWORK_PHOTOS_BUCKET = "farmer-network-photos";
export const SOIL_REPORTS_BUCKET = "soil-reports";

/** New-format profile: name, mobile, and a cluster village. */
export function isFarmerProfileComplete(farmer: {
  farmer_name?: string | null;
  farmerName?: string | null;
  mobile_number?: string | null;
  mobileNumber?: string | null;
  address?: string | null;
  village?: string | null;
  cluster_village_id?: string | null;
  clusterVillageId?: string | null;
}): boolean {
  const name = (farmer.farmer_name ?? farmer.farmerName ?? "").trim();
  const mobile = String(farmer.mobile_number ?? farmer.mobileNumber ?? "").trim();
  const clusterVillage = String(
    farmer.cluster_village_id ?? farmer.clusterVillageId ?? "",
  ).trim();
  return Boolean(name && mobile && clusterVillage);
}
