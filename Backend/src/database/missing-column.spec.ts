import { columnMissingFrom, omitListedColumn } from './missing-column';

describe('columnMissingFrom', () => {
  it('reads the column from a PostgREST error', () => {
    expect(
      columnMissingFrom('column biomass_collections.uploaded_at does not exist'),
    ).toBe('uploaded_at');
    expect(
      columnMissingFrom('column csi_mixing_entries.uploaded_at does not exist'),
    ).toBe('uploaded_at');
    expect(
      columnMissingFrom('column rainbow_mixing_entries.bag_code does not exist'),
    ).toBe('bag_code');
  });

  it('reads the column from a schema-cache error', () => {
    expect(
      columnMissingFrom(
        `Could not find the 'uploaded_at' column of 'biomass_collections' in the schema cache`,
      ),
    ).toBe('uploaded_at');
  });

  it('reads farm_fields.uploaded_at from the farmers export error', () => {
    expect(columnMissingFrom('column farm_fields.uploaded_at does not exist')).toBe(
      'uploaded_at',
    );
  });
});

describe('omitListedColumn', () => {
  it('drops a column and the comma beside it', () => {
    expect(omitListedColumn('id, uploaded_at, created_at', 'uploaded_at')).toBe(
      'id, created_at',
    );
    expect(omitListedColumn('id, uploaded_at', 'uploaded_at')).toBe('id');
    expect(omitListedColumn('uploaded_at, id', 'uploaded_at')).toBe('id');
    expect(
      omitListedColumn('bag_code, buyer_name, buyer_contact,', 'bag_code'),
    ).toBe('buyer_name, buyer_contact,');
  });

  it('drops uploaded_at from a field select and keeps the farm embed', () => {
    const select = `
  created_at,
  updated_at,
  uploaded_at,
  farm:farms (
    id,
    farmer_name
  )
`;
    const next = omitListedColumn(select, 'uploaded_at');
    expect(next).not.toMatch(/\buploaded_at\b/);
    expect(next).toMatch(/farm:farms/);
    expect(next).toMatch(/farmer_name/);
    expect(next).not.toMatch(/,\s*,/);
  });

  it('leaves nested fields in place when the missing column is last', () => {
    const select = `
  users (
    id,
    email
  ),
  uploaded_at
`;
    const next = omitListedColumn(select, 'uploaded_at');
    expect(next).not.toMatch(/\buploaded_at\b/);
    expect(next).toMatch(/email/);
    expect(next).not.toMatch(/\),\s*,/);
  });
});
