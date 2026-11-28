-- One row per kiln evidence photo, so a later run can be checked against
-- every kiln and both projects. SHA-256 is the exact file. dhash is the
-- picture before the watermark, and is empty for photos taken before that.

create table if not exists evidence_fingerprints (
  id uuid primary key default gen_random_uuid(),
  registry text not null check (registry in ('csi', 'rainbow')),
  batch_id uuid not null,
  session_id uuid,
  kontikki_id uuid,
  kontikki_code text,
  photo_key text not null,
  sha256 text,
  dhash text,
  captured_at timestamptz,
  created_at timestamptz not null default now(),
  unique (registry, batch_id, photo_key)
);

create index if not exists evidence_fingerprints_sha256_idx
  on evidence_fingerprints (sha256)
  where sha256 is not null;

create index if not exists evidence_fingerprints_batch_idx
  on evidence_fingerprints (registry, batch_id);

create table if not exists evidence_photo_matches (
  id uuid primary key default gen_random_uuid(),
  registry text not null check (registry in ('csi', 'rainbow')),
  batch_id uuid not null,
  photo_key text not null,
  match_kind text not null check (match_kind in ('exact', 'near')),
  distance integer,
  other_registry text not null check (other_registry in ('csi', 'rainbow')),
  other_batch_id uuid not null,
  other_photo_key text not null,
  other_kontikki_id uuid,
  other_kontikki_code text,
  sha256 text,
  created_at timestamptz not null default now(),
  unique (
    registry,
    batch_id,
    photo_key,
    other_registry,
    other_batch_id,
    other_photo_key,
    match_kind
  )
);

create index if not exists evidence_photo_matches_batch_idx
  on evidence_photo_matches (registry, batch_id);

comment on table evidence_fingerprints is
  'SHA-256 and difference hash of each kiln evidence photo, across CSI and Rainbow.';
comment on table evidence_photo_matches is
  'Exact file reuse, or a near-duplicate scene, recorded on the kiln run for review.';

-- Photos already stored can be checked for the same file. They have no dhash.
create or replace function public.evidence_sha256_of(meta jsonb)
returns text
language sql
immutable
as $$
  select case
    when meta->>'sha256' ~* '^[a-f0-9]{64}$' then lower(meta->>'sha256')
    else null
  end;
$$;

insert into evidence_fingerprints (
  registry, batch_id, session_id, kontikki_id, kontikki_code, photo_key, sha256, captured_at
)
select
  src.registry,
  src.batch_id,
  src.session_id,
  src.kontikki_id,
  src.kontikki_code,
  src.photo_key,
  public.evidence_sha256_of(src.meta),
  case
    when src.meta->>'captured_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      then (substring(src.meta->>'captured_at' from '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'))::timestamptz
    else null
  end
from (
  select 'csi' as registry, id as batch_id, session_id, kontikki_id, kontikki_code,
    'feedstock' as photo_key, feedstock_photo_metadata as meta
  from csi_pyrolysis_batches
  union all
  select 'csi', id, session_id, kontikki_id, kontikki_code,
    'feedstock_size', feedstock_size_photo_metadata
  from csi_pyrolysis_batches
  union all
  select 'csi', id, session_id, kontikki_id, kontikki_code,
    'moisture_' || slot::text, meta
  from csi_pyrolysis_batches
  cross join lateral (
    values
      (1, moisture_photo_metadata_1),
      (2, moisture_photo_metadata_2),
      (3, moisture_photo_metadata_3),
      (4, moisture_photo_metadata_4),
      (5, moisture_photo_metadata_5)
  ) as moisture(slot, meta)
  union all
  select 'csi', id, session_id, kontikki_id, kontikki_code,
    photo_key, meta
  from csi_pyrolysis_batches
  cross join lateral (
    values
      ('stage_initial', stage_initial_photo_metadata),
      ('stage_middle', stage_middle_photo_metadata),
      ('stage_final', stage_final_photo_metadata),
      ('stage_quenching', stage_quenching_photo_metadata)
  ) as stages(photo_key, meta)
  union all
  select 'csi', id, session_id, kontikki_id, kontikki_code,
    'sample', sample_photo_metadata
  from csi_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'kiln', kiln_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'feedstock', feedstock_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'feedstock_size', feedstock_size_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'sample', sample_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'sample_pile', sample_pile_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'sample_bag', sample_bag_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'flame_curtain', flame_curtain_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'quench_start', quench_start_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'quench_end', quench_end_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'quench_video', quench_video_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', b.id, b.session_id, b.kontikki_id, b.kontikki_code,
    'moisture_' || m.slot::text, m.photo_metadata
  from rainbow_pyrolysis_moisture m
  join rainbow_pyrolysis_batches b on b.id = m.batch_id
  union all
  select 'rainbow', b.id, b.session_id, b.kontikki_id, b.kontikki_code,
    'biomass_' || l.sequence::text, l.photo_metadata
  from rainbow_pyrolysis_biomass_loads l
  join rainbow_pyrolysis_batches b on b.id = l.batch_id
  union all
  select 'rainbow', b.id, b.session_id, b.kontikki_id, b.kontikki_code,
    'sample_spot_' || coalesce(spot.item->>'spot', spot.ordinality::text),
    spot.item->'photo_metadata'
  from rainbow_pyrolysis_batches b
  cross join lateral jsonb_array_elements(coalesce(b.sample_spots, '[]'::jsonb))
    with ordinality as spot(item, ordinality)
  union all
  select 'rainbow', b.id, b.session_id, b.kontikki_id, b.kontikki_code,
    'quench_' || coalesce(nullif(photo.item->>'id', ''), photo.ordinality::text),
    photo.item->'photo_metadata'
  from rainbow_pyrolysis_batches b
  cross join lateral jsonb_array_elements(coalesce(b.quench_photos, '[]'::jsonb))
    with ordinality as photo(item, ordinality)
) as src
where public.evidence_sha256_of(src.meta) is not null
on conflict (registry, batch_id, photo_key) do update
  set sha256 = excluded.sha256,
      captured_at = excluded.captured_at;

insert into evidence_photo_matches (
  registry, batch_id, photo_key, match_kind, distance,
  other_registry, other_batch_id, other_photo_key,
  other_kontikki_id, other_kontikki_code, sha256
)
select
  a.registry,
  a.batch_id,
  a.photo_key,
  'exact',
  null,
  b.registry,
  b.batch_id,
  b.photo_key,
  b.kontikki_id,
  b.kontikki_code,
  a.sha256
from evidence_fingerprints a
join evidence_fingerprints b
  on a.sha256 = b.sha256
 and (a.registry, a.batch_id, a.photo_key) <> (b.registry, b.batch_id, b.photo_key)
where a.sha256 is not null
on conflict (
  registry, batch_id, photo_key, other_registry, other_batch_id, other_photo_key, match_kind
) do nothing;

drop function if exists public.evidence_sha256_of(jsonb);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'alter table evidence_fingerprints enable row level security';
    execute 'alter table evidence_photo_matches enable row level security';
  else
    execute 'alter table evidence_fingerprints disable row level security';
    execute 'alter table evidence_photo_matches disable row level security';
  end if;

  if exists (select 1 from pg_roles where rolname = 'web_anon') then
    execute 'grant select, insert, update, delete on evidence_fingerprints to web_anon';
    execute 'grant select, insert, update, delete on evidence_photo_matches to web_anon';
  end if;
end $$;

notify pgrst, 'reload schema';
