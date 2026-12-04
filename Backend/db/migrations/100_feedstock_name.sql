-- A feedstock keeps its material (cotton, corn cobs) and also has a name
-- used wherever it is chosen, such as cotton - 1.

alter table public.feedstocks
  add column if not exists name text;

comment on column public.feedstocks.name is
  'Name shown when this feedstock is chosen, such as cotton - 1. biomass_type stays the material.';

with numbered as (
  select
    id,
    btrim(biomass_type) || ' - ' || row_number() over (
      partition by lower(btrim(biomass_type))
      order by created_at nulls last, id
    ) as generated_name
  from public.feedstocks
  where biomass_type is not null
    and btrim(biomass_type) <> ''
)
update public.feedstocks as feedstock
set name = numbered.generated_name
from numbered
where feedstock.id = numbered.id
  and (feedstock.name is null or btrim(feedstock.name) = '');

create unique index if not exists feedstocks_name_active_key
  on public.feedstocks (lower(btrim(name)))
  where deleted_at is null
    and name is not null
    and btrim(name) <> '';

create or replace function public.create_explicit_production_batch(
  p_zone_id uuid,
  p_feedstock_id uuid,
  p_started date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  zone_name text;
  zone_registry text;
  feed_name text;
  serial integer;
  new_id uuid;
begin
  if p_started is null then
    raise exception 'Enter the start date.';
  end if;

  select name, registry into zone_name, zone_registry
  from zones
  where id = p_zone_id;

  if zone_name is null then
    raise exception 'Choose a zone.';
  end if;

  if zone_registry not in ('rainbow', 'both') then
    raise exception 'Production batches are for Rainbow zones.';
  end if;

  select coalesce(nullif(btrim(name), ''), biomass_type) into feed_name
  from feedstocks
  where id = p_feedstock_id
    and deleted_at is null;

  if feed_name is null then
    raise exception 'Choose a feedstock.';
  end if;

  if exists (
    select 1
    from rainbow_production_batches
    where explicit
      and zone_id = p_zone_id
      and feedstock_id = p_feedstock_id
      and ended_on is null
  ) then
    raise exception 'This zone already has an open production batch for that feedstock.';
  end if;

  serial := nextval('rainbow_production_batch_serial');

  insert into rainbow_production_batches (
    serial,
    zone_id,
    site_name,
    feedstock_name,
    feedstock_id,
    started_on,
    ended_on,
    dry_biochar_tonnes,
    batch_code,
    explicit,
    operation_model
  ) values (
    serial,
    p_zone_id,
    zone_name,
    feed_name,
    p_feedstock_id,
    p_started,
    null,
    0,
    format_rainbow_production_batch_code(zone_name, feed_name, p_started, null, serial),
    true,
    null
  )
  returning id into new_id;

  return new_id;
end;
$$;

notify pgrst, 'reload schema';
