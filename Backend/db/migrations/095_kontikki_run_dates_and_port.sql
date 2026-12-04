-- Each of the three dry-bulk-density runs can be measured on its own day.
-- The kiln also records which port on the hardware module it uses.

alter table public.kontikkis
  add column if not exists density_run_1_on date,
  add column if not exists density_run_2_on date,
  add column if not exists density_run_3_on date,
  add column if not exists port_id text;

update public.kontikkis
set
  density_run_1_on = coalesce(density_run_1_on, density_measured_on),
  density_run_2_on = coalesce(density_run_2_on, density_measured_on),
  density_run_3_on = coalesce(density_run_3_on, density_measured_on)
where density_measured_on is not null
  and (
    density_run_1_on is null
    or density_run_2_on is null
    or density_run_3_on is null
  );

comment on column public.kontikkis.density_run_1_on is
  'The day the first dry bulk density run was measured.';
comment on column public.kontikkis.density_run_2_on is
  'The day the second dry bulk density run was measured.';
comment on column public.kontikkis.density_run_3_on is
  'The day the third dry bulk density run was measured.';
comment on column public.kontikkis.density_measured_on is
  'Latest of the three run dates. Kept so older reads still have a day. The form records a date on each run.';
comment on column public.kontikkis.port_id is
  'Port on the hardware module that this kiln uses.';

notify pgrst, 'reload schema';
