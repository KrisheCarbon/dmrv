-- The saved kiln curve was writable only by the old service role.
-- The portal now writes it through PostgREST as web_anon.
-- The service-role grant is left in place so the current portal keeps working
-- until this API path is the one in production.

do $$
begin
  if to_regclass('public.pyrolysis_sensor_analyses') is null then
    return;
  end if;

  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update on table public.pyrolysis_sensor_analyses to web_anon';
    execute 'drop policy if exists pyrolysis_sensor_analyses_api_write on public.pyrolysis_sensor_analyses';
    execute 'create policy pyrolysis_sensor_analyses_api_write on public.pyrolysis_sensor_analyses for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';
