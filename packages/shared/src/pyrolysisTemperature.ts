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

/**
 * Heat-up under 350°C is not a dip. Once a probe reaches 350°C, a later
 * reading under 350°C is.
 */
export function dippedAfterCreditCrossing(
  values: Array<number | null | undefined>,
): { crossed: boolean; dipped: boolean; lowest_c: number | null } {
  let crossed = false;
  let lowestAfter: number | null = null;
  let dip: number | null = null;
  for (const value of values) {
    if (value == null || !Number.isFinite(value) || value < -40 || value > 1300) continue;
    if (!crossed) {
      if (value >= PYROLYSIS_CREDIT_MIN_TEMPERATURE_C) {
        crossed = true;
        lowestAfter = value;
      }
      continue;
    }
    lowestAfter = lowestAfter == null ? value : Math.min(lowestAfter, value);
    if (value < PYROLYSIS_CREDIT_MIN_TEMPERATURE_C) {
      dip = dip == null ? value : Math.min(dip, value);
    }
  }
  return { crossed, dipped: dip != null, lowest_c: dip ?? lowestAfter };
}

/** A run is flagged when a probe fell back under 350°C after reaching it. */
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
