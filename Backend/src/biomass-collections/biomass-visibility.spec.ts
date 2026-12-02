import { biomassVisibilityClauses } from './biomass-visibility';

describe('biomassVisibilityClauses', () => {
  it('includes every zone a supervisor is assigned to, not only their cluster', () => {
    expect(
      biomassVisibilityClauses(['supervisor', 'anthapur-operator'], ['sagar']),
    ).toEqual([
      'operator_id.in.(supervisor,anthapur-operator)',
      'zone_id.in.(sagar)',
    ]);
  });

  it('keeps a climapreneur on cluster peers when they are not assigned a zone', () => {
    expect(biomassVisibilityClauses(['climapreneur'], [])).toEqual([
      'operator_id.in.(climapreneur)',
    ]);
  });

  it('drops blank ids and duplicates', () => {
    expect(biomassVisibilityClauses(['a', 'a', ' '], ['sagar', 'sagar'])).toEqual([
      'operator_id.in.(a)',
      'zone_id.in.(sagar)',
    ]);
  });
});
