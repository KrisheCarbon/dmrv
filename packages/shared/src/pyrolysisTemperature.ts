/** Kiln heat required before a pyrolysis run can be submitted for credit. */
export const PYROLYSIS_CREDIT_MIN_TEMPERATURE_C = 350;

export const PYROLYSIS_TEMPERATURE_CREDIT_BLOCK =
  "Temperature dropped below 350°C. This run is flagged and cannot be submitted for credit.";

export interface TemperatureCreditReading {
  stayed_at_or_above_350: boolean | null;
  lowest_c?: number | null;
}

export interface TemperatureCreditFlag {
  flagged: boolean;
  lowest_c: number | null;
  message: string | null;
}

export interface TemperatureDipOptions {
  /** Epoch milliseconds for each value, in the same order as `values`. */
  timesMs?: Array<number | null | undefined>;
  /**
   * First quench photo or quench video. Readings at or after this instant
   * are cool-down, including a probe that ticks back up while water is applied.
   */
  quenchStartsAtMs?: number | null;
}

/** Earliest quench photo or quench video. That instant is the start of cool-down. */
export function quenchStartMs(
  instants: Array<string | number | null | undefined>,
): number | null {
  let earliest: number | null = null;
  for (const value of instants) {
    const ms = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
    if (!Number.isFinite(ms)) continue;
    earliest = earliest == null ? ms : Math.min(earliest, ms);
  }
  return earliest;
}

/**
 * Heat-up under 350°C is not a dip. Once the kiln has reached 350°C, a later
 * reading under 350°C is a dip whenever it is still before quenching. It does
 * not have to climb back to 350°C. Readings at or after quench start are the
 * cool-down.
 *
 * When the quench time is missing, the final fall that never turns upward is
 * the cool-down. A fall that turns upward again, even to 200°C or 250°C, is
 * an interruption and is a dip.
 */
export function dippedAfterCreditCrossing(
  values: Array<number | null | undefined>,
  options?: TemperatureDipOptions,
): { crossed: boolean; dipped: boolean; lowest_c: number | null } {
  const quenchAt = options?.quenchStartsAtMs;
  const hasQuench = quenchAt != null && Number.isFinite(quenchAt);
  const times = options?.timesMs;
  const series: Array<{ value: number; at: number | null }> = [];

  for (let index = 0; index < values.length; index += 1) {
    const at = times?.[index];
    const atMs = at != null && Number.isFinite(at) ? at : null;
    if (hasQuench && (atMs == null || atMs >= quenchAt)) continue;
    const value = values[index];
    if (value == null || !Number.isFinite(value) || value < -40 || value > 1300) continue;
    series.push({ value, at: atMs });
  }

  if (hasQuench) {
    series.sort((left, right) => (left.at ?? 0) - (right.at ?? 0));
  }

  let crossed = false;
  let lowestDuring = null as number | null;
  let dip = null as number | null;
  let pending = null as number | null;
  let pendingRose = false;
  let previousBelow = null as number | null;

  for (const sample of series) {
    const value = sample.value;
    if (!crossed) {
      if (value >= PYROLYSIS_CREDIT_MIN_TEMPERATURE_C) {
        crossed = true;
        lowestDuring = value;
      }
      continue;
    }
    if (value >= PYROLYSIS_CREDIT_MIN_TEMPERATURE_C) {
      if (pending != null) dip = dip == null ? pending : Math.min(dip, pending);
      pending = null;
      pendingRose = false;
      previousBelow = null;
      lowestDuring = lowestDuring == null ? value : Math.min(lowestDuring, value);
      continue;
    }
    if (hasQuench) {
      dip = dip == null ? value : Math.min(dip, value);
      continue;
    }
    if (previousBelow != null && value > previousBelow) pendingRose = true;
    previousBelow = value;
    pending = pending == null ? value : Math.min(pending, value);
  }

  if (!hasQuench && pending != null && pendingRose) {
    dip = dip == null ? pending : Math.min(dip, pending);
  }

  return { crossed, dipped: dip != null, lowest_c: dip ?? lowestDuring };
}

/** A run is flagged when a probe fell back under 350°C before quenching. */
export function temperatureCreditFlag(
  logs: TemperatureCreditReading[],
): TemperatureCreditFlag {
  let lowest: number | null = null;
  let flagged = false;

  for (const log of logs) {
    if (log.stayed_at_or_above_350 !== false) continue;
    flagged = true;
    if (log.lowest_c != null && Number.isFinite(log.lowest_c)) {
      lowest = lowest == null ? log.lowest_c : Math.min(lowest, log.lowest_c);
    }
  }

  if (!flagged) {
    return { flagged: false, lowest_c: null, message: null };
  }

  const shown = lowest == null ? null : formatDroppedTemperature(lowest);
  const message =
    shown == null
      ? PYROLYSIS_TEMPERATURE_CREDIT_BLOCK
      : `Temperature dropped to ${shown}°C, below ${PYROLYSIS_CREDIT_MIN_TEMPERATURE_C}°C. This run is flagged and cannot be submitted for credit.`;

  return { flagged: true, lowest_c: lowest, message };
}

/** Stay under 350 when the reading itself is under 350. */
function formatDroppedTemperature(value: number): string {
  const truncated = Math.floor(value * 10 + 1e-6) / 10;
  const shown = truncated >= PYROLYSIS_CREDIT_MIN_TEMPERATURE_C ? 349.9 : truncated;
  return Number.isInteger(shown) ? String(shown) : shown.toFixed(1);
}
