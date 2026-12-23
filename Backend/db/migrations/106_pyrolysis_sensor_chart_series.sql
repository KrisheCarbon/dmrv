-- Saved kiln-run chart series: raw points plus averages at fixed intervals.
-- The portal writes this once per photo window. Later opens plot the stored JSON
-- and do not fetch every sensor reading again.

create table if not exists pyrolysis_sensor_chart_series (
  batch_id uuid primary key,
  series jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table pyrolysis_sensor_chart_series is
  'Kiln temperature chart saved per pyrolysis batch: raw readings and averages at 10s, 30s, 60s, 3m, 5m, 10m, 15m, 30m, and 60m.';

alter table pyrolysis_sensor_chart_series enable row level security;

revoke all on table pyrolysis_sensor_chart_series from anon, authenticated;
grant select, insert, update on table pyrolysis_sensor_chart_series to service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update on table public.pyrolysis_sensor_chart_series to web_anon';
    execute 'drop policy if exists pyrolysis_sensor_chart_series_api_write on public.pyrolysis_sensor_chart_series';
    execute 'create policy pyrolysis_sensor_chart_series_api_write on public.pyrolysis_sensor_chart_series for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';
