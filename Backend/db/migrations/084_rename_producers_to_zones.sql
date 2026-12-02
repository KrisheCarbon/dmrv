-- The operating site was called a producer. It is a zone.
-- Tables, columns, functions, and the payment-card scope values move with it.
-- Historical migration files stay as they were. This migration changes the live database.

begin;

do $$
begin
  if to_regclass('public.biochar_producers') is null then
    raise exception 'biochar_producers is not in this database; nothing to rename';
  end if;
  if to_regclass('public.zones') is not null then
    raise exception 'A zones table already exists, so producers cannot be renamed onto it';
  end if;
end $$;

alter table public.biochar_producers rename to zones;
alter table if exists public.producer_sites rename to zone_sites;
alter table if exists public.biochar_producer_clusters rename to zone_clusters;
alter table if exists public.biochar_producer_supervisors rename to zone_supervisors;
alter table if exists public.payment_rate_card_producers rename to payment_rate_card_zones;
alter table if exists public.training_session_producers rename to training_session_zones;

do $$
declare
  rec record;
  target text;
begin
  if exists (
    select 1
    from information_schema.columns a
    join information_schema.columns b
      on a.table_schema = b.table_schema
     and a.table_name = b.table_name
     and a.column_name <> b.column_name
    join pg_class c on c.relname = a.table_name
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where a.table_schema = 'public'
      and c.relkind = 'r'
      and a.column_name in ('producer_id', 'biochar_producer_id')
      and b.column_name in ('producer_id', 'biochar_producer_id')
  ) then
    raise exception 'A table has both producer_id and biochar_producer_id';
  end if;

  for rec in
    select c.relname as table_name, a.attname as column_name
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and a.attnum > 0
      and not a.attisdropped
      and a.attname ilike '%producer%'
    order by c.relname, a.attname
  loop
    target := replace(rec.column_name, 'biochar_producer_id', 'zone_id');
    target := replace(target, 'biochar_producer_supervisors', 'zone_supervisors');
    target := replace(target, 'biochar_producer_clusters', 'zone_clusters');
    target := replace(target, 'biochar_producers', 'zones');
    target := replace(target, 'PRODUCER', 'ZONE');
    target := replace(target, 'Producer', 'Zone');
    target := replace(target, 'producer', 'zone');
    if target = rec.column_name then
      raise exception 'No zone name for column %.%', rec.table_name, rec.column_name;
    end if;
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = rec.table_name
        and column_name = target
    ) then
      raise exception 'Column % already exists on %', target, rec.table_name;
    end if;
    execute format(
      'alter table public.%I rename column %I to %I',
      rec.table_name,
      rec.column_name,
      target
    );
  end loop;
end $$;

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'payment_rate_cards'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%producer%'
  loop
    execute format(
      'alter table public.payment_rate_cards drop constraint %I',
      constraint_name
    );
  end loop;
end $$;

update public.payment_rate_cards
set scope = 'all_zones'
where scope = 'all_producers';

update public.payment_rate_cards
set scope = 'zones'
where scope = 'producers';

alter table public.payment_rate_cards
  drop constraint if exists payment_rate_cards_scope_check;

alter table public.payment_rate_cards
  add constraint payment_rate_cards_scope_check
  check (scope in ('all_zones', 'zones', 'villages'));

create temp table _zone_function_defs (
  signature text,
  def text
) on commit drop;

insert into _zone_function_defs (signature, def)
select p.oid::regprocedure::text, pg_get_functiondef(p.oid)
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.prokind = 'f'
  and pg_get_functiondef(p.oid) ilike '%producer%';

do $$
declare
  rec record;
  updated text;
  extra text;
begin
  select string_agg(distinct caller.proname, ', ')
  into extra
  from pg_depend d
  join pg_proc caller on caller.oid = d.objid
  where d.refobjid in (select signature::regprocedure from _zone_function_defs)
    and d.classid = 'pg_proc'::regclass
    and d.deptype = 'n'
    and caller.oid not in (select signature::regprocedure from _zone_function_defs);
  if extra is not null then
    raise exception 'Other functions still call the producer functions: %', extra;
  end if;

  for rec in select signature from _zone_function_defs loop
    execute format('drop function if exists %s cascade', rec.signature);
  end loop;

  for rec in select def from _zone_function_defs loop
    updated := rec.def;
    updated := replace(updated, 'biochar_producer_supervisors', 'zone_supervisors');
    updated := replace(updated, 'biochar_producer_clusters', 'zone_clusters');
    updated := replace(updated, 'training_session_producers', 'training_session_zones');
    updated := replace(updated, 'payment_rate_card_producers', 'payment_rate_card_zones');
    updated := replace(updated, 'biochar_producers', 'zones');
    updated := replace(updated, 'biochar_producer_id', 'zone_id');
    updated := replace(updated, 'producer_sites', 'zone_sites');
    updated := replace(updated, 'PRODUCER', 'ZONE');
    updated := replace(updated, 'Producer', 'Zone');
    updated := replace(updated, 'producer', 'zone');
    if updated = rec.def then
      raise exception 'Function still mentions producer after rewrite';
    end if;
    execute updated;
  end loop;
end $$;

drop trigger if exists biochar_producers_lock_registry on public.zones;
drop trigger if exists zones_lock_registry on public.zones;
create trigger zones_lock_registry
  before update on public.zones
  for each row
  execute function public.zones_lock_registry();

drop function if exists public.biochar_producers_lock_registry();
drop function if exists public.producer_batch_token(text);

do $$
declare
  rec record;
begin
  for rec in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname ilike '%producer%'
  loop
    execute format('drop function %s', rec.signature);
  end loop;
end $$;

do $$
declare
  rec record;
  updated text;
begin
  for rec in
    select c.relname as view_name, pg_get_viewdef(c.oid, true) as def
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'v'
      and pg_get_viewdef(c.oid, true) ilike '%producer%'
  loop
    updated := rec.def;
    updated := replace(updated, 'biochar_producer_supervisors', 'zone_supervisors');
    updated := replace(updated, 'biochar_producer_clusters', 'zone_clusters');
    updated := replace(updated, 'biochar_producers', 'zones');
    updated := replace(updated, 'biochar_producer_id', 'zone_id');
    updated := replace(updated, 'producer_sites', 'zone_sites');
    updated := replace(updated, 'PRODUCER', 'ZONE');
    updated := replace(updated, 'Producer', 'Zone');
    updated := replace(updated, 'producer', 'zone');
    execute format('drop view if exists public.%I cascade', rec.view_name);
    execute format('create view public.%I as %s', rec.view_name, updated);
  end loop;
end $$;

drop view if exists public.closed_rainbow_production_batches;
create view public.closed_rainbow_production_batches as
select
  b.id,
  b.batch_code,
  b.site_name,
  b.feedstock_name,
  coalesce(nullif(btrim(p.name), ''), 'Zone') as zone_name,
  b.started_on,
  b.ended_on,
  b.dry_biochar_tonnes,
  (
    select count(*)::integer
    from public.rainbow_pyrolysis_batches r
    where r.production_batch_id = b.id
  ) as run_count
from public.rainbow_production_batches b
left join public.zones p on p.id = b.zone_id
where b.ended_on is not null;

do $$
declare
  role_name text;
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select on public.closed_rainbow_production_batches to web_anon';
  end if;
  for role_name in
    select rolname from pg_roles
    where rolname in ('authenticator', 'krishecarbon', 'authenticated')
  loop
    execute format(
      'grant select on public.closed_rainbow_production_batches to %I',
      role_name
    );
  end loop;
end $$;

do $$
declare
  rec record;
  target text;
begin
  for rec in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'i'
      and c.relname ilike '%producer%'
  loop
    target := replace(rec.relname, 'biochar_producer', 'zone');
    target := replace(target, 'producer', 'zone');
    if target <> rec.relname then
      execute format('alter index public.%I rename to %I', rec.relname, target);
    end if;
  end loop;

  for rec in
    select con.conname, c.relname as table_name
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and con.conname ilike '%producer%'
  loop
    target := replace(rec.conname, 'biochar_producer', 'zone');
    target := replace(target, 'producer', 'zone');
    if target <> rec.conname then
      execute format(
        'alter table public.%I rename constraint %I to %I',
        rec.table_name,
        rec.conname,
        target
      );
    end if;
  end loop;

  for rec in
    select pol.polname, c.relname as table_name
    from pg_policy pol
    join pg_class c on c.oid = pol.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and pol.polname ilike '%producer%'
  loop
    target := replace(rec.polname, 'biochar_producer', 'zone');
    target := replace(target, 'producer', 'zone');
    if target <> rec.polname then
      execute format(
        'alter policy %I on public.%I rename to %I',
        rec.polname,
        rec.table_name,
        target
      );
    end if;
  end loop;

  for rec in
    select tg.tgname, c.relname as table_name
    from pg_trigger tg
    join pg_class c on c.oid = tg.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and not tg.tgisinternal
      and tg.tgname ilike '%producer%'
  loop
    target := replace(rec.tgname, 'biochar_producers', 'zones');
    target := replace(target, 'biochar_producer', 'zone');
    target := replace(target, 'producer', 'zone');
    if target <> rec.tgname then
      execute format(
        'alter trigger %I on public.%I rename to %I',
        rec.tgname,
        rec.table_name,
        target
      );
    end if;
  end loop;
end $$;

do $$
declare
  leftovers text;
begin
  select string_agg(kind || ' ' || name, ', ')
  into leftovers
  from (
    select 'table' as kind, c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'v', 'm')
      and c.relname ilike '%producer%'
    union all
    select 'column', c.relname || '.' || a.attname
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and a.attnum > 0
      and not a.attisdropped
      and a.attname ilike '%producer%'
    union all
    select 'function', p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (
        p.proname ilike '%producer%'
        or (p.prokind = 'f' and pg_get_functiondef(p.oid) ilike '%producer%')
      )
    union all
    select 'view', c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'v'
      and pg_get_viewdef(c.oid, true) ilike '%producer%'
  ) found;

  if leftovers is not null then
    raise exception 'Producer names remain in the database: %', leftovers;
  end if;
end $$;

comment on table public.zones is
  'A zone is the operating site for kilns, villages, and field teams.';

notify pgrst, 'reload schema';

commit;
