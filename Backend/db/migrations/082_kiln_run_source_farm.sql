-- Farmer and farm plot the biomass came from.
-- Asked on the kiln run, and only when that kiln is mobile.
-- Biomass collection is not assigned to a kiln.

ALTER TABLE csi_pyrolysis_batches
  ADD COLUMN IF NOT EXISTS source_farm_id uuid,
  ADD COLUMN IF NOT EXISTS source_farm_name text,
  ADD COLUMN IF NOT EXISTS source_farm_field_id uuid,
  ADD COLUMN IF NOT EXISTS source_field_code text;

ALTER TABLE rainbow_pyrolysis_batches
  ADD COLUMN IF NOT EXISTS source_farm_id uuid,
  ADD COLUMN IF NOT EXISTS source_farm_name text,
  ADD COLUMN IF NOT EXISTS source_farm_field_id uuid,
  ADD COLUMN IF NOT EXISTS source_field_code text;
