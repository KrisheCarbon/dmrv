-- Kiln run IDs follow the day printed on the first field photo watermark.
-- info_saved_at is missing on some submitted runs, and created_at is the
-- server upload day, which put 23 Dec and 24 Dec runs onto 25 Dec.

create or replace function public.assign_rainbow_kiln_run_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  kiln text;
  run_day date;
  serial integer;
  start_clock text;
begin
  if tg_op = 'UPDATE' and old.kiln_run_code is not null then
    new.kiln_run_code := old.kiln_run_code;
    return new;
  end if;

  new.kiln_run_code := null;
  if new.submission_status is distinct from 'submitted' then
    return new;
  end if;

  kiln := upper(btrim(coalesce(new.kontikki_code, '')));
  if kiln = '' then
    kiln := 'KILN';
  end if;

  -- Photo clocks store India wall time with a Z suffix. The watermark prints
  -- those UTC fields, so the calendar day is the first 10 characters.
  start_clock := coalesce(
    nullif(new.feedstock_photo_metadata->>'captured_at', ''),
    nullif(new.kiln_photo_metadata->>'captured_at', ''),
    nullif(new.flame_curtain_photo_metadata->>'captured_at', ''),
    nullif(new.quench_start_photo_metadata->>'captured_at', '')
  );
  if start_clock is not null and start_clock ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then
    run_day := left(start_clock, 10)::date;
  else
    run_day := (coalesce(new.info_saved_at, new.created_at, now()) at time zone 'Asia/Kolkata')::date;
  end if;

  insert into rainbow_kiln_run_counters as c (kiln_code, run_on, last_serial)
  values (kiln, run_day, 1)
  on conflict (kiln_code, run_on) do update set last_serial = c.last_serial + 1
  returning c.last_serial into serial;

  new.kiln_run_code := kiln || '-' || to_char(run_day, 'DDMMYY') || '-'
    || case when serial < 100 then lpad(serial::text, 2, '0') else serial::text end;
  return new;
end;
$$;

notify pgrst, 'reload schema';
