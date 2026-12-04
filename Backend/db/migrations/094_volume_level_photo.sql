-- The fill of each kiln run: a photo of the biochar surface before quenching,
-- and the percent of the kontikki that surface fills. Mass stays
-- capacity × this percent × the kiln's dry bulk density.

alter table public.rainbow_pyrolysis_batches
  add column if not exists volume_level_photo_url text,
  add column if not exists volume_level_photo_metadata jsonb;

comment on column public.rainbow_pyrolysis_batches.volume_level_photo_url is
  'Photo of the biochar surface in the kiln, taken after the flame curtain and before quenching.';
comment on column public.rainbow_pyrolysis_batches.volume_level_photo_metadata is
  'Timestamp and GPS stamp for the biochar-level photo.';
comment on column public.rainbow_pyrolysis_batches.volume_percent is
  'Percent of the kontikki filled with biochar, recorded with the level photo before quenching.';

notify pgrst, 'reload schema';
