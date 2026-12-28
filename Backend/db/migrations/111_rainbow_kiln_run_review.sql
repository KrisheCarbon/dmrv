-- Review status for Rainbow kiln runs, matching the CSI review tables.

create table if not exists rainbow_pyrolysis_batch_status (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null unique references rainbow_pyrolysis_batches (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'on_hold')),
  reviewer_notes text,
  reviewed_by uuid references users (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists rainbow_pyrolysis_batch_status_flags (
  id uuid primary key default gen_random_uuid(),
  batch_status_id uuid not null references rainbow_pyrolysis_batch_status (id) on delete cascade,
  target_type text not null check (target_type in ('section', 'photo')),
  target_key text not null,
  status text not null check (status in ('accepted', 'rejected', 'on_hold')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_status_id, target_type, target_key)
);

create index if not exists rainbow_pyrolysis_batch_status_status_idx
  on rainbow_pyrolysis_batch_status (status);

drop trigger if exists rainbow_pyrolysis_batch_status_updated_at on rainbow_pyrolysis_batch_status;
create trigger rainbow_pyrolysis_batch_status_updated_at
  before update on rainbow_pyrolysis_batch_status
  for each row execute function pyrolysis_set_updated_at();

drop trigger if exists rainbow_pyrolysis_batch_status_flags_updated_at on rainbow_pyrolysis_batch_status_flags;
create trigger rainbow_pyrolysis_batch_status_flags_updated_at
  before update on rainbow_pyrolysis_batch_status_flags
  for each row execute function pyrolysis_set_updated_at();

alter table rainbow_pyrolysis_batch_status enable row level security;
alter table rainbow_pyrolysis_batch_status_flags enable row level security;

-- The live API connects as web_anon. The backend checks the signed-in user first.
do $$
declare
  rel text;
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    foreach rel in array array['rainbow_pyrolysis_batch_status', 'rainbow_pyrolysis_batch_status_flags'] loop
      execute format('grant select, insert, update, delete on public.%I to web_anon', rel);
      execute format('drop policy if exists %I on public.%I', rel || '_api', rel);
      execute format('create policy %I on public.%I for all to web_anon using (true) with check (true)', rel || '_api', rel);
    end loop;
  end if;
end $$;

notify pgrst, 'reload schema';
