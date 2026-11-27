-- One Site Composite Sample per closed Rainbow production batch.
-- The kiln runs that filled the pile stay on rainbow_pyrolysis_batches.
-- This row is the supervisor's mix of that pile, taken after the batch closes.

create table if not exists rainbow_site_composite_samples (
  id uuid primary key default gen_random_uuid(),
  production_batch_id uuid not null unique references rainbow_production_batches (id),
  collected_by uuid references users (id),
  collector_name text not null,
  collected_at timestamptz not null,
  latitude double precision not null,
  longitude double precision not null,
  photos jsonb not null,
  created_at timestamptz not null default now(),
  constraint rainbow_site_composite_samples_coords check (
    latitude between -90 and 90 and longitude between -180 and 180
  ),
  constraint rainbow_site_composite_samples_photos_array check (jsonb_typeof(photos) = 'array')
);

comment on table rainbow_site_composite_samples is
  'One sample taken from the Site Composite Pile after a Rainbow production batch closes.';

comment on column rainbow_site_composite_samples.photos is
  'Five photos, in Rainbow mix order: ground, shovel_first, spots_first, shovel_second, sample.';

create or replace view public.closed_rainbow_production_batches as
select
  b.id,
  b.batch_code,
  b.site_name,
  b.feedstock_name,
  coalesce(nullif(btrim(p.name), ''), 'Producer') as producer_name,
  b.started_on,
  b.ended_on,
  b.dry_biochar_tonnes,
  (
    select count(*)::integer
    from public.rainbow_pyrolysis_batches r
    where r.production_batch_id = b.id
  ) as run_count
from public.rainbow_production_batches b
left join public.biochar_producers p on p.id = b.producer_id
where b.ended_on is not null;

comment on view public.closed_rainbow_production_batches is
  'Closed Rainbow production batches. One row is one Site Composite Sample, whatever the kiln-run count.';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select on public.closed_rainbow_production_batches to web_anon';
    execute 'grant select, insert on public.rainbow_site_composite_samples to web_anon';
    execute 'alter table public.rainbow_site_composite_samples enable row level security';
    execute 'drop policy if exists rainbow_site_composite_samples_api on public.rainbow_site_composite_samples';
    execute 'create policy rainbow_site_composite_samples_api on public.rainbow_site_composite_samples for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';
