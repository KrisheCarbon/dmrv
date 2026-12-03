-- A mobile mix claims whole kiln runs. Each run can be claimed once.
-- Hub deliveries still split a run across bags, so the unique rule
-- applies only to rows marked mobile_claim.

begin;

alter table public.csi_mixing_pyrolysis_links
  add column if not exists mobile_claim boolean not null default false;

alter table public.rainbow_mixing_pyrolysis_links
  add column if not exists mobile_claim boolean not null default false;

create unique index if not exists csi_mixing_mobile_run_once
  on public.csi_mixing_pyrolysis_links (pyrolysis_batch_id)
  where mobile_claim;

create unique index if not exists rainbow_mixing_mobile_run_once
  on public.rainbow_mixing_pyrolysis_links (pyrolysis_batch_id)
  where mobile_claim;

notify pgrst, 'reload schema';

commit;
