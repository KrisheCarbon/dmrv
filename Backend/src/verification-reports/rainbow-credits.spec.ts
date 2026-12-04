import {
  assessRainbowCredits,
  dippedAfterCreditCrossing,
  temperatureCreditFlag,
  type RainbowCreditDelivery,
  type RainbowCreditRun,
  type RainbowYearFactors,
} from '@krishecarbon/shared';

const run: RainbowCreditRun = {
  id: 'run-1',
  feedstockId: 'cotton',
  feedstockName: 'Cotton',
  batchNumber: 'K-1',
  feedstockKg: 1000,
  yieldPercent: 20,
  volumeLiters: 1000,
  densityKgPerM3: 200,
  producedAt: '2026-06-01T00:00:00.000Z',
  organicCarbonPercent: 70,
  hcorg: 0.3,
};

const delivery: RainbowCreditDelivery = {
  mixingEntryId: 'mix-1',
  farmName: 'North farm',
  appliedAt: '2026-07-01T00:00:00.000Z',
  latitude: 17.4,
  longitude: 78.1,
  soilTempC: 25,
  runIds: ['run-1'],
  deliveredKg: 200,
};

function year(partial: Partial<RainbowYearFactors> = {}): RainbowYearFactors {
  return {
    feedstockId: 'cotton',
    year: 2026,
    pollutantRecorded: true,
    methaneSamples: [
      { kontikkiId: 'kiln-a', kgCh4PerKgBiochar: 0.001 },
      { kontikkiId: 'kiln-b', kgCh4PerKgBiochar: 0.002 },
      { kontikkiId: 'kiln-c', kgCh4PerKgBiochar: 0.003 },
    ],
    biomassLeftOnSoil: false,
    sequestrationRate: null,
    biomassCarbonFraction: null,
    transportTco2e: 0,
    kilnSteelTco2e: 0,
    processingTco2e: 0,
    ...partial,
  };
}

describe('assessRainbowCredits', () => {
  it('leaves the estimate empty when a required input is missing', () => {
    const [line] = assessRainbowCredits({
      runs: [run],
      deliveries: [{ ...delivery, soilTempC: null }],
      years: [year()],
    });

    expect(line.status).toBe('blocked');
    expect(line.issuableTco2e).toBeNull();
    expect(line.reasons.join(' ')).toContain('Soil temperature');
  });

  it('calculates an internal estimate when every input is present', () => {
    const [line] = assessRainbowCredits({
      runs: [run],
      deliveries: [delivery],
      years: [year()],
    });

    expect(line.status).toBe('issuable');
    expect(line.issuableTco2e).toBeGreaterThan(0);
    expect(line.dryBiocharTonnes).toBe(0.2);
    expect(line.reasons).toEqual([]);
  });

  it('blocks the year when methane is not on three kilns', () => {
    const [line] = assessRainbowCredits({
      runs: [run],
      deliveries: [delivery],
      years: [
        year({
          methaneSamples: [
            { kontikkiId: 'kiln-a', kgCh4PerKgBiochar: 0.001 },
            { kontikkiId: 'kiln-a', kgCh4PerKgBiochar: 0.002 },
            { kontikkiId: 'kiln-a', kgCh4PerKgBiochar: 0.003 },
          ],
        }),
      ],
    });

    expect(line.status).toBe('blocked');
    expect(line.issuableTco2e).toBeNull();
    expect(line.reasons.join(' ')).toContain('three kilns');
  });

  it('blocks a run whose kiln temperature dropped below 350°C', () => {
    const [line] = assessRainbowCredits({
      runs: [{ ...run, temperatureFlagged: true }],
      deliveries: [delivery],
      years: [year()],
    });

    expect(line.status).toBe('blocked');
    expect(line.issuableTco2e).toBeNull();
    expect(line.reasons.join(' ')).toContain('350');
    expect(line.reasons.join(' ')).toContain('cannot be submitted for credit');
  });

  it('credits only the kilograms delivered, and blocks a later delivery that exceeds the run', () => {
    const half = assessRainbowCredits({
      runs: [run],
      deliveries: [{ ...delivery, deliveredKg: 100 }],
      years: [year()],
    });
    expect(half[0].status).toBe('issuable');
    expect(half[0].dryBiocharTonnes).toBe(0.1);

    const split = assessRainbowCredits({
      runs: [run],
      deliveries: [
        { ...delivery, mixingEntryId: 'mix-a', deliveredKg: 150, appliedAt: '2026-07-01T00:00:00.000Z' },
        { ...delivery, mixingEntryId: 'mix-b', deliveredKg: 100, appliedAt: '2026-07-02T00:00:00.000Z' },
      ],
      years: [year()],
    });
    const first = split.find((line) => line.mixingEntryId === 'mix-a');
    const second = split.find((line) => line.mixingEntryId === 'mix-b');
    expect(first?.status).toBe('issuable');
    expect(first?.dryBiocharTonnes).toBe(0.15);
    expect(second?.status).toBe('blocked');
    expect(second?.reasons.join(' ')).toContain('still had left');
  });
});

describe('dippedAfterCreditCrossing', () => {
  it('ignores the heat-up and flags a later dip under 350°C', () => {
    const heatUp = dippedAfterCreditCrossing([80, 200, 340, 360]);
    expect(heatUp.dipped).toBe(false);

    const dip = dippedAfterCreditCrossing([80, 360, 410, 348, 390]);
    expect(dip.dipped).toBe(true);
    expect(dip.lowest_c).toBe(348);
  });

  it('leaves out a cool-down that keeps falling when quench time is unknown', () => {
    const cooldown = dippedAfterCreditCrossing([80, 360, 410, 390, 200, 40]);
    expect(cooldown.crossed).toBe(true);
    expect(cooldown.dipped).toBe(false);
    expect(cooldown.lowest_c).toBe(360);
  });

  it('flags a fall below 350°C that rises again without reaching 350°C', () => {
    const partial = dippedAfterCreditCrossing([80, 360, 410, 180, 250]);
    expect(partial.dipped).toBe(true);
    expect(partial.lowest_c).toBe(180);
  });

  it('flags a dip during pyrolysis and ignores the cool-down after it', () => {
    const dip = dippedAfterCreditCrossing([80, 360, 410, 348, 390, 200, 40]);
    expect(dip.dipped).toBe(true);
    expect(dip.lowest_c).toBe(348);
  });

  it('flags any fall below 350°C before quenching, and ignores the cool-down after it', () => {
    const quenchAt = Date.parse('2026-06-01T12:00:00.000Z');
    const minute = 60 * 1000;
    const duringQuench = dippedAfterCreditCrossing([360, 410, 200, 250], {
      timesMs: [quenchAt - 4 * minute, quenchAt - 3 * minute, quenchAt + minute, quenchAt + 2 * minute],
      quenchStartsAtMs: quenchAt,
    });
    expect(duringQuench.dipped).toBe(false);
    expect(duringQuench.lowest_c).toBe(360);

    const beforeQuench = dippedAfterCreditCrossing([360, 410, 180, 250, 40], {
      timesMs: [
        quenchAt - 6 * minute,
        quenchAt - 5 * minute,
        quenchAt - 4 * minute,
        quenchAt - 2 * minute,
        quenchAt + minute,
      ],
      quenchStartsAtMs: quenchAt,
    });
    expect(beforeQuench.dipped).toBe(true);
    expect(beforeQuench.lowest_c).toBe(180);
  });
});

describe('temperatureCreditFlag', () => {
  it('flags a sensor window that fell below 350°C', () => {
    const flag = temperatureCreditFlag([
      { stayed_at_or_above_350: true, lowest_c: 410 },
      { stayed_at_or_above_350: false, lowest_c: 349.6 },
    ]);

    expect(flag.flagged).toBe(true);
    expect(flag.lowest_c).toBe(349.6);
    expect(flag.message).toContain('349.6°C');
    expect(flag.message).toContain('cannot be submitted for credit');
  });

  it('leaves a run unmarked when sensor data has not arrived', () => {
    expect(temperatureCreditFlag([]).flagged).toBe(false);
    expect(
      temperatureCreditFlag([{ stayed_at_or_above_350: null, lowest_c: null }]).flagged,
    ).toBe(false);
  });
});
