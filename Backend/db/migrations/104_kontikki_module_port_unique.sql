-- One hardware module can serve several kilns, one kiln per port.
-- The module ID may repeat. The module ID and port together may not.

drop index if exists kontikkis_module_id_unique_idx;

create unique index if not exists kontikkis_module_port_unique_idx
  on public.kontikkis (
    lower(btrim(module_id)),
    lower(btrim(coalesce(port_id, '')))
  )
  where module_id is not null
    and btrim(module_id) <> '';

create index if not exists kontikkis_module_id_idx
  on public.kontikkis (module_id)
  where module_id is not null;

comment on column public.kontikkis.module_id is
  'Hardware module Bluetooth address or KILN_ID. Several kilns may share a module when each uses a different port.';

comment on column public.kontikkis.port_id is
  'Port on the hardware module that this kiln uses. Unique together with module_id.';

notify pgrst, 'reload schema';
