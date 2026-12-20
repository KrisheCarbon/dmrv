/** SG kiln codes use a hyphen and three digits: SG001 becomes SG-001. */
export function normalizeKontikkiCode(value: string): string {
  const trimmed = value.trim();
  const match = trimmed.match(/^SG-?([0-9]+)$/i);
  if (!match) return trimmed;
  return `SG-${match[1].padStart(3, "0")}`;
}

/**
 * Port IDs are numbers such as 1, 2, 3, 4.
 * A leading T is dropped, so T2 becomes 2.
 */
export function normalizeKontikkiPortId(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/^[Tt]/, "");
  if (!/^[1-9][0-9]*$/.test(digits)) return null;
  return digits;
}

export function isKontikkiPortId(value: string | null | undefined): boolean {
  if (value == null || !value.trim()) return true;
  return normalizeKontikkiPortId(value) != null;
}
