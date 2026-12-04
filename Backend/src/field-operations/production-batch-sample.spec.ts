import {
  productionBatchRetentionUntil,
  productionBatchSampleStatus,
  readLabReport,
  readProductionBatchSamplePhotos,
  remainderBlockReason,
  type ProductionBatchSamplePhotoInput,
} from '@krishecarbon/shared';

function photo(
  step: ProductionBatchSamplePhotoInput['step'],
): ProductionBatchSamplePhotoInput {
  return {
    step,
    path: `user/${step}.jpg`,
    file_name: `${step}.jpg`,
    content_type: 'image/jpeg',
    captured_at: '2026-11-27T10:00:00.000Z',
    latitude: 17.4,
    longitude: 78.4,
  };
}

const mix = [
  photo('combine'),
  photo('shovel_first'),
  photo('spots_fifteen'),
  photo('shovel_second'),
  photo('sample'),
];
const custody = [photo('qr'), photo('stored')];

describe('production batch sample', () => {
  it('waits until every site composite sample is in', () => {
    expect(
      productionBatchSampleStatus({
        sitesCollected: 1,
        siteCount: 3,
        collected: false,
        dispatched: false,
        reported: false,
      }),
    ).toBe('waiting_for_sites');
  });

  it('is ready once every site has a sample and the batch sample is not taken', () => {
    expect(
      productionBatchSampleStatus({
        sitesCollected: 1,
        siteCount: 1,
        collected: false,
        dispatched: false,
        reported: false,
      }),
    ).toBe('ready');
  });

  it('accepts custody photos for one site and the full mix for several sites', () => {
    expect(readProductionBatchSamplePhotos(custody, true).ok).toBe(true);
    expect(readProductionBatchSamplePhotos(custody, false).ok).toBe(false);
    expect(readProductionBatchSamplePhotos([...mix, ...custody], false).ok).toBe(true);
  });

  it('keeps the retention pile for two years', () => {
    expect(productionBatchRetentionUntil('2026-03-15T06:30:00.000Z')).toBe('2028-03-15');
  });

  it('rejects a lab report without organic carbon', () => {
    const read = readLabReport({
      path: 'user/report.pdf',
      file_name: 'report.pdf',
      content_type: 'application/pdf',
      analyzed_on: '2026-12-01',
      hcorg: 0.2,
      lab_name: 'Lab',
    });
    expect(read.ok).toBe(false);
  });

  it('holds a site pile until the lab report, and the retention pile until its date', () => {
    expect(
      remainderBlockReason({
        source: 'site_pile',
        reportUploaded: false,
        retentionUntil: null,
        today: '2026-12-04',
        weighedKg: 12,
        appliedKg: 0,
      }),
    ).toMatch(/lab report/);
    expect(
      remainderBlockReason({
        source: 'site_pile',
        reportUploaded: true,
        retentionUntil: null,
        today: '2026-12-04',
        weighedKg: 12,
        appliedKg: 0,
      }),
    ).toBeNull();
    expect(
      remainderBlockReason({
        source: 'retention',
        reportUploaded: true,
        retentionUntil: '2028-03-15',
        today: '2026-12-04',
        weighedKg: 4,
        appliedKg: 0,
      }),
    ).toMatch(/2028-03-15/);
  });
});
