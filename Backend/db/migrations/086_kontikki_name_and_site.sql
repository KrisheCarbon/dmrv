-- Kontikki ID stays in kontikki_code. The name and hub site are new and
-- stay null on kontikkis that already exist.

begin;

alter table public.kontikkis
  add column if not exists kontikki_name text,
  add column if not exists zone_site_id uuid references public.zone_sites (id) on delete restrict;

create index if not exists kontikkis_zone_site_idx
  on public.kontikkis (zone_site_id);

notify pgrst, 'reload schema';

commit;
