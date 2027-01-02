-- Batch IDs now write the date as DDMMYY.
--   Kiln run:         SG-001-281226-01
--   Production batch: PB-SG-191226-1

begin;

do $$
declare
  copy record;
  paused text[];
  trigger_name text;
  col text;
  rewrite_runs boolean;
  rewrite_batches boolean;
begin
  lock table rainbow_production_batches, rainbow_pyrolysis_batches in share row exclusive mode;

  -- Only rewrite stored IDs while the assigning functions still use YYMMDD.
  rewrite_runs := pg_get_functiondef('public.assign_rainbow_kiln_run_code()'::regprocedure) like '%YYMMDD%';
  rewrite_batches := pg_get_functiondef('public.assign_rainbow_production_batch_code()'::regprocedure) like '%YYMMDD%';

  create temp table batch_id_renames (
    kind text not null,
    id uuid not null,
    old_code text not null,
    new_code text not null
  ) on commit drop;

  if rewrite_runs then
    insert into batch_id_renames
    select 'run', id, kiln_run_code,
      regexp_replace(kiln_run_code, '^(.*)-([0-9]{2})([0-9]{2})([0-9]{2})-([0-9]+)$', '\1-\4\3\2-\5')
    from rainbow_pyrolysis_batches
    where kiln_run_code ~ '-[0-9]{6}-[0-9]+$';
  end if;

  if rewrite_batches then
    insert into batch_id_renames
    select 'batch', id, batch_code,
      regexp_replace(batch_code, '^(PB-.*)-([0-9]{2})([0-9]{2})([0-9]{2})-([0-9]+)$', '\1-\4\3\2-\5')
    from rainbow_production_batches
    where batch_code ~ '^PB-.*-[0-9]{6}-[0-9]+$';
  end if;

  -- Pause triggers so the fixed-ID rules and edit timestamps stay untouched.
  for copy in
    select distinct c.table_name::text as tbl
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public'
      and t.table_type = 'BASE TABLE'
      and c.data_type = 'text'
      and c.column_name in ('batch_code', 'kiln_run_code', 'generated_batch_code',
        'production_batch_code', 'production_batch_label', 'batch_label')
      and (c.column_name <> 'batch_code' or c.table_name = 'rainbow_production_batches')
  loop
    select coalesce(array_agg(tgname::text), '{}') into paused
    from pg_trigger
    where tgrelid = format('public.%I', copy.tbl)::regclass
      and not tgisinternal and tgenabled = 'O';
    foreach trigger_name in array paused loop
      execute format('alter table public.%I disable trigger %I', copy.tbl, trigger_name);
    end loop;

    if copy.tbl = 'rainbow_production_batches' then
      update rainbow_production_batches b set batch_code = 'renaming-' || b.id
      from batch_id_renames r where r.kind = 'batch' and r.id = b.id;
      update rainbow_production_batches b set batch_code = r.new_code
      from batch_id_renames r where r.kind = 'batch' and r.id = b.id;
    elsif copy.tbl = 'rainbow_pyrolysis_batches' then
      update rainbow_pyrolysis_batches b set kiln_run_code = 'renaming-' || b.id
      from batch_id_renames r where r.kind = 'run' and r.id = b.id;
      update rainbow_pyrolysis_batches b set kiln_run_code = r.new_code
      from batch_id_renames r where r.kind = 'run' and r.id = b.id;
    end if;

    for col in
      select column_name::text
      from information_schema.columns
      where table_schema = 'public' and table_name = copy.tbl and data_type = 'text'
        and column_name in ('generated_batch_code', 'production_batch_code', 'production_batch_label', 'batch_label')
    loop
      execute format(
        'update public.%I t set %I = r.new_code from batch_id_renames r where t.%I = r.old_code',
        copy.tbl, col, col
      );
    end loop;

    foreach trigger_name in array paused loop
      execute format('alter table public.%I enable trigger %I', copy.tbl, trigger_name);
    end loop;
  end loop;
end $$;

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

  new.kiln_run_code := kiln || '-' || to_char(run_day, 'DDMMYY') || '-'
    || case when serial < 100 then lpad(serial::text, 2, '0') else serial::text end;
  return new;
end;
$$;

create or replace function public.assign_rainbow_production_batch_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_code record;
begin
  if tg_op = 'UPDATE' and old.zone_number is not null then
    new.zone_number := old.zone_number;
    new.batch_code := old.batch_code;
    return new;
  end if;

  select * into next_code from next_rainbow_production_batch_number(new.zone_id, new.site_name);
  new.zone_number := next_code.o_number;
  new.batch_code := 'PB-' || next_code.o_prefix || '-' || to_char(new.started_on, 'DDMMYY')
    || '-' || next_code.o_number::text;
  return new;
end;
$$;

commit;

notify pgrst, 'reload schema';
