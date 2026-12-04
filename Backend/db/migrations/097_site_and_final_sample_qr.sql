-- A site sample stores the QR on its packet.
-- The final sample is marked received before a lab report can be attached.
-- Older samples that were already sent to the lab count as received.

begin;

alter table public.rainbow_site_composite_samples
  add column if not exists sample_qr_code text;

create unique index if not exists rainbow_site_composite_samples_qr_key
  on public.rainbow_site_composite_samples (lower(sample_qr_code))
  where sample_qr_code is not null;

comment on column public.rainbow_site_composite_samples.sample_qr_code is
  'The QR scanned from this site sample packet.';

alter table public.rainbow_production_batch_samples
  add column if not exists received_at timestamptz,
  add column if not exists site_qr_codes jsonb;

comment on column public.rainbow_production_batch_samples.received_at is
  'When the office marked this final sample received. The lab report waits for this.';

comment on column public.rainbow_production_batch_samples.site_qr_codes is
  'The site sample QRs scanned when this final sample was taken.';

update public.rainbow_production_batch_samples
set received_at = dispatched_at
where received_at is null
  and dispatched_at is not null;

notify pgrst, 'reload schema';

commit;
