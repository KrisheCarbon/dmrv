-- A closed production batch is one zone and one feedstock.
-- Each site that ran a kiln in that batch has its own Site Composite Sample.
-- Those bags are then combined into one Production Batch Representative Sample.
-- What remains of that combined pile is the retention sample, stored for two years.
-- What remains of each site pile can be applied once the lab report is uploaded.
-- Neither pile is a mixing entry.

begin;

alter table public.rainbow_site_composite_samples
  add column if not exists zone_site_id uuid references public.zone_sites (id);

alter table public.rainbow_site_composite_samples
  add column if not exists remainder_kg numeric;

alter table public.rainbow_site_composite_samples
  drop constraint if exists rainbow_site_composite_samples_remainder_kg;

alter table public.rainbow_site_composite_samples
  add constraint rainbow_site_composite_samples_remainder_kg
  check (remainder_kg is null or remainder_kg > 0);

alter table public.rainbow_site_composite_samples
  drop constraint if exists rainbow_site_composite_samples_production_batch_id_key;

-- Attach an older one-per-batch sample to the site named on the batch.
update public.rainbow_site_composite_samples s
set zone_site_id = zs.id
from public.rainbow_production_batches b
join public.zone_sites zs
  on zs.zone_id = b.zone_id
 and lower(btrim(zs.site_name)) = lower(btrim(b.site_name))
where s.production_batch_id = b.id
  and s.zone_site_id is null;

-- If every kiln run in the batch sat on one site, use that site.
update public.rainbow_site_composite_samples s
set zone_site_id = only_site.zone_site_id
from (
  select r.production_batch_id, min(k.zone_site_id::text)::uuid as zone_site_id
  from public.rainbow_pyrolysis_batches r
  join public.kontikkis k on k.id = r.kontikki_id
  where k.zone_site_id is not null
    and r.submission_status = 'submitted'
  group by r.production_batch_id
  having count(distinct k.zone_site_id) = 1
) only_site
where s.production_batch_id = only_site.production_batch_id
  and s.zone_site_id is null;

create unique index if not exists rainbow_site_composite_samples_batch_site_uidx
  on public.rainbow_site_composite_samples (production_batch_id, zone_site_id)
  where zone_site_id is not null;

create unique index if not exists rainbow_site_composite_samples_batch_unassigned_uidx
  on public.rainbow_site_composite_samples (production_batch_id)
  where zone_site_id is null;

comment on column public.rainbow_site_composite_samples.zone_site_id is
  'The site whose Site Composite Pile this bag came from. One bag per site per production batch.';

comment on column public.rainbow_site_composite_samples.remainder_kg is
  'Kilograms left in the Site Composite Pile after the site sample bag was taken.';

create table if not exists public.rainbow_production_batch_samples (
  id uuid primary key default gen_random_uuid(),
  production_batch_id uuid not null unique references public.rainbow_production_batches (id),
  collected_by uuid references public.users (id),
  collector_name text not null,
  collected_at timestamptz not null,
  latitude double precision not null,
  longitude double precision not null,
  sample_qr_code text not null,
  photos jsonb not null,
  retention_kg numeric,
  retention_until date not null,
  dispatched_at timestamptz,
  dispatch_proof jsonb,
  lab_report jsonb,
  created_at timestamptz not null default now(),
  constraint rainbow_production_batch_samples_coords check (
    latitude between -90 and 90 and longitude between -180 and 180
  ),
  constraint rainbow_production_batch_samples_photos_array check (jsonb_typeof(photos) = 'array'),
  constraint rainbow_production_batch_samples_retention_kg check (
    retention_kg is null or retention_kg > 0
  )
);

create unique index if not exists rainbow_production_batch_samples_qr_key
  on public.rainbow_production_batch_samples (lower(btrim(sample_qr_code)));

comment on table public.rainbow_production_batch_samples is
  'The Production Batch Representative Sample sent to the lab. One per closed zone batch, after every site composite sample is in.';

comment on column public.rainbow_production_batch_samples.retention_until is
  'The retention pile stays in storage until this day, two years after the sample was taken.';

create table if not exists public.rainbow_sample_remainder_applications (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('site_pile', 'retention')),
  site_composite_sample_id uuid references public.rainbow_site_composite_samples (id),
  production_batch_sample_id uuid references public.rainbow_production_batch_samples (id),
  production_batch_id uuid not null references public.rainbow_production_batches (id),
  weight_kg numeric not null check (weight_kg > 0),
  farm_id uuid not null references public.farms (id),
  farmer_name text not null,
  applied_on date not null,
  latitude double precision,
  longitude double precision,
  notes text,
  proof jsonb,
  created_by uuid references public.users (id),
  created_at timestamptz not null default now(),
  constraint rainbow_sample_remainder_source_link check (
    (source = 'site_pile' and site_composite_sample_id is not null and production_batch_sample_id is null)
    or
    (source = 'retention' and production_batch_sample_id is not null and site_composite_sample_id is null)
  ),
  constraint rainbow_sample_remainder_coords check (
    (latitude is null and longitude is null)
    or (latitude between -90 and 90 and longitude between -180 and 180)
  )
);

comment on table public.rainbow_sample_remainder_applications is
  'Application of sampling leftovers. Separate from mixing entries and packed bags.';

create or replace view public.closed_rainbow_production_batch_sites as
select
  b.id as production_batch_id,
  b.batch_code,
  case
    when k.zone_site_id is null then coalesce(nullif(btrim(b.site_name), ''), 'Site')
    else coalesce(nullif(btrim(zs.site_name), ''), 'Site')
  end as site_name,
  k.zone_site_id,
  coalesce(k.zone_site_id::text, 'unassigned') as site_key,
  b.feedstock_name,
  coalesce(nullif(btrim(z.name), ''), 'Zone') as zone_name,
  b.started_on,
  b.ended_on,
  b.dry_biochar_tonnes,
  count(r.id)::integer as run_count
from public.rainbow_production_batches b
join public.rainbow_pyrolysis_batches r
  on r.production_batch_id = b.id
 and r.submission_status = 'submitted'
left join public.kontikkis k on k.id = r.kontikki_id
left join public.zone_sites zs on zs.id = k.zone_site_id
left join public.zones z on z.id = b.zone_id
where b.ended_on is not null
group by
  b.id,
  b.batch_code,
  b.site_name,
  b.feedstock_name,
  b.started_on,
  b.ended_on,
  b.dry_biochar_tonnes,
  z.name,
  k.zone_site_id,
  zs.site_name;

comment on view public.closed_rainbow_production_batch_sites is
  'One row per site that produced biochar in a closed Rainbow production batch.';

do $$
declare
  role_name text;
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select on public.closed_rainbow_production_batch_sites to web_anon';
    execute 'grant select, insert, update on public.rainbow_site_composite_samples to web_anon';
    execute 'grant select, insert, update on public.rainbow_production_batch_samples to web_anon';
    execute 'grant select, insert on public.rainbow_sample_remainder_applications to web_anon';
    execute 'alter table public.rainbow_production_batch_samples enable row level security';
    execute 'alter table public.rainbow_sample_remainder_applications enable row level security';
    execute 'drop policy if exists rainbow_production_batch_samples_api on public.rainbow_production_batch_samples';
    execute 'create policy rainbow_production_batch_samples_api on public.rainbow_production_batch_samples for all to web_anon using (true) with check (true)';
    execute 'drop policy if exists rainbow_sample_remainder_applications_api on public.rainbow_sample_remainder_applications';
    execute 'create policy rainbow_sample_remainder_applications_api on public.rainbow_sample_remainder_applications for all to web_anon using (true) with check (true)';
  end if;
  for role_name in
    select rolname from pg_roles
    where rolname in ('authenticator', 'krishecarbon', 'authenticated')
  loop
    execute format(
      'grant select on public.closed_rainbow_production_batch_sites to %I',
      role_name
    );
    execute format(
      'grant select, insert, update on public.rainbow_production_batch_samples to %I',
      role_name
    );
    execute format(
      'grant select, insert on public.rainbow_sample_remainder_applications to %I',
      role_name
    );
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
