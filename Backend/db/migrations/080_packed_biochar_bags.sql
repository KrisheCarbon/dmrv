-- One packed bag of biochar. The QR is the bag sticker.
-- A kiln run can be split across deliveries by packing it into more than one bag.

create table if not exists packed_biochar_bags (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references users (id),
  qr_code text not null,
  weight_kg numeric not null,
  production_batch_label text,
  pyrolysis_batch_id uuid,
  protocol text,
  kontikki_code text,
  batch_number text,
  qr_photo_url text,
  qr_photo_metadata jsonb,
  pack_photo_url text,
  pack_photo_metadata jsonb,
  weigh_photo_url text,
  weigh_photo_metadata jsonb,
  packed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists packed_biochar_bags_qr_idx
  on packed_biochar_bags (lower(btrim(qr_code)));

create index if not exists packed_biochar_bags_operator_idx
  on packed_biochar_bags (operator_id, packed_at desc);

create table if not exists application_bag_links (
  application_entry_id uuid not null references application_entries (id) on delete cascade,
  packed_bag_id uuid not null references packed_biochar_bags (id),
  qr_code text not null,
  weight_kg numeric not null,
  production_batch_label text,
  pyrolysis_batch_id uuid,
  kontikki_code text,
  batch_number text,
  primary key (application_entry_id, packed_bag_id)
);

create unique index if not exists application_bag_links_qr_idx
  on application_bag_links (lower(btrim(qr_code)));

alter table application_entries
  add column if not exists buyer_name text,
  add column if not exists buyer_contact text,
  add column if not exists delivered_kg numeric;

drop trigger if exists packed_biochar_bags_updated_at on packed_biochar_bags;
create trigger packed_biochar_bags_updated_at
  before update on packed_biochar_bags
  for each row execute function mixing_set_updated_at();

alter table packed_biochar_bags enable row level security;
alter table application_bag_links enable row level security;

-- The live API connects as web_anon. There is no separate authenticated role on that database.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on packed_biochar_bags to web_anon';
    execute 'grant select, insert, update, delete on application_bag_links to web_anon';
    execute 'drop policy if exists packed_biochar_bags_api on packed_biochar_bags';
    execute 'create policy packed_biochar_bags_api on packed_biochar_bags for all to web_anon using (true) with check (true)';
    execute 'drop policy if exists application_bag_links_api on application_bag_links';
    execute 'create policy application_bag_links_api on application_bag_links for all to web_anon using (true) with check (true)';
  end if;

  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'drop policy if exists packed_biochar_bags_select_own on packed_biochar_bags';
    execute 'create policy packed_biochar_bags_select_own on packed_biochar_bags for select to authenticated using (operator_id = auth.uid())';
    execute 'drop policy if exists packed_biochar_bags_insert_own on packed_biochar_bags';
    execute 'create policy packed_biochar_bags_insert_own on packed_biochar_bags for insert to authenticated with check (operator_id = auth.uid())';
    execute 'drop policy if exists application_bag_links_select on application_bag_links';
    execute $policy$
      create policy application_bag_links_select on application_bag_links
        for select to authenticated
        using (exists (
          select 1 from application_entries a
          where a.id = application_entry_id and a.operator_id = auth.uid()
        ))
    $policy$;
    execute 'drop policy if exists application_bag_links_insert on application_bag_links';
    execute $policy$
      create policy application_bag_links_insert on application_bag_links
        for insert to authenticated
        with check (exists (
          select 1 from application_entries a
          where a.id = application_entry_id and a.operator_id = auth.uid()
        ))
    $policy$;
  end if;
end $$;
