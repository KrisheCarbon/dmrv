-- Kiln runs record biochar mass. Feedstock quantity is backtracked in the
-- admin portal as biochar kg ÷ this feedstock yield ratio.

alter table feedstocks
  add column if not exists yield_ratio numeric
    check (yield_ratio is null or (yield_ratio > 0 and yield_ratio <= 1));

comment on column feedstocks.yield_ratio is
  'Dry biochar kg divided by fresh biomass kg. Used to backtrack feedstock quantity from biochar produced.';
