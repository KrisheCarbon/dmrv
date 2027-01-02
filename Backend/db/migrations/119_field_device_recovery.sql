-- Field phones check in, report unsynced local work, and upload a recovery
-- copy when office staff ask for that phone's offline records.

create table if not exists field_devices (
  id uuid primary key default gen_random_uuid(),
  device_id text not null unique,
  operator_id uuid not null references users (id),
  full_name text,
  phone text,
  role text,
  app_version text,
  runtime_version text,
  pending_count integer not null default 0,
  unsynced_count integer not null default 0,
  last_seen_at timestamptz not null default now(),
  pull_requested_at timestamptz,
  pull_requested_by uuid references users (id),
  last_dump_id uuid,
  last_dump_at timestamptz,
  last_dump_status text,
  last_dump_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists field_devices_last_seen_idx
  on field_devices (last_seen_at desc);
create index if not exists field_devices_operator_idx
  on field_devices (operator_id);
create index if not exists field_devices_unsynced_idx
  on field_devices (unsynced_count desc);
create index if not exists field_devices_pull_requested_idx
  on field_devices (pull_requested_at)
  where pull_requested_at is not null;

create table if not exists field_device_dumps (
  id uuid primary key default gen_random_uuid(),
  device_row_id uuid not null references field_devices (id),
  device_id text not null,
  operator_id uuid not null references users (id),
  requested_by uuid references users (id),
  status text not null,
  item_count integer not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists field_device_dumps_device_idx
  on field_device_dumps (device_row_id, created_at desc);
create index if not exists field_device_dumps_operator_idx
  on field_device_dumps (operator_id, created_at desc);

create table if not exists field_device_records (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  operator_id uuid not null references users (id),
  dump_id uuid references field_device_dumps (id),
  entity_type text not null,
  local_id text not null,
  payload jsonb not null,
  captured_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (device_id, entity_type, local_id)
);

create index if not exists field_device_records_device_idx
  on field_device_records (device_id, updated_at desc);
create index if not exists field_device_records_operator_idx
  on field_device_records (operator_id, updated_at desc);
create index if not exists field_device_records_dump_idx
  on field_device_records (dump_id);

comment on table field_devices is
  'One row per field phone. last_seen_at is the latest check-in; unsynced_count is work still on that phone.';
comment on table field_device_dumps is
  'Admin-requested or phone-started recovery uploads of offline field records.';
comment on table field_device_records is
  'Latest recovery copy of each local row from a field phone, kept apart from live module tables.';

alter table field_devices enable row level security;
alter table field_device_dumps enable row level security;
alter table field_device_records enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.field_devices from anon';
    execute 'revoke all on table public.field_device_dumps from anon';
    execute 'revoke all on table public.field_device_records from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.field_devices from authenticated';
    execute 'revoke all on table public.field_device_dumps from authenticated';
    execute 'revoke all on table public.field_device_records from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update on table public.field_devices to service_role';
    execute 'grant select, insert, update on table public.field_device_dumps to service_role';
    execute 'grant select, insert, update on table public.field_device_records to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update on table public.field_devices to web_anon';
    execute 'grant select, insert, update on table public.field_device_dumps to web_anon';
    execute 'grant select, insert, update on table public.field_device_records to web_anon';
    execute 'drop policy if exists field_devices_api_write on public.field_devices';
    execute 'create policy field_devices_api_write on public.field_devices for all to web_anon using (true) with check (true)';
    execute 'drop policy if exists field_device_dumps_api_write on public.field_device_dumps';
    execute 'create policy field_device_dumps_api_write on public.field_device_dumps for all to web_anon using (true) with check (true)';
    execute 'drop policy if exists field_device_records_api_write on public.field_device_records';
    execute 'create policy field_device_records_api_write on public.field_device_records for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';
