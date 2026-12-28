-- Readable Rainbow kiln run ID: <kiln>-<YYMMDD>-<run of the day>, e.g. SG-001-261228-01.
-- Assigned once when a run is submitted. The counter keeps numbers from being reused.

alter table rainbow_pyrolysis_batches add column if not exists kiln_run_code text;

create unique index if not exists rainbow_pyrolysis_batches_kiln_run_code_key
  on rainbow_pyrolysis_batches (kiln_run_code)
  where kiln_run_code is not null;

create table if not exists rainbow_kiln_run_counters (
  kiln_code text not null,
  run_on date not null,
  last_serial integer not null,
  primary key (kiln_code, run_on)
);

alter table rainbow_kiln_run_counters enable row level security;

create or replace function public.assign_rainbow_kiln_run_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kiln text;
  run_day date;
  serial integer;
begin
  if tg_op = 'UPDATE' and old.kiln_run_code is not null then
    new.kiln_run_code := old.kiln_run_code;
    return new;
  end if;

  new.kiln_run_code := null;
  if new.submission_status is distinct from 'submitted' then
    return new;
  end if;

  kiln := upper(btrim(coalesce(new.kontikki_code, '')));
  if kiln = '' then
    kiln := 'KILN';
  end if;
  run_day := (coalesce(new.info_saved_at, new.created_at, now()) at time zone 'Asia/Kolkata')::date;

  insert into rainbow_kiln_run_counters as c (kiln_code, run_on, last_serial)
  values (kiln, run_day, 1)
  on conflict (kiln_code, run_on) do update set last_serial = c.last_serial + 1
  returning c.last_serial into serial;

  new.kiln_run_code := kiln || '-' || to_char(run_day, 'YYMMDD') || '-'
    || case when serial < 100 then lpad(serial::text, 2, '0') else serial::text end;
  return new;
end;
$$;

drop trigger if exists rainbow_pyrolysis_batches_kiln_run_code on rainbow_pyrolysis_batches;
create trigger rainbow_pyrolysis_batches_kiln_run_code
  before insert or update on rainbow_pyrolysis_batches
  for each row execute function public.assign_rainbow_kiln_run_code();

-- Backfill existing submitted runs in date order without firing other triggers.
do $$
declare
  run_id uuid;
  paused text[];
  trigger_name text;
begin
  select coalesce(array_agg(tgname::text), '{}') into paused
  from pg_trigger
  where tgrelid = 'public.rainbow_pyrolysis_batches'::regclass
    and not tgisinternal
    and tgenabled = 'O'
    and tgname <> 'rainbow_pyrolysis_batches_kiln_run_code';

  foreach trigger_name in array paused loop
    execute format('alter table public.rainbow_pyrolysis_batches disable trigger %I', trigger_name);
  end loop;

  for run_id in
    select id from rainbow_pyrolysis_batches
    where submission_status = 'submitted' and kiln_run_code is null
    order by coalesce(info_saved_at, created_at), created_at, id
  loop
    update rainbow_pyrolysis_batches set kiln_run_code = null where id = run_id;
  end loop;

  foreach trigger_name in array paused loop
    execute format('alter table public.rainbow_pyrolysis_batches enable trigger %I', trigger_name);
  end loop;
end $$;

notify pgrst, 'reload schema';
