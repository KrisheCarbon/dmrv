-- A Rainbow production batch is created first, with a start date and one feedstock.
-- Hub, mobile, and sites are added under that batch. Kontikkis are assigned there,
-- and the three density runs, their dates, and the video link live on the assignment.
-- The batch feedstock is the only feedstock those kilns record.

begin;

alter table public.rainbow_production_batches
  add column if not exists feedstock_id uuid references public.feedstocks (id),
  add column if not exists operation_model text,
  add column if not exists explicit boolean not null default false;

alter table public.rainbow_production_batches
  drop constraint if exists rainbow_production_batches_operation_model_check;

alter table public.rainbow_production_batches
  add constraint rainbow_production_batches_operation_model_check
  check (operation_model is null or operation_model in ('hub', 'mobile', 'both'));

comment on column public.rainbow_production_batches.explicit is
  'True when this batch was created in the production batch dashboard, not by an older kiln run.';

comment on column public.rainbow_production_batches.feedstock_id is
  'The one feedstock for every kiln assigned to this batch.';

create table if not exists public.production_batch_places (
  id uuid primary key default gen_random_uuid(),
  production_batch_id uuid not null references public.rainbow_production_batches (id) on delete cascade,
  kind text not null check (kind in ('hub', 'mobile')),
  zone_site_id uuid references public.zone_sites (id),
  created_at timestamptz not null default now(),
  constraint production_batch_places_site check (
    (kind = 'hub' and zone_site_id is not null)
    or (kind = 'mobile' and zone_site_id is null)
  )
);

create unique index if not exists production_batch_places_site_uidx
  on public.production_batch_places (production_batch_id, zone_site_id)
  where zone_site_id is not null;

create unique index if not exists production_batch_places_mobile_uidx
  on public.production_batch_places (production_batch_id)
  where kind = 'mobile';

create table if not exists public.production_batch_kilns (
  id uuid primary key default gen_random_uuid(),
  production_batch_id uuid not null references public.rainbow_production_batches (id) on delete cascade,
  place_id uuid not null references public.production_batch_places (id) on delete restrict,
  kontikki_id uuid not null references public.kontikkis (id),
  density_run_1_kg_m3 numeric,
  density_run_2_kg_m3 numeric,
  density_run_3_kg_m3 numeric,
  density_run_1_on date,
  density_run_2_on date,
  density_run_3_on date,
  density_video_url text,
  biochar_bulk_density_kg_m3 numeric,
  assigned_at timestamptz not null default now(),
  unique (production_batch_id, kontikki_id)
);

comment on table public.production_batch_kilns is
  'A kontikki assigned to one site line of a production batch. Density runs belong here, not on the kontikki.';

create index if not exists production_batch_kilns_kontikki_idx
  on public.production_batch_kilns (kontikki_id);

-- Tonnes use the density recorded on this batch's assignment when the kiln has one.
create or replace function public.rainbow_run_biochar_tonnes(p_batch_id uuid)
returns numeric
language sql
stable
as $$
  select coalesce((
    select
      case
        when r.volume_percent is null
          or k.capacity is null
          or coalesce(assigned.biochar_bulk_density_kg_m3, k.biochar_bulk_density_kg_m3) is null
          or r.volume_percent <= 0
          or k.capacity <= 0
          or coalesce(assigned.biochar_bulk_density_kg_m3, k.biochar_bulk_density_kg_m3) <= 0
        then 0
        else (k.capacity * r.volume_percent / 100.0)
             * coalesce(assigned.biochar_bulk_density_kg_m3, k.biochar_bulk_density_kg_m3)
             / 1000000.0
      end
    from rainbow_pyrolysis_batches r
    join kontikkis k on k.id = r.kontikki_id
    left join production_batch_kilns assigned
      on assigned.kontikki_id = r.kontikki_id
     and assigned.production_batch_id = r.production_batch_id
    where r.id = p_batch_id
  ), 0);
$$;

do $$
begin
  if to_regprocedure('public.assign_rainbow_production_batch_auto(uuid)') is null
     and to_regprocedure('public.assign_rainbow_production_batch(uuid)') is not null then
    alter function public.assign_rainbow_production_batch(uuid)
      rename to assign_rainbow_production_batch_auto;
  end if;
end $$;

create or replace function public.assign_rainbow_production_batch(p_batch_id uuid)
returns text
language plpgsql
as $$
declare
  run record;
  explicit record;
  total numeric;
begin
  select
    b.id,
    b.kontikki_id,
    b.generated_batch_code,
    b.production_batch_id,
    b.submission_status,
    coalesce(b.info_saved_at, b.created_at) as run_at
  into run
  from rainbow_pyrolysis_batches b
  where b.id = p_batch_id;

  if not found then
    return null;
  end if;

  if run.submission_status is distinct from 'submitted' then
    return run.generated_batch_code;
  end if;

  if run.production_batch_id is not null then
    return assign_rainbow_production_batch_auto(p_batch_id);
  end if;

  select
    pb.id,
    pb.batch_code,
    pb.feedstock_id,
    pb.feedstock_name,
    pb.started_on
  into explicit
  from production_batch_kilns pk
  join rainbow_production_batches pb on pb.id = pk.production_batch_id
  where pk.kontikki_id = run.kontikki_id
    and pb.explicit
    and pb.ended_on is null
  limit 1;

  if explicit.id is null then
    return assign_rainbow_production_batch_auto(p_batch_id);
  end if;

  update rainbow_pyrolysis_batches
  set production_batch_id = explicit.id,
      generated_batch_code = explicit.batch_code,
      feedstock_id = explicit.feedstock_id,
      feedstock_name = explicit.feedstock_name
  where id = p_batch_id;

  update rainbow_production_batches
  set dry_biochar_tonnes = (
    select coalesce(sum(rainbow_run_biochar_tonnes(id)), 0)
    from rainbow_pyrolysis_batches
    where production_batch_id = explicit.id
      and submission_status = 'submitted'
  )
  where id = explicit.id
  returning dry_biochar_tonnes into total;

  if total >= 200
     or (run.run_at at time zone 'Asia/Kolkata')::date
        >= (explicit.started_on + interval '6 months')::date then
    perform close_rainbow_production_batch(
      explicit.id,
      (run.run_at at time zone 'Asia/Kolkata')::date
    );
  else
    perform refresh_rainbow_production_batch_code(explicit.id);
  end if;

  return (select generated_batch_code from rainbow_pyrolysis_batches where id = p_batch_id);
end;
$$;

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
  feed_zone uuid;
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

  select biomass_type, zone_id into feed_name, feed_zone
  from feedstocks
  where id = p_feedstock_id
    and deleted_at is null;

  if feed_name is null then
    raise exception 'Choose a feedstock.';
  end if;

  if feed_zone is distinct from p_zone_id then
    raise exception 'That feedstock is not on this zone.';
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

do $$
declare
  role_name text;
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on public.production_batch_places to web_anon';
    execute 'grant select, insert, update, delete on public.production_batch_kilns to web_anon';
    execute 'grant execute on function public.create_explicit_production_batch(uuid, uuid, date) to web_anon';
    execute 'grant execute on function public.assign_rainbow_production_batch(uuid) to web_anon';
    execute 'grant execute on function public.assign_rainbow_production_batch_auto(uuid) to web_anon';
  end if;
  for role_name in
    select rolname from pg_roles
    where rolname in ('authenticator', 'krishecarbon', 'authenticated')
  loop
    execute format(
      'grant select, insert, update, delete on public.production_batch_places to %I',
      role_name
    );
    execute format(
      'grant select, insert, update, delete on public.production_batch_kilns to %I',
      role_name
    );
    execute format(
      'grant execute on function public.create_explicit_production_batch(uuid, uuid, date) to %I',
      role_name
    );
    execute format(
      'grant execute on function public.assign_rainbow_production_batch(uuid) to %I',
      role_name
    );
    execute format(
      'grant execute on function public.assign_rainbow_production_batch_auto(uuid) to %I',
      role_name
    );
  end loop;
end $$;

notify pgrst, 'reload schema';

commit;
