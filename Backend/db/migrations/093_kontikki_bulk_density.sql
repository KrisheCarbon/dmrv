-- Dry bulk density is measured on three runs of each kiln, not on the feedstock.
-- The value used for every batch on that kiln is the mean minus one sample
-- standard deviation. Site composite samples still close at 200 tonnes or 6 months,
-- and those tonnes use this kiln density.

alter table public.kontikkis
  add column if not exists density_run_1_kg_m3 numeric,
  add column if not exists density_run_2_kg_m3 numeric,
  add column if not exists density_run_3_kg_m3 numeric,
  add column if not exists density_video_url text,
  add column if not exists density_measured_on date,
  add column if not exists biochar_bulk_density_kg_m3 numeric;

comment on column public.kontikkis.density_run_1_kg_m3 is
  'Dry bulk density from the first of three kiln runs, kg/m³.';
comment on column public.kontikkis.density_run_2_kg_m3 is
  'Dry bulk density from the second kiln run, kg/m³.';
comment on column public.kontikkis.density_run_3_kg_m3 is
  'Dry bulk density from the third kiln run, kg/m³.';
comment on column public.kontikkis.density_video_url is
  'Google Drive link to the videos of the three density measurements.';
comment on column public.kontikkis.density_measured_on is
  'The day the kiln supervisor measured the three runs.';
comment on column public.kontikkis.biochar_bulk_density_kg_m3 is
  'Mean of the three runs minus one sample standard deviation, kg/m³. Used for every batch on this kiln.';

alter table public.feedstocks
  alter column biochar_bulk_density_kg_m3 drop not null;

comment on column public.feedstocks.biochar_bulk_density_kg_m3 is
  'No longer used. Dry bulk density is stored on the kiln.';

-- Tonnes = filled kiln litres × that kiln's dry bulk density (kg/m³) / 1,000,000.
create or replace function public.rainbow_run_biochar_tonnes(p_batch_id uuid)
returns numeric
language sql
stable
as $$
  select coalesce((
    select
      case
        when r.volume_percent is null
          or k.capacity is null
          or k.biochar_bulk_density_kg_m3 is null
          or r.volume_percent <= 0
          or k.capacity <= 0
          or k.biochar_bulk_density_kg_m3 <= 0
        then 0
        else (k.capacity * r.volume_percent / 100.0)
             * k.biochar_bulk_density_kg_m3
             / 1000000.0
      end
    from rainbow_pyrolysis_batches r
    join kontikkis k on k.id = r.kontikki_id
    where r.id = p_batch_id
  ), 0);
$$;

comment on function public.rainbow_run_biochar_tonnes(uuid) is
  'Dry biochar tonnes for one kiln run: filled litres times that kiln''s dry bulk density.';

select public.refresh_due_rainbow_production_batches();

notify pgrst, 'reload schema';
