-- Short Rainbow production batch ID: PB-<zone>-<YYMMDD start>-<number in zone>,
-- e.g. PB-SG-261219-1. The ID is fixed when the batch is created.

create table if not exists rainbow_production_batch_counters (
  zone_key text primary key,
  prefix text not null unique,
  last_number integer not null default 0
);

alter table rainbow_production_batch_counters enable row level security;

alter table rainbow_production_batches add column if not exists zone_number integer;

create or replace function public.rainbow_production_batch_prefix(p_zone_id uuid, p_site text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  found_prefix text;
  zone_label text;
begin
  if p_zone_id is not null then
    select upper(btrim(split_part(k.kontikki_code, '-', 1))) into found_prefix
    from kontikkis k
    where k.zone_id = p_zone_id
      and position('-' in coalesce(k.kontikki_code, '')) > 1
    group by 1
    order by count(*) desc, 1
    limit 1;
    found_prefix := nullif(regexp_replace(coalesce(found_prefix, ''), '[^A-Z0-9]', '', 'g'), '');
    if found_prefix is not null then
      return found_prefix;
    end if;
    select name into zone_label from zones where id = p_zone_id;
  end if;

  zone_label := upper(regexp_replace(coalesce(zone_label, p_site, ''), '[^A-Za-z0-9 ]', '', 'g'));
  zone_label := btrim(zone_label);
  if zone_label = '' then
    return 'ZONE';
  end if;
  if position(' ' in zone_label) > 0 then
    select string_agg(left(word, 1), '') into found_prefix
    from regexp_split_to_table(zone_label, '\s+') as word;
    return left(found_prefix, 4);
  end if;
  return left(zone_label, 2);
end;
$$;

create or replace function public.next_rainbow_production_batch_number(
  p_zone_id uuid,
  p_site text,
  out o_prefix text,
  out o_number integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  key text := coalesce(p_zone_id::text, 'site:' || lower(btrim(coalesce(p_site, ''))));
  base text;
  candidate text;
  attempt integer := 1;
begin
  perform pg_advisory_xact_lock(hashtext('rainbow_production_batch_counters'));

  update rainbow_production_batch_counters
  set last_number = last_number + 1
  where zone_key = key
  returning prefix, last_number into o_prefix, o_number;
  if found then
    return;
  end if;

  base := rainbow_production_batch_prefix(p_zone_id, p_site);
  candidate := base;
  while exists (select 1 from rainbow_production_batch_counters where prefix = candidate) loop
    attempt := attempt + 1;
    candidate := base || attempt::text;
  end loop;

  insert into rainbow_production_batch_counters (zone_key, prefix, last_number)
  values (key, candidate, 1);
  o_prefix := candidate;
  o_number := 1;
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
  new.batch_code := 'PB-' || next_code.o_prefix || '-' || to_char(new.started_on, 'YYMMDD')
    || '-' || next_code.o_number::text;
  return new;
end;
$$;

create or replace function refresh_rainbow_production_batch_code(p_id uuid)
returns text
language plpgsql
as $$
declare
  code text;
begin
  select batch_code into code from rainbow_production_batches where id = p_id;
  if not found then
    return null;
  end if;

  update rainbow_pyrolysis_batches
  set generated_batch_code = code
  where production_batch_id = p_id
    and generated_batch_code is distinct from code;

  return code;
end;
$$;

drop trigger if exists rainbow_production_batches_assign_code on rainbow_production_batches;

-- Rename existing batches. An automatic batch that predates the first batch
-- created in the portal for the same zone is numbered 0.
do $$
declare
  rec record;
  next_code record;
  new_code text;
  copy record;
  paused text[];
  trigger_name text;
begin
  for rec in
    select b.id, b.zone_id, b.site_name, b.started_on, b.batch_code,
      (not b.explicit and b.started_on < (
        select min(e.started_on) from rainbow_production_batches e
        where e.explicit and e.zone_id = b.zone_id
      ) and b.id = (
        select f.id from rainbow_production_batches f
        where f.zone_id = b.zone_id
        order by f.started_on, f.serial
        limit 1
      )) as is_earlier_auto
    from rainbow_production_batches b
    where b.zone_number is null
    order by b.started_on, b.serial
  loop
    select * into next_code from next_rainbow_production_batch_number(rec.zone_id, rec.site_name);
    if coalesce(rec.is_earlier_auto, false) then
      update rainbow_production_batch_counters set last_number = 0 where zone_key = rec.zone_id::text;
      next_code.o_number := 0;
    end if;
    new_code := 'PB-' || next_code.o_prefix || '-' || to_char(rec.started_on, 'YYMMDD')
      || '-' || next_code.o_number::text;

    update rainbow_production_batches
    set batch_code = new_code, zone_number = next_code.o_number
    where id = rec.id;

    for copy in
      select c.table_name::text as tbl, c.column_name::text as col
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = 'public'
        and t.table_type = 'BASE TABLE'
        and c.table_name <> 'rainbow_production_batches'
        and c.column_name in ('generated_batch_code', 'production_batch_code', 'production_batch_label', 'batch_label')
        and c.data_type = 'text'
    loop
      select coalesce(array_agg(tgname::text), '{}') into paused
      from pg_trigger
      where tgrelid = format('public.%I', copy.tbl)::regclass
        and not tgisinternal and tgenabled = 'O';
      foreach trigger_name in array paused loop
        execute format('alter table public.%I disable trigger %I', copy.tbl, trigger_name);
      end loop;
      execute format('update public.%I set %I = $1 where %I = $2', copy.tbl, copy.col, copy.col)
        using new_code, rec.batch_code;
      foreach trigger_name in array paused loop
        execute format('alter table public.%I enable trigger %I', copy.tbl, trigger_name);
      end loop;
    end loop;

    perform refresh_rainbow_production_batch_code(rec.id);
  end loop;
end $$;

create unique index if not exists rainbow_production_batches_batch_code_key
  on rainbow_production_batches (batch_code);

create trigger rainbow_production_batches_assign_code
  before insert or update on rainbow_production_batches
  for each row execute function public.assign_rainbow_production_batch_code();

notify pgrst, 'reload schema';
