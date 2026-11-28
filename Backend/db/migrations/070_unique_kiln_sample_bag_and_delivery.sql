-- A kiln code, a sample-bag code, and a delivered biochar bag code can each
-- be registered once. A second insert is rejected.

create unique index if not exists kontikkis_code_key
  on kontikkis (lower(btrim(kontikki_code)));

create unique index if not exists rainbow_pyrolysis_batches_sample_bag_code_key
  on rainbow_pyrolysis_batches (lower(btrim(sample_bag_code)))
  where sample_bag_not_used = false
    and sample_bag_code is not null
    and btrim(sample_bag_code) <> '';

alter table rainbow_mixing_entries
  add column if not exists bag_code text,
  add column if not exists biochar_kg numeric,
  add column if not exists buyer_name text,
  add column if not exists production_batch_id uuid references rainbow_production_batches (id),
  add column if not exists production_batch_code text;

create unique index if not exists rainbow_mixing_entries_bag_code_key
  on rainbow_mixing_entries (lower(btrim(bag_code)))
  where bag_code is not null
    and btrim(bag_code) <> '';
