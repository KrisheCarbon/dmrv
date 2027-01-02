-- Phone drafts and other unsynced local rows, copied up so office staff can
-- clean them even when the operator has not pressed Submit.

create table if not exists mobile_local_drafts (
  id uuid primary key default gen_random_uuid(),
  operator_id uuid not null references users (id),
  entity_type text not null,
  local_id text not null,
  payload jsonb not null,
  captured_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (operator_id, entity_type, local_id)
);

create index if not exists mobile_local_drafts_operator_idx
  on mobile_local_drafts (operator_id, updated_at desc);

comment on table mobile_local_drafts is
  'Latest copy of unsynced field-app drafts and local rows, uploaded without Submit.';

alter table mobile_local_drafts enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.mobile_local_drafts from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.mobile_local_drafts from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update on table public.mobile_local_drafts to service_role';
  end if;
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update on table public.mobile_local_drafts to web_anon';
    execute 'drop policy if exists mobile_local_drafts_api_write on public.mobile_local_drafts';
    execute 'create policy mobile_local_drafts_api_write on public.mobile_local_drafts for all to web_anon using (true) with check (true)';
  end if;
end $$;

notify pgrst, 'reload schema';
