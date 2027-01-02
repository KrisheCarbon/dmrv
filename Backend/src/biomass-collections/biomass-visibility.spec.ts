import { biomassVisibilityClauses } from './biomass-visibility';

describe('biomassVisibilityClauses', () => {
  it('includes every cluster a supervisor is assigned to, not only their cluster', () => {
    expect(
      biomassVisibilityClauses(['supervisor', 'anthapur-operator'], ['sagar']),
    ).toEqual([
      'operator_id.in.(supervisor,anthapur-operator)',
      'cluster_id.in.(sagar)',
    ]);
  });

  it('keeps a climapreneur on cluster peers when they are not assigned a cluster', () => {
    expect(biomassVisibilityClauses(['climapreneur'], [])).toEqual([
      'operator_id.in.(climapreneur)',
    ]);
  });

  it('drops blank ids and duplicates', () => {
    expect(biomassVisibilityClauses(['a', 'a', ' '], ['sagar', 'sagar'])).toEqual([
      'operator_id.in.(a)',
      'cluster_id.in.(sagar)',
    ]);
  });
});
