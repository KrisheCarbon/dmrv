-- Three dry-bulk-density readings and their average, stored on the feedstock
-- and copied onto the open production batch. Biochar mass is kiln volume times
-- that average. It is not feedstock mass times yield percent.

alter table public.feedstocks
  add column if not exists density_run_1_kg_m3 numeric,
  add column if not exists density_run_2_kg_m3 numeric,
  add column if not exists density_run_3_kg_m3 numeric,
  add column if not exists density_video_url text;

comment on column public.feedstocks.density_run_1_kg_m3 is
  'First of the three dry bulk density readings for this feedstock, kg/m³.';
comment on column public.feedstocks.density_run_2_kg_m3 is
  'Second dry bulk density reading, kg/m³.';
comment on column public.feedstocks.density_run_3_kg_m3 is
  'Third dry bulk density reading, kg/m³.';
comment on column public.feedstocks.density_video_url is
  'Google Drive link to the video of the three density measurements.';
comment on column public.feedstocks.biochar_bulk_density_kg_m3 is
  'Average of the three dry bulk density readings, kg/m³.';

alter table public.rainbow_production_batches
  add column if not exists density_run_1_kg_m3 numeric,
  add column if not exists density_run_2_kg_m3 numeric,
  add column if not exists density_run_3_kg_m3 numeric,
  add column if not exists density_average_kg_m3 numeric,
  add column if not exists density_video_url text;

comment on column public.rainbow_production_batches.density_average_kg_m3 is
  'Average of the three density readings entered for this production batch, kg/m³.';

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
          or coalesce(pb.density_average_kg_m3, f.biochar_bulk_density_kg_m3) is null
          or r.volume_percent <= 0
          or k.capacity <= 0
          or coalesce(pb.density_average_kg_m3, f.biochar_bulk_density_kg_m3) <= 0
        then 0
        else (k.capacity * r.volume_percent / 100.0)
             * coalesce(pb.density_average_kg_m3, f.biochar_bulk_density_kg_m3)
             / 1000000.0
      end
    from rainbow_pyrolysis_batches r
    join kontikkis k on k.id = r.kontikki_id
    left join feedstocks f on f.id = r.feedstock_id
    left join rainbow_production_batches pb on pb.id = r.production_batch_id
    where r.id = p_batch_id
  ), 0);
$$;

notify pgrst, 'reload schema';
