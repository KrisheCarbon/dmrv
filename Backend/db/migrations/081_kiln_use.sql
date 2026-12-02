-- Each kiln is hub or mobile. Changing it closes the open period and starts another.
-- A biomass load and a pyrolysis run keep the use that was open when they were created.

alter table kontikkis
  add column if not exists use_model text,
  add column if not exists use_history jsonb not null default '[]'::jsonb;

update kontikkis as kiln
set use_model = case producer.operation_model
  when 'mobile' then 'mobile'
  else 'hub'
end
from biochar_producers as producer
where kiln.biochar_producer_id = producer.id
  and kiln.use_model is null;

update kontikkis
set use_model = 'hub'
where use_model is null;

update kontikkis
set use_history = jsonb_build_array(
  jsonb_build_object(
    'use', use_model,
    'from', coalesce(created_at, now()),
    'to', null
  )
)
where use_history = '[]'::jsonb
   or use_history is null;

alter table kontikkis
  drop constraint if exists kontikkis_use_model_check;

alter table kontikkis
  add constraint kontikkis_use_model_check check (use_model in ('hub', 'mobile'));

alter table kontikkis
  alter column use_model set not null;

alter table biomass_collections
  add column if not exists kontikki_id uuid references kontikkis (id),
  add column if not exists kiln_use text;

alter table csi_pyrolysis_batches
  add column if not exists kiln_use text;

alter table rainbow_pyrolysis_batches
  add column if not exists kiln_use text;

create table if not exists on_site_stores (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references users (id),
  kontikki_id uuid references kontikkis (id),
  pyrolysis_batch_id uuid,
  batch_label text,
  kiln_use text not null default 'mobile',
  photo_url text not null,
  photo_metadata jsonb,
  stored_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists on_site_stores_operator_idx
  on on_site_stores (operator_id, stored_at desc);

create table if not exists bag_transports (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references users (id),
  destination text not null,
  departed_at timestamptz not null,
  photo_url text,
  photo_metadata jsonb,
  created_at timestamptz not null default now()
);

create table if not exists bag_transport_items (
  transport_id uuid not null references bag_transports (id) on delete cascade,
  packed_bag_id uuid not null references packed_biochar_bags (id),
  qr_code text not null,
  weight_kg numeric not null,
  primary key (transport_id, packed_bag_id)
);

create unique index if not exists bag_transport_items_bag_idx
  on bag_transport_items (packed_bag_id);

alter table on_site_stores enable row level security;
alter table bag_transports enable row level security;
alter table bag_transport_items enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on on_site_stores to web_anon';
    execute 'grant select, insert, update, delete on bag_transports to web_anon';
    execute 'grant select, insert, update, delete on bag_transport_items to web_anon';
    execute 'drop policy if exists on_site_stores_api on on_site_stores';
    execute 'create policy on_site_stores_api on on_site_stores for all to web_anon using (true) with check (true)';
    execute 'drop policy if exists bag_transports_api on bag_transports';
    execute 'create policy bag_transports_api on bag_transports for all to web_anon using (true) with check (true)';
    execute 'drop policy if exists bag_transport_items_api on bag_transport_items';
    execute 'create policy bag_transport_items_api on bag_transport_items for all to web_anon using (true) with check (true)';
  end if;
end $$;
