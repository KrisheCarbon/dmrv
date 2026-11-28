-- Production start date, bulk-density tonnes, and the missing closed-batch view.
-- A site composite sample is due when a production batch reaches 200 tonnes
-- (kiln volume × the feedstock bulk density) or 6 months after it started.

alter table biochar_producers
  add column if not exists production_started_on date;

comment on column biochar_producers.production_started_on is
  'The day this producer started production. The first production batch uses this date.';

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

-- Tonnes = filled kiln litres × feedstock bulk density (kg/m³) / 1,000,000.
create or replace function rainbow_run_biochar_tonnes(p_batch_id uuid)
returns numeric
language sql
stable
as $$
  select coalesce((
    select
      case
        when r.volume_percent is null
          or k.capacity is null
          or f.biochar_bulk_density_kg_m3 is null
          or r.volume_percent <= 0
          or k.capacity <= 0
          or f.biochar_bulk_density_kg_m3 <= 0
        then 0
        else (k.capacity * r.volume_percent / 100.0)
             * f.biochar_bulk_density_kg_m3
             / 1000000.0
      end
    from rainbow_pyrolysis_batches r
    join kontikkis k on k.id = r.kontikki_id
    left join feedstocks f on f.id = r.feedstock_id
    where r.id = p_batch_id
  ), 0);
$$;

create or replace function assign_rainbow_production_batch(p_batch_id uuid)
returns text
language plpgsql
as $$
declare
  run record;
  site text;
  feedstock text;
  run_on date;
  kiln_on date;
  tonnes numeric;
  producer_started date;
  open_id uuid;
  open_started date;
  open_tonnes numeric;
  last_on date;
  new_id uuid;
  serial integer;
  total numeric;
begin
  select
    b.id,
    b.producer_id,
    b.producer_name,
    b.feedstock_name,
    b.location_address,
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
    update rainbow_production_batches
    set dry_biochar_tonnes = (
      select coalesce(sum(rainbow_run_biochar_tonnes(id)), 0)
      from rainbow_pyrolysis_batches
      where production_batch_id = run.production_batch_id
        and submission_status = 'submitted'
    )
    where id = run.production_batch_id;
    return run.generated_batch_code;
  end if;

  feedstock := coalesce(nullif(btrim(run.feedstock_name), ''), 'Feedstock');

  perform pg_advisory_xact_lock(
    hashtext(coalesce(run.producer_id::text, '') || '|' || lower(feedstock))
  );

  select ps.site_name into site
  from producer_sites ps
  where ps.biochar_producer_id = run.producer_id
    and nullif(btrim(ps.site_name), '') is not null
  order by
    case
      when run.location_address is not null
       and position(lower(btrim(ps.site_name)) in lower(run.location_address)) > 0
      then 0
      else 1
    end,
    ps.site_name
  limit 1;

  site := coalesce(nullif(btrim(site), ''), nullif(btrim(run.producer_name), ''), 'Site');
  kiln_on := (run.run_at at time zone 'Asia/Kolkata')::date;
  run_on := kiln_on;
  tonnes := rainbow_run_biochar_tonnes(p_batch_id);

  select production_started_on into producer_started
  from biochar_producers
  where id = run.producer_id;

  if producer_started is not null and not exists (
    select 1 from rainbow_production_batches
    where producer_id is not distinct from run.producer_id
  ) then
    run_on := least(run_on, producer_started);
  end if;

  select id, started_on, dry_biochar_tonnes
  into open_id, open_started, open_tonnes
  from rainbow_production_batches
  where producer_id is not distinct from run.producer_id
    and lower(feedstock_name) = lower(feedstock)
    and ended_on is null
  order by started_on, rainbow_production_batches.serial
  limit 1
  for update;

  if open_id is not null
     and (
       kiln_on >= (open_started + interval '6 months')::date
       or open_tonnes >= 200
       or open_tonnes + tonnes > 205
     ) then
    select max((coalesce(info_saved_at, created_at) at time zone 'Asia/Kolkata')::date)
    into last_on
    from rainbow_pyrolysis_batches
    where production_batch_id = open_id;

    perform close_rainbow_production_batch(open_id, coalesce(last_on, open_started));
    open_id := null;
  end if;

  if open_id is null then
    serial := nextval('rainbow_production_batch_serial');
    insert into rainbow_production_batches (
      serial,
      producer_id,
      site_name,
      feedstock_name,
      started_on,
      ended_on,
      dry_biochar_tonnes,
      batch_code
    ) values (
      serial,
      run.producer_id,
      site,
      feedstock,
      run_on,
      null,
      tonnes,
      format_rainbow_production_batch_code(site, feedstock, run_on, null, serial)
    )
    returning id into new_id;
  else
    new_id := open_id;
    update rainbow_production_batches
    set dry_biochar_tonnes = (
      select coalesce(sum(rainbow_run_biochar_tonnes(id)), 0)
      from rainbow_pyrolysis_batches
      where production_batch_id = new_id
         or id = p_batch_id
    )
    where id = new_id
    returning dry_biochar_tonnes into total;

    update rainbow_pyrolysis_batches
    set production_batch_id = new_id
    where id = p_batch_id;

    if total >= 200 or kiln_on >= (open_started + interval '6 months')::date then
      perform close_rainbow_production_batch(new_id, kiln_on);
    else
      perform refresh_rainbow_production_batch_code(new_id);
    end if;

    return (select generated_batch_code from rainbow_pyrolysis_batches where id = p_batch_id);
  end if;

  update rainbow_pyrolysis_batches
  set production_batch_id = new_id,
      generated_batch_code = (
        select batch_code from rainbow_production_batches where id = new_id
      )
  where id = p_batch_id;

  select dry_biochar_tonnes into total
  from rainbow_production_batches
  where id = new_id;

  if total >= 200 or kiln_on >= (run_on + interval '6 months')::date then
    perform close_rainbow_production_batch(new_id, kiln_on);
  end if;

  return (select generated_batch_code from rainbow_pyrolysis_batches where id = p_batch_id);
end;
$$;

create or replace function refresh_due_rainbow_production_batches()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  rec record;
begin
  update rainbow_production_batches b
  set dry_biochar_tonnes = coalesce((
    select sum(rainbow_run_biochar_tonnes(r.id))
    from rainbow_pyrolysis_batches r
    where r.production_batch_id = b.id
      and r.submission_status = 'submitted'
  ), 0);

  for rec in
    select
      b.id,
      b.started_on,
      coalesce(
        (
          select max((coalesce(r.info_saved_at, r.created_at) at time zone 'Asia/Kolkata')::date)
          from rainbow_pyrolysis_batches r
          where r.production_batch_id = b.id
        ),
        b.started_on
      ) as last_on
    from rainbow_production_batches b
    where b.ended_on is null
      and (
        b.dry_biochar_tonnes >= 200
        or (b.started_on + interval '6 months')::date
           <= (now() at time zone 'Asia/Kolkata')::date
      )
  loop
    perform close_rainbow_production_batch(rec.id, rec.last_on);
  end loop;
end;
$$;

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
  'Production batches ready for a site composite sample: 200 tonnes from feedstock bulk density, or 6 months after the batch started.';

do $$
declare
  role_name text;
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select on public.closed_rainbow_production_batches to web_anon';
    execute 'grant select, insert on public.rainbow_site_composite_samples to web_anon';
    execute 'grant execute on function public.refresh_due_rainbow_production_batches() to web_anon';
    execute 'alter table public.rainbow_site_composite_samples enable row level security';
    execute 'drop policy if exists rainbow_site_composite_samples_api on public.rainbow_site_composite_samples';
    execute 'create policy rainbow_site_composite_samples_api on public.rainbow_site_composite_samples for all to web_anon using (true) with check (true)';
  end if;
  for role_name in
    select rolname from pg_roles
    where rolname in ('authenticator', 'krishecarbon')
  loop
    execute format('grant select on public.closed_rainbow_production_batches to %I', role_name);
    execute format('grant select, insert on public.rainbow_site_composite_samples to %I', role_name);
    execute format('grant execute on function public.refresh_due_rainbow_production_batches() to %I', role_name);
  end loop;
end $$;

do $$
declare
  rec record;
begin
  for rec in
    select id
    from rainbow_pyrolysis_batches
    where submission_status = 'submitted'
      and production_batch_id is null
    order by coalesce(info_saved_at, created_at), id
  loop
    perform assign_rainbow_production_batch(rec.id);
  end loop;
end $$;

select refresh_due_rainbow_production_batches();

notify pgrst, 'reload schema';
