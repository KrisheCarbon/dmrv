const MAX_RAW_QR_LENGTH = 2000;
export const SAMPLE_QR_MAX_LENGTH = 200;

const URL_ID_KEYS = [
  "id",
  "code",
  "qr",
  "qr_code",
  "qrcode",
  "sample",
  "sample_id",
  "sampleid",
  "bag",
  "bag_id",
  "bagid",
];

const JSON_ID_KEYS = [
  "id",
  "code",
  "qr",
  "qr_code",
  "qrCode",
  "sample_id",
  "sampleId",
  "bag_id",
  "bagId",
  "sample",
  "bag",
];

const GENERIC_PATH_PARTS = new Set([
  "qr",
  "code",
  "scan",
  "id",
  "bag",
  "bags",
  "sample",
  "samples",
  "index",
  "view",
  "item",
  "items",
]);

/** The sticker value, or null when the scan is empty or longer than a sample ID. */
export function normalizeSampleQrCode(value: string | null | undefined): string | null {
  if (value == null) return null;
  const raw = cleanQrText(value);
  if (!raw || raw.length > MAX_RAW_QR_LENGTH) return null;
  const extracted = extractQrId(raw).replace(/\s+/g, " ").trim();
  if (!extracted || extracted.length > SAMPLE_QR_MAX_LENGTH) return null;
  return extracted;
}

/** True when two scans name the same sticker, including a URL and the printed ID. */
export function sampleQrCodesMatch(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const a = normalizeSampleQrCode(left);
  const b = normalizeSampleQrCode(right);
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

/** Escape a value so PostgREST `ilike` treats `%` and `_` as ordinary characters. */
export function escapeIlikeExact(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/** Extracted ID first, then the raw scan, so older stored URLs still match. */
export function qrLookupValues(value: string | null | undefined): string[] {
  const raw = value?.replace(/^\uFEFF/, "").trim() ?? "";
  const normalized = normalizeSampleQrCode(value);
  const values: string[] = [];
  if (normalized) values.push(normalized);
  if (raw && !values.some((item) => item.toLowerCase() === raw.toLowerCase())) {
    values.push(raw);
  }
  return values;
}

function cleanQrText(value: string): string {
  return value.replace(/^\uFEFF/, "").replace(/\0/g, "").trim();
}

function extractQrId(raw: string): string {
  const jsonId = idFromJson(raw);
  if (jsonId) return jsonId;

  const urlId = idFromUrl(raw);
  if (urlId) return urlId;

  const prefixed = raw.match(
    /^(?:id|qr|code|sample(?:[\s_-]*id)?|bag(?:[\s_-]*id)?)\s*[:=]\s*(.+)$/i,
  );
  if (prefixed?.[1]?.trim()) return prefixed[1].trim();

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > 1) {
    for (const line of lines) {
      const nested = idFromJson(line) || idFromUrl(line);
      if (nested) return nested;
      const linePrefixed = line.match(
        /^(?:id|qr|code|sample(?:[\s_-]*id)?|bag(?:[\s_-]*id)?)\s*[:=]\s*(.+)$/i,
      );
      if (linePrefixed?.[1]?.trim()) return linePrefixed[1].trim();
    }
    const short = lines.find((line) => line.length <= SAMPLE_QR_MAX_LENGTH && !/\s/.test(line));
    if (short) return short;
  }

  return raw;
}

function idFromJson(raw: string): string | null {
  if (!raw.startsWith("{") || !raw.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    for (const key of JSON_ID_KEYS) {
      const value = parsed[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number" && Number.isFinite(value)) return String(value);
    }
  } catch {
    return null;
  }
  return null;
}

function idFromUrl(raw: string): string | null {
  const candidate = raw.startsWith("www.") ? `https://${raw}` : raw;
  if (!/^https?:\/\//i.test(candidate)) return null;
  try {
    const url = new URL(candidate);
    for (const key of URL_ID_KEYS) {
      const value = url.searchParams.get(key)?.trim();
      if (value) return value;
    }
    const parts = url.pathname
      .split("/")
      .map((part) => decodeURIComponent(part).trim())
      .filter(Boolean);
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      const part = parts[index];
      if (!part || GENERIC_PATH_PARTS.has(part.toLowerCase())) continue;
      return part;
    }
    const hash = url.hash.replace(/^#/, "").trim();
    if (hash) return hash;
  } catch {
    return null;
  }
  return null;
}
