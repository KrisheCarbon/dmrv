-- One production batch uses one feedstock. Woody or other lives on that
-- feedstock, then copies onto the batch and every kiln run.

alter table feedstocks
  add column if not exists feedstock_class text
    check (feedstock_class is null or feedstock_class in ('woody', 'other'));

comment on column feedstocks.feedstock_class is
  'Woody biomass uses a 20% mean moisture limit. Other biomass, including corn cobs, uses 15%.';

-- Carry a class already saved on an open or closed production batch.
update feedstocks as feed
set feedstock_class = batch.feedstock_class
from rainbow_production_batches as batch
where batch.feedstock_id = feed.id
  and feed.feedstock_class is null
  and batch.feedstock_class in ('woody', 'other');

-- Corn cobs and maize are other, not woody.
update feedstocks
set feedstock_class = 'other'
where feedstock_class is null
  and (
    lower(coalesce(name, '')) like '%corn%'
    or lower(biomass_type) like '%corn%'
    or lower(coalesce(name, '')) like '%maize%'
    or lower(biomass_type) like '%maize%'
  );
