-- A near-duplicate is the same capture on another kiln run: the same timestamp and
-- the same place, with different file bytes. Picture similarity is not a match.
-- Kilns at one hub share a place, so the timestamp has to match exactly.
-- Older near matches were picture comparisons and are removed here.

alter table evidence_fingerprints
  add column if not exists latitude double precision,
  add column if not exists longitude double precision;

comment on table evidence_fingerprints is
  'SHA-256 of each kiln evidence photo, plus the capture time and place, across CSI and Rainbow.';
comment on table evidence_photo_matches is
  'Exact file reuse, or the same capture time and place on another kiln run.';

update evidence_fingerprints as fingerprint
set
  latitude = src.latitude,
  longitude = src.longitude
from (
  select
    src.registry,
    src.batch_id,
    src.photo_key,
    case
      when src.meta->>'latitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
        then (src.meta->>'latitude')::double precision
      else null
    end as latitude,
    case
      when src.meta->>'longitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
        then (src.meta->>'longitude')::double precision
      else null
    end as longitude
  from (
    select 'csi' as registry, id as batch_id, 'feedstock' as photo_key, feedstock_photo_metadata as meta
    from csi_pyrolysis_batches
    union all
    select 'csi', id, 'feedstock_size', feedstock_size_photo_metadata from csi_pyrolysis_batches
    union all
    select 'csi', id, 'moisture_' || slot::text, meta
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
    select 'csi', id, photo_key, meta
    from csi_pyrolysis_batches
    cross join lateral (
      values
        ('stage_initial', stage_initial_photo_metadata),
        ('stage_middle', stage_middle_photo_metadata),
        ('stage_final', stage_final_photo_metadata),
        ('stage_quenching', stage_quenching_photo_metadata)
    ) as stages(photo_key, meta)
    union all
    select 'csi', id, 'sample', sample_photo_metadata from csi_pyrolysis_batches
    union all
    select 'rainbow', id, 'kiln', kiln_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'feedstock', feedstock_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'feedstock_size', feedstock_size_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'sample', sample_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'sample_pile', sample_pile_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'sample_bag', sample_bag_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'flame_curtain', flame_curtain_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'quench_start', quench_start_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'quench_end', quench_end_photo_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', id, 'quench_video', quench_video_metadata from rainbow_pyrolysis_batches
    union all
    select 'rainbow', b.id, 'moisture_' || m.slot::text, m.photo_metadata
    from rainbow_pyrolysis_moisture m
    join rainbow_pyrolysis_batches b on b.id = m.batch_id
    union all
    select 'rainbow', b.id, 'biomass_' || l.sequence::text, l.photo_metadata
    from rainbow_pyrolysis_biomass_loads l
    join rainbow_pyrolysis_batches b on b.id = l.batch_id
    union all
    select 'rainbow', b.id,
      'sample_spot_' || coalesce(spot.item->>'spot', spot.ordinality::text),
      spot.item->'photo_metadata'
    from rainbow_pyrolysis_batches b
    cross join lateral jsonb_array_elements(coalesce(b.sample_spots, '[]'::jsonb))
      with ordinality as spot(item, ordinality)
    union all
    select 'rainbow', b.id,
      'quench_' || coalesce(nullif(photo.item->>'id', ''), photo.ordinality::text),
      photo.item->'photo_metadata'
    from rainbow_pyrolysis_batches b
    cross join lateral jsonb_array_elements(coalesce(b.quench_photos, '[]'::jsonb))
      with ordinality as photo(item, ordinality)
  ) as src
) as src
where fingerprint.registry = src.registry
  and fingerprint.batch_id = src.batch_id
  and fingerprint.photo_key = src.photo_key;

-- Photos taken before file hashing still have a capture time and place.
insert into evidence_fingerprints (
  registry, batch_id, session_id, kontikki_id, kontikki_code, photo_key,
  sha256, captured_at, latitude, longitude
)
select distinct on (src.registry, src.batch_id, src.photo_key)
  src.registry,
  src.batch_id,
  src.session_id,
  src.kontikki_id,
  src.kontikki_code,
  src.photo_key,
  case
    when src.meta->>'sha256' ~* '^[a-f0-9]{64}$' then lower(src.meta->>'sha256')
    else null
  end,
  case
    when src.meta->>'captured_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      then (src.meta->>'captured_at')::timestamptz
    else null
  end,
  case
    when src.meta->>'latitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
      then (src.meta->>'latitude')::double precision
    else null
  end,
  case
    when src.meta->>'longitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
      then (src.meta->>'longitude')::double precision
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
  select 'csi', id, session_id, kontikki_id, kontikki_code, photo_key, meta
  from csi_pyrolysis_batches
  cross join lateral (
    values
      ('stage_initial', stage_initial_photo_metadata),
      ('stage_middle', stage_middle_photo_metadata),
      ('stage_final', stage_final_photo_metadata),
      ('stage_quenching', stage_quenching_photo_metadata)
  ) as stages(photo_key, meta)
  union all
  select 'csi', id, session_id, kontikki_id, kontikki_code, 'sample', sample_photo_metadata
  from csi_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code, 'kiln', kiln_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code, 'feedstock', feedstock_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'feedstock_size', feedstock_size_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code, 'sample', sample_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code,
    'sample_pile', sample_pile_photo_metadata
  from rainbow_pyrolysis_batches
  union all
  select 'rainbow', id, session_id, kontikki_id, kontikki_code, 'sample_bag', sample_bag_photo_metadata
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
  select 'rainbow', id, session_id, kontikki_id, kontikki_code, 'quench_video', quench_video_metadata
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
where src.meta is not null
  and (
    (
      src.meta->>'captured_at' ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      and src.meta->>'latitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
      and src.meta->>'longitude' ~ '^-?[0-9]+(\.[0-9]+)?$'
      and not (
        (src.meta->>'latitude')::double precision = 0
        and (src.meta->>'longitude')::double precision = 0
      )
    )
    or src.meta->>'sha256' ~* '^[a-f0-9]{64}$'
  )
order by src.registry, src.batch_id, src.photo_key
on conflict (registry, batch_id, photo_key) do update
  set sha256 = excluded.sha256,
      captured_at = excluded.captured_at,
      latitude = excluded.latitude,
      longitude = excluded.longitude,
      session_id = excluded.session_id,
      kontikki_id = excluded.kontikki_id,
      kontikki_code = excluded.kontikki_code;

delete from evidence_photo_matches where match_kind = 'near';

insert into evidence_photo_matches (
  registry, batch_id, photo_key, match_kind, distance,
  other_registry, other_batch_id, other_photo_key,
  other_kontikki_id, other_kontikki_code, sha256
)
select
  a.registry,
  a.batch_id,
  a.photo_key,
  'near',
  null,
  b.registry,
  b.batch_id,
  b.photo_key,
  b.kontikki_id,
  b.kontikki_code,
  a.sha256
from evidence_fingerprints a
join evidence_fingerprints b
  on (a.registry, a.batch_id) <> (b.registry, b.batch_id)
 and a.captured_at = b.captured_at
 and round(a.latitude::numeric, 5) = round(b.latitude::numeric, 5)
 and round(a.longitude::numeric, 5) = round(b.longitude::numeric, 5)
 and (
   a.sha256 is null
   or b.sha256 is null
   or a.sha256 is distinct from b.sha256
 )
where a.captured_at is not null
  and a.latitude is not null
  and a.longitude is not null
  and not (a.latitude = 0 and a.longitude = 0)
on conflict (
  registry, batch_id, photo_key, other_registry, other_batch_id, other_photo_key, match_kind
) do nothing;

notify pgrst, 'reload schema';
