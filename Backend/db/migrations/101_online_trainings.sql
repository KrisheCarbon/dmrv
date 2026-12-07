-- Online training modules published from the admin portal.
-- Separate from training_records and training_sessions.
-- A module has one language and a name. Videos inside it are a heading plus a link.
-- Progress is per person: opened (seen) and marked complete.

create table if not exists online_training_modules (
  id uuid primary key default gen_random_uuid(),
  language text not null,
  name text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint online_training_modules_language_check check (
    language in ('en', 'te', 'hi', 'kn', 'ta', 'mr', 'or')
  ),
  constraint online_training_modules_name_length check (
    char_length(btrim(name)) between 1 and 120
  ),
  constraint online_training_modules_created_by_fkey
    foreign key (created_by) references users (id)
);

create table if not exists online_training_videos (
  id uuid primary key default gen_random_uuid(),
  module_id uuid not null references online_training_modules (id) on delete cascade,
  heading text not null,
  url text not null,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint online_training_videos_heading_length check (
    char_length(btrim(heading)) between 1 and 160
  ),
  constraint online_training_videos_url_length check (
    char_length(btrim(url)) between 8 and 2000
  ),
  constraint online_training_videos_url_http check (url ~* '^https?://'),
  constraint online_training_videos_position_check check (position >= 0)
);

create index if not exists online_training_videos_module_idx
  on online_training_videos (module_id, position);

create table if not exists online_training_progress (
  user_id uuid not null references users (id) on delete cascade,
  video_id uuid not null references online_training_videos (id) on delete cascade,
  seen_at timestamptz,
  completed_at timestamptz,
  primary key (user_id, video_id),
  constraint online_training_progress_has_event check (
    seen_at is not null or completed_at is not null
  )
);

create index if not exists online_training_progress_user_idx
  on online_training_progress (user_id);

alter table online_training_modules enable row level security;
alter table online_training_videos enable row level security;
alter table online_training_progress enable row level security;

-- The live API connects as web_anon. The backend checks the signed-in user first.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on online_training_modules to web_anon';
    execute 'grant select, insert, update, delete on online_training_videos to web_anon';
    execute 'grant select, insert, update, delete on online_training_progress to web_anon';

    execute 'drop policy if exists online_training_modules_api on online_training_modules';
    execute 'create policy online_training_modules_api on online_training_modules for all to web_anon using (true) with check (true)';

    execute 'drop policy if exists online_training_videos_api on online_training_videos';
    execute 'create policy online_training_videos_api on online_training_videos for all to web_anon using (true) with check (true)';

    execute 'drop policy if exists online_training_progress_api on online_training_progress';
    execute 'create policy online_training_progress_api on online_training_progress for all to web_anon using (true) with check (true)';
  end if;
end $$;
