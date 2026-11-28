-- CSI kiln runs record a photo of the kontikki before the rest of the batch.

alter table if exists csi_pyrolysis_batches
  add column if not exists kiln_photo_url text;

alter table if exists csi_pyrolysis_batches
  add column if not exists kiln_photo_metadata jsonb;

comment on column csi_pyrolysis_batches.kiln_photo_url is
  'Photo of the kontikki taken before the rest of this CSI batch.';
