import { evaluateKilnRunSensor, kilnRunSensorWindow } from './kiln-run-sensor';

describe('kiln run Rainbow sensor rule', () => {
  const window = {
    fromMs: Date.parse('2026-12-20T04:00:00.000Z'),
    toMs: Date.parse('2026-12-20T08:00:00.000Z'),
    quenchStartsAtMs: Date.parse('2026-12-20T07:30:00.000Z'),
  };

  it('counts a run as 100% acceptable when heat stays at or above 350°C until quench', () => {
    const verdict = evaluateKilnRunSensor(
      [
        reading('2026-12-20T04:10:00.000Z', 280),
        reading('2026-12-20T05:00:00.000Z', 410),
        reading('2026-12-20T06:30:00.000Z', 390),
        reading('2026-12-20T07:20:00.000Z', 370),
        reading('2026-12-20T07:40:00.000Z', 120),
      ],
      window,
      '1',
    );
    expect(verdict).toEqual({ hasSensorData: true, acceptable: true });
  });

  it('rejects a run that dips below 350°C before quenching', () => {
    const verdict = evaluateKilnRunSensor(
      [
        reading('2026-12-20T05:00:00.000Z', 410),
        reading('2026-12-20T06:00:00.000Z', 332),
        reading('2026-12-20T06:40:00.000Z', 400),
      ],
      window,
      '1',
    );
    expect(verdict).toEqual({ hasSensorData: true, acceptable: false });
  });

  it('builds the sensor window from kiln and quench photo clocks', () => {
    const built = kilnRunSensorWindow({
      kiln_photo_metadata: { captured_at: '2026-12-20T10:00:00.000Z' },
      quench_photos: [
        { photo_metadata: { captured_at: '2026-12-20T13:00:00.000Z' } },
        { photo_metadata: { captured_at: '2026-12-20T13:10:00.000Z' } },
      ],
    });
    expect(built?.quenchStartsAtMs).toBe(Date.parse('2026-12-20T07:30:00.000Z'));
  });
});

function reading(at: string, celsius: number) {
  return {
    id: at,
    device_id: '862288084400314',
    received_at: at,
    payload: { t1: celsius },
  };
}
