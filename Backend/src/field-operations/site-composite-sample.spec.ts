import {
  productionBatchCloseReason,
  readSiteCompositeSamplePhotos,
  type SiteCompositeSamplePhotoInput,
} from '@krishecarbon/shared';

function photo(
  step: SiteCompositeSamplePhotoInput['step'],
  patch: Partial<SiteCompositeSamplePhotoInput> = {},
): SiteCompositeSamplePhotoInput {
  return {
    step,
    path: `user/${step}.jpg`,
    file_name: `${step}.jpg`,
    content_type: 'image/jpeg',
    captured_at: '2026-11-27T10:00:00.000Z',
    latitude: 17.4,
    longitude: 78.4,
    ...patch,
  };
}

const complete = [photo('pile'), photo('packet')];

describe('site composite sample', () => {
  it('accepts the mixed pile photo and the packet photo', () => {
    const read = readSiteCompositeSamplePhotos(complete);
    expect(read.ok).toBe(true);
  });

  it('rejects a missing step', () => {
    const read = readSiteCompositeSamplePhotos(complete.slice(0, 1));
    expect(read.ok).toBe(false);
  });

  it('rejects a photo with no GPS', () => {
    const read = readSiteCompositeSamplePhotos([
      ...complete.slice(0, 4),
      photo('sample', { latitude: Number.NaN }),
    ]);
    expect(read.ok).toBe(false);
  });

  it('names the close reason from the batch total', () => {
    expect(productionBatchCloseReason(201)).toBe('200 tonnes');
    expect(productionBatchCloseReason(40)).toBe('6 months');
  });
});
