-- One feedstock per production batch. Woody or other is set once on the batch
-- and copied onto every kiln run, so the moisture mean limit is the same for
-- the whole batch. Corn cobs and other crop residues are other, not woody.

alter table rainbow_production_batches
  add column if not exists feedstock_class text
    check (feedstock_class is null or feedstock_class in ('woody', 'other'));

comment on column rainbow_production_batches.feedstock_class is
  'Woody biomass uses a 20% mean moisture limit. Other biomass, including corn cobs, uses 15%.';

-- Field quantity for each kiln run: biomass weighed in, biochar volume, and
-- biochar mass. The production batch sums these across its kiln runs.

alter table rainbow_pyrolysis_batches
  add column if not exists biochar_volume_liters numeric;

alter table rainbow_pyrolysis_batches
  add column if not exists biochar_mass_kg numeric;

comment on column rainbow_pyrolysis_batches.biochar_volume_liters is
  'Volume of biochar produced in this kiln run, in liters.';

comment on column rainbow_pyrolysis_batches.biochar_mass_kg is
  'Mass of biochar produced in this kiln run, in kilograms.';
