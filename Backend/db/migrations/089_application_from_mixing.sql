-- Hub application uses a mixing entry, not another bag scan.
-- The farmer is chosen when the packed bags are mixed. Application can only
-- use that mix, once.

begin;

alter table public.application_entries
  add column if not exists mixing_entry_id uuid,
  add column if not exists mixing_registry text;

alter table public.application_entries
  drop constraint if exists application_entries_mixing_registry_check;

alter table public.application_entries
  add constraint application_entries_mixing_registry_check
  check (mixing_registry is null or mixing_registry in ('csi', 'rainbow'));

create unique index if not exists application_entries_one_mix
  on public.application_entries (mixing_registry, mixing_entry_id)
  where mixing_entry_id is not null;

alter table public.csi_mixing_entries
  add column if not exists biochar_kg numeric,
  add column if not exists buyer_name text,
  add column if not exists buyer_contact text,
  add column if not exists production_batch_id uuid,
  add column if not exists production_batch_code text;

create table if not exists public.csi_mixing_bag_links (
  mixing_entry_id uuid not null references public.csi_mixing_entries (id) on delete cascade,
  packed_bag_id uuid not null references public.packed_biochar_bags (id),
  qr_code text not null,
  weight_kg numeric not null,
  production_batch_id uuid,
  production_batch_label text,
  pyrolysis_batch_id uuid,
  kontikki_code text,
  batch_number text,
  primary key (mixing_entry_id, packed_bag_id)
);

create unique index if not exists csi_mixing_bag_links_qr_idx
  on public.csi_mixing_bag_links (lower(btrim(qr_code)));

alter table public.csi_mixing_bag_links enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on public.csi_mixing_bag_links to web_anon';
    execute 'drop policy if exists csi_mixing_bag_links_api on public.csi_mixing_bag_links';
    execute 'create policy csi_mixing_bag_links_api on public.csi_mixing_bag_links for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
