-- Zones become a standalone record. Everything that pointed at a zone now
-- points at the cluster that zone covered.

begin;

do $$
declare
  bad text;
begin
  select string_agg(z.name, ', ') into bad
  from zones z
  where (select count(*) from zone_clusters zc where zc.zone_id = z.id) <> 1
    and (
      exists (select 1 from zone_sites s where s.zone_id = z.id)
      or exists (select 1 from kontikkis k where k.zone_id = z.id)
      or exists (select 1 from feedstocks f where f.zone_id = z.id)
      or exists (select 1 from rainbow_production_batches b where b.zone_id = z.id)
      or exists (select 1 from rainbow_pyrolysis_batches r where r.zone_id = z.id)
      or exists (select 1 from biomass_collections c where c.zone_id = z.id)
      or exists (select 1 from payment_rate_card_zones p where p.zone_id = z.id)
      or exists (select 1 from site_inspections i where i.zone_id = z.id)
      or exists (select 1 from training_records t where t.zone_id = z.id)
      or exists (select 1 from training_session_zones t where t.zone_id = z.id)
    );
  if bad is not null then
    raise exception 'These zones need exactly one cluster before moving: %', bad;
  end if;
end $$;

create temp table zone_to_cluster on commit drop as
select zc.zone_id, zc.cluster_id, z.name as zone_name, c.name as cluster_name
from zone_clusters zc
join zones z on z.id = zc.zone_id
join clusters c on c.id = zc.cluster_id;

drop view if exists closed_rainbow_production_batch_sites;
drop view if exists closed_rainbow_production_batches;

alter table clusters add column if not exists registry text;
alter table clusters drop constraint if exists clusters_registry_check;
alter table clusters add constraint clusters_registry_check
  check (registry is null or registry in ('csi', 'rainbow', 'both'));

alter table clusters add column if not exists operation_model text;
alter table clusters drop constraint if exists clusters_operation_model_check;
alter table clusters add constraint clusters_operation_model_check
  check (operation_model is null or operation_model in ('hub', 'mobile', 'both'));

update clusters c set registry = z.registry
from zone_clusters zc join zones z on z.id = zc.zone_id
where zc.cluster_id = c.id and c.registry is null;

update clusters c set operation_model = z.operation_model
from zone_clusters zc join zones z on z.id = zc.zone_id
where zc.cluster_id = c.id and c.operation_model is null;

create or replace function public.clusters_lock_registry()
returns trigger
language plpgsql
as $$
begin
  if old.registry is not null and new.registry is distinct from old.registry then
    raise exception 'Cluster registry cannot be changed after it is set.';
  end if;
  return new;
end;
$$;

drop trigger if exists clusters_lock_registry on clusters;
create trigger clusters_lock_registry
  before update on clusters
  for each row execute function public.clusters_lock_registry();

insert into cluster_supervisors (cluster_id, supervisor_id)
select m.cluster_id, zs.supervisor_id
from zone_supervisors zs join zone_to_cluster m on m.zone_id = zs.zone_id
on conflict do nothing;

do $$
declare
  fk record;
  col record;
  paused text[];
  trigger_name text;
  tbl text;
begin
  for tbl in
    select distinct c.table_name::text
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
      and c.column_name in ('zone_id', 'zone_name')
      and c.table_name not in ('zones', 'zone_clusters', 'zone_supervisors')
  loop
    select coalesce(array_agg(tgname::text), '{}') into paused
    from pg_trigger
    where tgrelid = format('public.%I', tbl)::regclass and not tgisinternal and tgenabled = 'O';
    foreach trigger_name in array paused loop
      execute format('alter table public.%I disable trigger %I', tbl, trigger_name);
    end loop;

    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = tbl and column_name = 'zone_name') then
      if tbl = 'biomass_collections' then
        update biomass_collections b set zone_name = m.cluster_name
        from zone_to_cluster m where b.zone_id = m.zone_id;
      else
        execute format(
          'update public.%I t set zone_name = m.cluster_name from zone_to_cluster m where t.zone_name = m.zone_name',
          tbl
        );
      end if;
      execute format('alter table public.%I rename column zone_name to cluster_name', tbl);
    end if;

    for fk in
      select con.conname, pg_get_constraintdef(con.oid) as def
      from pg_constraint con
      where con.contype = 'f' and con.confrelid = 'public.zones'::regclass
        and con.conrelid = format('public.%I', tbl)::regclass
    loop
      execute format('alter table public.%I drop constraint %I', tbl, fk.conname);
      execute format(
        'update public.%I t set zone_id = m.cluster_id from zone_to_cluster m where t.zone_id = m.zone_id',
        tbl
      );
      execute format('alter table public.%I rename column zone_id to cluster_id', tbl);
      execute format(
        'alter table public.%I add constraint %I %s',
        tbl,
        replace(fk.conname, 'zone', 'cluster'),
        replace(replace(replace(fk.def, 'zone_id', 'cluster_id'), 'zones(id)', 'clusters(id)'),
          'ON DELETE CASCADE',
          case when tbl = 'zone_sites' then 'ON DELETE RESTRICT' else 'ON DELETE CASCADE' end)
      );
    end loop;

    foreach trigger_name in array paused loop
      execute format('alter table public.%I enable trigger %I', tbl, trigger_name);
    end loop;
  end loop;

  for col in
    select c.table_name::text as t
    from information_schema.columns c
    join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.column_name = 'zone_site_id'
  loop
    execute format('alter table public.%I rename column zone_site_id to cluster_site_id', col.t);
  end loop;
end $$;

alter table zone_sites rename to cluster_sites;
alter table zone_site_villages rename to cluster_site_villages;
alter policy zone_site_villages_api on cluster_site_villages rename to cluster_site_villages_api;
alter table payment_rate_card_zones rename to payment_rate_card_clusters;
alter table training_session_zones rename to training_session_clusters;

alter table payment_rate_cards drop constraint payment_rate_cards_scope_check;
update payment_rate_cards set scope = case scope when 'all_zones' then 'all_clusters' when 'zones' then 'clusters' else scope end;
alter table payment_rate_cards add constraint payment_rate_cards_scope_check
  check (scope in ('all_clusters', 'clusters', 'villages'));

update rainbow_production_batch_counters c set zone_key = m.cluster_id::text
from zone_to_cluster m where c.zone_key = m.zone_id::text;
alter table rainbow_production_batch_counters rename column zone_key to cluster_key;
alter table rainbow_production_batches rename column zone_number to cluster_number;

drop table zone_clusters;
drop table zone_supervisors;

do $$
declare
  rec record;
begin
  for rec in
    select c.relname
    from pg_class c join pg_index i on i.indexrelid = c.oid
    join pg_class t on t.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and t.relname <> 'zones' and c.relname like '%zone%'
      and not exists (select 1 from pg_constraint k where k.conindid = c.oid and k.contype in ('p', 'u'))
  loop
    execute format('alter index public.%I rename to %I', rec.relname, replace(rec.relname, 'zone', 'cluster'));
  end loop;

  for rec in
    select t.relname, k.conname
    from pg_constraint k join pg_class t on t.oid = k.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public' and t.relname <> 'zones' and k.conname like '%zone%'
  loop
    execute format('alter table public.%I rename constraint %I to %I', rec.relname, rec.conname, replace(rec.conname, 'zone', 'cluster'));
  end loop;
end $$;

-- Rewrite the batch functions onto clusters.
do $$
declare
  rec record;
  def text;
begin
  create temp table fn_defs (sig text, body text) on commit drop;
  insert into fn_defs
  select p.oid::regprocedure::text, pg_get_functiondef(p.oid)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in (
    'assign_generated_batch_code_if_missing', 'next_generated_batch_code', 'zone_batch_token',
    'assign_rainbow_production_batch_auto', 'assign_rainbow_production_batch',
    'create_explicit_production_batch', 'rainbow_production_batch_prefix',
    'next_rainbow_production_batch_number', 'assign_rainbow_production_batch_code'
  );

  -- Triggers still point at these functions, so drop them before the rewrite.
  drop trigger if exists rainbow_production_batches_assign_code on rainbow_production_batches;

  for rec in select * from fn_defs loop
    execute 'drop function ' || rec.sig;
  end loop;

  for rec in select * from fn_defs order by (sig like 'zone_batch_token%') desc, sig loop
    def := rec.body;
    def := replace(def, 'time zone', '__TZ__');
    def := regexp_replace(def, 'select production_started_on into zone_started\s+from zones\s+where id = run.zone_id;.*?end if;', '');
    def := replace(def, 'zone', 'cluster');
    def := replace(def, 'Zone', 'Cluster');
    def := replace(def, '__TZ__', 'time zone');
    execute def;
    execute format('grant execute on function %s to web_anon', replace(rec.sig, 'zone', 'cluster'));
  end loop;
end $$;

create trigger rainbow_production_batches_assign_code
  before insert or update on rainbow_production_batches
  for each row execute function public.assign_rainbow_production_batch_code();

create view closed_rainbow_production_batches as
select
  b.id,
  b.batch_code,
  b.site_name,
  b.feedstock_name,
  coalesce(nullif(btrim(c.name), ''), 'Cluster') as cluster_name,
  b.started_on,
  b.ended_on,
  b.dry_biochar_tonnes,
  (select count(*)::integer from rainbow_pyrolysis_batches r where r.production_batch_id = b.id) as run_count
from rainbow_production_batches b
left join clusters c on c.id = b.cluster_id
where b.ended_on is not null;

create view closed_rainbow_production_batch_sites as
select
  b.id as production_batch_id,
  b.batch_code,
  case
    when k.cluster_site_id is null then coalesce(nullif(btrim(b.site_name), ''), 'Site')
    else coalesce(nullif(btrim(s.site_name), ''), 'Site')
  end as site_name,
  k.cluster_site_id,
  coalesce(k.cluster_site_id::text, 'unassigned') as site_key,
  b.feedstock_name,
  coalesce(nullif(btrim(c.name), ''), 'Cluster') as cluster_name,
  b.started_on,
  b.ended_on,
  b.dry_biochar_tonnes,
  count(r.id)::integer as run_count
from rainbow_production_batches b
join rainbow_pyrolysis_batches r on r.production_batch_id = b.id and r.submission_status = 'submitted'
left join kontikkis k on k.id = r.kontikki_id
left join cluster_sites s on s.id = k.cluster_site_id
left join clusters c on c.id = b.cluster_id
where b.ended_on is not null
group by b.id, b.batch_code, b.site_name, b.feedstock_name, b.started_on, b.ended_on,
  b.dry_biochar_tonnes, c.name, k.cluster_site_id, s.site_name;

grant select, insert, update, delete on closed_rainbow_production_batches, closed_rainbow_production_batch_sites to web_anon;

-- A zone is only its own record now.
drop trigger if exists zones_lock_registry on zones;
drop function if exists public.zones_lock_registry();
alter table zones
  drop column partner_organization_id,
  drop column is_individual_contributor,
  drop column is_from_krishe,
  drop column operation_model,
  drop column production_started_on,
  drop column registry;

comment on table zones is 'A standalone zone record: its name, zone head, and documents. It is not linked to other records.';

commit;

notify pgrst, 'reload schema';
