-- A delivery records the bags that were scanned, not the whole kiln run.
-- One run can be split across deliveries. Each bag can be delivered once.

begin;

alter table public.packed_biochar_bags
  add column if not exists production_batch_id uuid;

alter table public.application_entries
  add column if not exists production_batch_id uuid,
  add column if not exists production_batch_code text;

alter table public.rainbow_mixing_entries
  add column if not exists buyer_contact text;

create table if not exists public.rainbow_mixing_bag_links (
  mixing_entry_id uuid not null references public.rainbow_mixing_entries (id) on delete cascade,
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

create unique index if not exists rainbow_mixing_bag_links_qr_idx
  on public.rainbow_mixing_bag_links (lower(btrim(qr_code)));

-- The bag is delivered once. The kiln run may appear on more than one delivery.
drop index if exists public.rainbow_mixing_pyrolysis_links_batch_unique;

alter table public.rainbow_mixing_bag_links enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on public.rainbow_mixing_bag_links to web_anon';
    execute 'drop policy if exists rainbow_mixing_bag_links_api on public.rainbow_mixing_bag_links';
    execute 'create policy rainbow_mixing_bag_links_api on public.rainbow_mixing_bag_links for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
