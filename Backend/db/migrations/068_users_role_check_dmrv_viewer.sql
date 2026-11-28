-- The portal assigns dmrv_viewer. The original check only allowed the four
-- field and management roles, so inserting a reviewer failed with
-- users_role_check.

alter table public.users drop constraint if exists users_role_check;

alter table public.users
  add constraint users_role_check
  check (
    role in (
      'admin',
      'manager',
      'supervisor',
      'climapreneur',
      'dmrv_viewer'
    )
  );
