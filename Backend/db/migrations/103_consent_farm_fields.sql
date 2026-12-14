-- A consent can name the plots it covers. An empty list means every farm
-- of that farmer. The farmer list mark does not depend on this column.

alter table public.farmer_consents
  add column if not exists farm_field_ids jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';
