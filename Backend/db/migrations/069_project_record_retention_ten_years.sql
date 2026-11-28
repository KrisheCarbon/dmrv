-- Project records stay for at least 10 years after the final monitoring period.
-- Rainbow's methodology floor is 5 years. This project commits to 10,
-- which is also the CSI archive period.

comment on table csi_pyrolysis_batches is
  'Retain for at least 10 years after the project final monitoring period ends.';
comment on table rainbow_pyrolysis_batches is
  'Retain for at least 10 years after the project final monitoring period ends.';

alter table project_record_retention
  alter column retain_years_after_final_monitoring set default 10;

update project_record_retention
set retain_years_after_final_monitoring = 10,
    rule = 'All project records are kept for at least 10 years after the project final monitoring period ends. Submitted kiln runs and their photos are not deleted.'
where id = 1;

alter table project_record_retention
  drop constraint if exists project_record_retention_years_check;

alter table project_record_retention
  add constraint project_record_retention_years_check
  check (retain_years_after_final_monitoring >= 10);

create or replace function reject_delete_of_uploaded_kiln_run()
returns trigger
language plpgsql
as $$
begin
  if old.submission_status = 'submitted' then
    raise exception 'An uploaded kiln run is kept for at least 10 years after the project final monitoring period and cannot be deleted.';
  end if;
  return old;
end;
$$;
