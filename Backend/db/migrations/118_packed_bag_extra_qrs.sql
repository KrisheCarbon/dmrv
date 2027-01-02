-- A packed bag can carry more than one sticker. qr_code stays the packed-bag ID.
alter table packed_biochar_bags
  add column if not exists extra_qr_codes jsonb not null default '[]'::jsonb;
