-- Mobile kiln runs keep one photo of the biochar poured on the ground.

begin;

alter table public.csi_pyrolysis_batches
  add column if not exists ground_pour_photo_url text,
  add column if not exists ground_pour_photo_metadata jsonb;

alter table public.rainbow_pyrolysis_batches
  add column if not exists ground_pour_photo_url text,
  add column if not exists ground_pour_photo_metadata jsonb;

notify pgrst, 'reload schema';

commit;
