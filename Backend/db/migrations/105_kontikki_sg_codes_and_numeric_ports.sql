-- SG kiln codes use a hyphen: SG001 becomes SG-001.
-- Port IDs are numbers. A leading T is dropped, so T2 becomes 2.

begin;

update public.kontikkis
set port_id = regexp_replace(btrim(port_id), '^[Tt]', '')
where port_id is not null
  and btrim(port_id) ~ '^[Tt][1-9][0-9]*$';

create temporary table sg_code_renames (
  id uuid primary key,
  old_code text not null,
  new_code text not null
) on commit drop;

insert into sg_code_renames (id, old_code, new_code)
select
  id,
  kontikki_code,
  'SG-' || lpad(substring(kontikki_code from 3), 3, '0')
from public.kontikkis
where kontikki_code ~* '^SG[0-9]+$';

update public.kontikkis k
set
  kontikki_code = r.new_code,
  kontikki_name = case
    when k.kontikki_name is not null
      and btrim(k.kontikki_name) <> ''
      and lower(btrim(k.kontikki_name)) = lower(r.old_code)
      then r.new_code
    else k.kontikki_name
  end
from sg_code_renames r
where k.id = r.id;

do $$
declare
  rename_row record;
  target record;
begin
  for rename_row in
    select old_code, new_code from sg_code_renames
  loop
    for target in
      select table_name, column_name
      from information_schema.columns
      where table_schema = 'public'
        and column_name in ('kontikki_code', 'other_kontikki_code')
        and table_name <> 'kontikkis'
    loop
      execute format(
        'update %I set %I = $1 where %I is not null and lower(btrim(%I)) = lower($2)',
        target.table_name,
        target.column_name,
        target.column_name,
        target.column_name
      )
      using rename_row.new_code, rename_row.old_code;
    end loop;
  end loop;
end $$;

comment on column public.kontikkis.port_id is
  'Numeric port on the hardware module that this kiln uses. Unique together with module_id.';

notify pgrst, 'reload schema';

commit;
