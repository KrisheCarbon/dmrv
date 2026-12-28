-- An admin can permanently delete a kiln run from the portal.
-- Every other path still refuses to delete a submitted run.

create or replace function reject_delete_of_uploaded_kiln_run()
returns trigger
language plpgsql
as $$
begin
  if current_setting('krishecarbon.admin_delete_kiln_run', true) = old.id::text then
    return old;
  end if;
  if old.submission_status = 'submitted' then
    raise exception 'An uploaded kiln run is kept for at least 10 years after the project final monitoring period and cannot be deleted.';
  end if;
  return old;
end;
$$;

-- Returns the registry of the deleted run, or null when no run has that id.
create or replace function public.admin_delete_kiln_run(p_batch_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  run_registry text;
  run_session uuid;
begin
  select session_id into run_session from csi_pyrolysis_batches where id = p_batch_id for update;
  if found then
    run_registry := 'csi';
  else
    select session_id into run_session from rainbow_pyrolysis_batches where id = p_batch_id for update;
    if not found then
      return null;
    end if;
    run_registry := 'rainbow';
  end if;

  if exists (select 1 from csi_mixing_pyrolysis_links where pyrolysis_batch_id = p_batch_id)
     or exists (select 1 from rainbow_mixing_pyrolysis_links where pyrolysis_batch_id = p_batch_id)
     or exists (select 1 from csi_mixing_bag_links where pyrolysis_batch_id = p_batch_id)
     or exists (select 1 from rainbow_mixing_bag_links where pyrolysis_batch_id = p_batch_id) then
    raise exception 'This kiln run is linked to a mixing entry and cannot be deleted.';
  end if;

  if exists (select 1 from application_pyrolysis_links where pyrolysis_batch_id = p_batch_id)
     or exists (select 1 from application_bag_links where pyrolysis_batch_id = p_batch_id) then
    raise exception 'This kiln run is linked to an application entry and cannot be deleted.';
  end if;

  if exists (select 1 from packed_biochar_bags where pyrolysis_batch_id = p_batch_id)
     or exists (select 1 from on_site_stores where pyrolysis_batch_id = p_batch_id) then
    raise exception 'This kiln run is linked to packed or stored biochar and cannot be deleted.';
  end if;

  perform set_config('krishecarbon.admin_delete_kiln_run', p_batch_id::text, true);
  if run_registry = 'csi' then
    delete from csi_pyrolysis_batches where id = p_batch_id;
  else
    delete from rainbow_pyrolysis_batches where id = p_batch_id;
  end if;
  perform set_config('krishecarbon.admin_delete_kiln_run', '', true);

  if to_regclass('public.pyrolysis_sensor_chart_series') is not null then
    execute 'delete from public.pyrolysis_sensor_chart_series where batch_id = $1' using p_batch_id;
  end if;

  if not exists (select 1 from csi_pyrolysis_batches where session_id = run_session)
     and not exists (select 1 from rainbow_pyrolysis_batches where session_id = run_session) then
    update csi_pyrolysis_sessions set status = 'cancelled', updated_at = now()
      where id = run_session and status = 'active';
    update rainbow_pyrolysis_sessions set status = 'cancelled', updated_at = now()
      where id = run_session and status = 'active';
  end if;

  return run_registry;
end;
$$;

revoke all on function public.admin_delete_kiln_run(uuid) from public;

do $$
declare
  role_name text;
begin
  for role_name in
    select rolname from pg_roles
    where rolname in ('anon', 'authenticated')
  loop
    execute format('revoke all on function public.admin_delete_kiln_run(uuid) from %I', role_name);
  end loop;
  for role_name in
    select rolname from pg_roles
    where rolname in ('web_anon', 'service_role', 'krishecarbon')
  loop
    execute format('grant execute on function public.admin_delete_kiln_run(uuid) to %I', role_name);
  end loop;
end $$;

notify pgrst, 'reload schema';
