-- A cluster belongs to one zone, and inside that zone it is either hub or mobile.
-- Hub sites may optionally name villages from the hub clusters.

begin;

alter table public.zone_clusters
  add column if not exists model text;

update public.zone_clusters zc
set model = case
  when z.operation_model = 'mobile' then 'mobile'
  else 'hub'
end
from public.zones z
where z.id = zc.zone_id
  and zc.model is null;

do $$
declare
  duplicate_clusters text;
begin
  select string_agg(cluster_id::text, ', ')
    into duplicate_clusters
  from (
    select cluster_id
    from public.zone_clusters
    group by cluster_id
    having count(*) > 1
  ) duplicates;

  if duplicate_clusters is not null then
    raise exception
      'A cluster is already assigned to more than one zone: %',
      duplicate_clusters;
  end if;
end $$;

alter table public.zone_clusters
  alter column model set not null;

alter table public.zone_clusters
  drop constraint if exists zone_clusters_model_check;

alter table public.zone_clusters
  add constraint zone_clusters_model_check
  check (model in ('hub', 'mobile'));

create unique index if not exists zone_clusters_one_zone
  on public.zone_clusters (cluster_id);

create table if not exists public.zone_site_villages (
  zone_site_id uuid not null references public.zone_sites (id) on delete cascade,
  cluster_village_id uuid not null references public.cluster_villages (id) on delete restrict,
  primary key (zone_site_id, cluster_village_id)
);

create index if not exists zone_site_villages_village_idx
  on public.zone_site_villages (cluster_village_id);

alter table public.zone_site_villages enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on public.zone_site_villages to web_anon';
    execute 'drop policy if exists zone_site_villages_api on public.zone_site_villages';
    execute 'create policy zone_site_villages_api on public.zone_site_villages for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
