-- The operating model and the production start date belong on the production batch.
-- A zone can be saved without either of them.

alter table public.zones alter column operation_model drop not null;
alter table public.zones alter column production_started_on drop not null;

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint as con
    where con.conrelid = 'public.zones'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%operation_model%'
  loop
    execute format('alter table public.zones drop constraint %I', constraint_name);
  end loop;
end $$;

alter table public.zones
  drop constraint if exists zones_operation_model_check;

alter table public.zones
  add constraint zones_operation_model_check
  check (operation_model is null or operation_model in ('hub', 'mobile', 'both'));
