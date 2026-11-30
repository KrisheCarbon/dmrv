-- The sample ID is the QR stuck on the sample packet.
-- Three photos: the QR, the QR with the packet, and the packet going into the drum.

alter table csi_pyrolysis_batches
  add column if not exists sample_qr_code text,
  add column if not exists sample_qr_photo_url text,
  add column if not exists sample_qr_photo_metadata jsonb,
  add column if not exists sample_packet_photo_url text,
  add column if not exists sample_packet_photo_metadata jsonb,
  add column if not exists sample_drum_photo_url text,
  add column if not exists sample_drum_photo_metadata jsonb;

alter table rainbow_pyrolysis_batches
  add column if not exists sample_qr_code text,
  add column if not exists sample_qr_photo_url text,
  add column if not exists sample_qr_photo_metadata jsonb,
  add column if not exists sample_packet_photo_url text,
  add column if not exists sample_packet_photo_metadata jsonb,
  add column if not exists sample_drum_photo_url text,
  add column if not exists sample_drum_photo_metadata jsonb;

comment on column csi_pyrolysis_batches.sample_qr_code is
  'Value read from the QR stuck on the sample packet. This is the sample ID.';
comment on column rainbow_pyrolysis_batches.sample_qr_code is
  'Value read from the QR stuck on the sample packet. This is the sample ID.';

create unique index if not exists csi_pyrolysis_batches_sample_qr_code_key
  on csi_pyrolysis_batches (lower(btrim(sample_qr_code)))
  where sample_qr_code is not null
    and btrim(sample_qr_code) <> '';

create unique index if not exists rainbow_pyrolysis_batches_sample_qr_code_key
  on rainbow_pyrolysis_batches (lower(btrim(sample_qr_code)))
  where sample_qr_code is not null
    and btrim(sample_qr_code) <> '';
