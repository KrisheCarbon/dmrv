export const KILN_USES = ["hub", "mobile"] as const;

export type KilnUse = (typeof KILN_USES)[number];

/** One stretch of time a kiln was used as a hub kiln or a mobile kiln. */
export interface KilnUsePeriod {
  use: KilnUse;
  from: string;
  to: string | null;
}

export function isKilnUse(value: unknown): value is KilnUse {
  return value === "hub" || value === "mobile";
}

export function kilnUseLabel(use: KilnUse | string | null | undefined): string {
  if (use === "hub") return "Hub";
  if (use === "mobile") return "Mobile";
  return "Not set";
}

export function parseKilnUseHistory(value: unknown): KilnUsePeriod[] {
  const rows = Array.isArray(value) ? value : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const period = row as { use?: unknown; from?: unknown; to?: unknown };
    if (!isKilnUse(period.use) || typeof period.from !== "string" || !period.from) return [];
    return [
      {
        use: period.use,
        from: period.from,
        to: typeof period.to === "string" && period.to ? period.to : null,
      },
    ];
  });
}

/** Closes the open period when the use changes, then starts a new open period. */
export function nextKilnUseHistory(
  history: unknown,
  next: KilnUse,
  at: string,
): KilnUsePeriod[] {
  const periods = parseKilnUseHistory(history);
  const open = periods.find((period) => period.to == null);
  if (open?.use === next) return periods;
  const closed = periods.map((period) =>
    period.to == null ? { ...period, to: at } : period,
  );
  return [...closed, { use: next, from: at, to: null }];
}

export function openKilnUse(history: unknown): KilnUse | null {
  return parseKilnUseHistory(history).find((period) => period.to == null)?.use ?? null;
}
