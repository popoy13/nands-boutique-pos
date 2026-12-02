-- Run this after database/supabase-setup.sql and before database/chat.sql.
-- Replace sample employee emails with real addresses, disable public sign-ups,
-- then invite those addresses in Supabase Auth before running this migration.
-- Apply this migration before publishing the web app or APK.

alter table public.employees
  add column if not exists auth_user_id uuid references auth.users(id) on delete set null;

do $$
begin
  if exists (
    select lower(email)
    from public.employees
    where email <> ''
    group by lower(email)
    having count(*) > 1
  ) then
    raise exception 'Employee emails must be unique before enabling Supabase Auth';
  end if;
end $$;

update public.employees e
set auth_user_id = u.id
from auth.users u
where e.auth_user_id is null
  and e.email <> ''
  and lower(e.email) = lower(u.email);

create unique index if not exists employees_auth_user_id_uidx
  on public.employees(auth_user_id)
  where auth_user_id is not null;
create unique index if not exists employees_email_lower_uidx
  on public.employees(lower(email))
  where email <> '';
alter table public.employees drop column if exists pin;

create or replace function public.link_auth_user_to_employee()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.email is not null and new.email <> '' then
    update public.employees
    set auth_user_id = new.id
    where auth_user_id is null
      and lower(email) = lower(new.email);
  end if;
  return new;
end;
$$;

create or replace function public.link_employee_to_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.auth_user_id is null and new.email is not null and new.email <> '' then
    select id into new.auth_user_id
    from auth.users
    where lower(email) = lower(new.email)
    limit 1;
  end if;
  return new;
end;
$$;

drop trigger if exists link_auth_user_to_employee on auth.users;
create trigger link_auth_user_to_employee
after insert on auth.users
for each row execute function public.link_auth_user_to_employee();

drop trigger if exists link_employee_to_auth_user on public.employees;
create trigger link_employee_to_auth_user
before insert or update of email on public.employees
for each row execute function public.link_employee_to_auth_user();

revoke all on function public.link_auth_user_to_employee() from public, anon, authenticated;
revoke all on function public.link_employee_to_auth_user() from public, anon, authenticated;

create or replace function public.current_employee_id()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select e.id
  from public.employees e
  where e.auth_user_id = (select auth.uid())
    and e.status = 'active'
  limit 1;
$$;

create or replace function public.current_employee_role()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
  select e.role
  from public.employees e
  where e.auth_user_id = (select auth.uid())
    and e.status = 'active'
  limit 1;
$$;

create or replace function public.is_active_employee()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.current_employee_id() is not null;
$$;

create or replace function public.is_employee_manager()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select coalesce(public.current_employee_role() in ('admin', 'manager', 'manager_operasional'), false);
$$;

create or replace function public.protect_employee_admin_fields()
returns trigger
language plpgsql
set search_path = public, auth
as $$
declare
  actor_role text := public.current_employee_role();
begin
  if auth.uid() is null or actor_role = 'admin' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.role = 'admin' then
      raise exception 'Only an admin can delete an admin account';
    end if;
    return old;
  end if;

  if new.role = 'admin' then
    raise exception 'Only an admin can assign the admin role';
  end if;
  if tg_op = 'INSERT' then
    if new.auth_user_id is not null and not exists (
      select 1 from auth.users u
      where u.id = new.auth_user_id and lower(u.email) = lower(new.email)
    ) then
      raise exception 'Employee account links must match the employee email';
    end if;
    return new;
  end if;
  if old.role = 'admin' then
    raise exception 'Only an admin can change an admin account';
  end if;
  if old.auth_user_id is not null
    and (new.auth_user_id is distinct from old.auth_user_id or new.email is distinct from old.email) then
    raise exception 'Only an admin can change a linked employee login';
  end if;
  if new.auth_user_id is not null and new.auth_user_id is distinct from old.auth_user_id then
    if not exists (
      select 1 from auth.users u
      where u.id = new.auth_user_id and lower(u.email) = lower(new.email)
    ) then
      raise exception 'Employee account links must match the employee email';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.has_chat_access()
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  role_name text := public.current_employee_role();
  role_config jsonb;
  role_menus jsonb;
begin
  select value -> role_name into role_config
  from public.app_settings
  where key = 'roles'
  limit 1;

  role_menus := role_config -> 'menus';
  if role_menus is null then
    return role_name in ('admin', 'manager', 'manager_operasional', 'kasir', 'staff');
  end if;
  return role_menus ? 'chat';
end;
$$;

create or replace function public.has_chat_permission(action_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  role_name text := public.current_employee_role();
  role_config jsonb;
  chat_permissions jsonb;
begin
  select value -> role_name into role_config
  from public.app_settings
  where key = 'roles'
  limit 1;

  chat_permissions := role_config -> 'permissions' -> 'chat';
  if chat_permissions is not null then
    return chat_permissions ? action_name;
  end if;

  if role_name = 'admin' then
    return action_name in ('recall_all', 'delete_for_me', 'delete_all');
  end if;
  if role_name in ('manager', 'manager_operasional', 'kasir', 'staff') then
    return action_name = 'delete_for_me';
  end if;

  return false;
end;
$$;

revoke all on function public.current_employee_id() from public, anon;
revoke all on function public.current_employee_role() from public, anon;
revoke all on function public.is_active_employee() from public, anon;
revoke all on function public.is_employee_manager() from public, anon;
revoke all on function public.protect_employee_admin_fields() from public, anon, authenticated;
revoke all on function public.has_chat_access() from public, anon;
revoke all on function public.has_chat_permission(text) from public, anon;
grant execute on function public.current_employee_id() to authenticated;
grant execute on function public.current_employee_role() to authenticated;
grant execute on function public.is_active_employee() to authenticated;
grant execute on function public.is_employee_manager() to authenticated;
grant execute on function public.has_chat_access() to authenticated;
grant execute on function public.has_chat_permission(text) to authenticated;

drop trigger if exists protect_employee_admin_fields on public.employees;
create trigger protect_employee_admin_fields
before insert or update or delete on public.employees
for each row execute function public.protect_employee_admin_fields();

do $$
declare
  t text;
begin
  foreach t in array array[
    'stores', 'categories', 'products', 'product_variants', 'store_stocks',
    'members', 'discounts', 'transactions', 'deleted_transactions',
    'attendance_records', 'app_settings', 'expenses', 'cash_deposits'
  ] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on table public.%I from anon', t);
      execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
      execute format('drop policy if exists p_all_anon on public.%I', t);
      execute format('drop policy if exists p_all_auth on public.%I', t);
      execute format('drop policy if exists active_employee_access on public.%I', t);
      execute format(
        'create policy active_employee_access on public.%I for all to authenticated using (public.is_active_employee()) with check (public.is_active_employee())',
        t
      );
    end if;
  end loop;
end $$;

alter table public.employees enable row level security;
revoke all on table public.employees from anon;
grant select, insert, update, delete on table public.employees to authenticated;
drop policy if exists p_all_anon on public.employees;
drop policy if exists p_all_auth on public.employees;
drop policy if exists active_employee_access on public.employees;
drop policy if exists employees_read_linked on public.employees;
drop policy if exists employees_manage on public.employees;
create policy employees_read_linked on public.employees
  for select to authenticated
  using (auth_user_id = (select auth.uid()) or public.is_employee_manager());
create policy employees_manage on public.employees
  for all to authenticated
  using (public.is_employee_manager())
  with check (public.is_employee_manager());

drop policy if exists active_employee_access on public.app_settings;
drop policy if exists settings_read_active on public.app_settings;
drop policy if exists settings_manage on public.app_settings;
create policy settings_read_active on public.app_settings
  for select to authenticated using (public.is_active_employee());
create policy settings_manage on public.app_settings
  for all to authenticated
  using (public.is_employee_manager())
  with check (public.is_employee_manager());

drop policy if exists active_employee_access on public.transactions;
drop policy if exists transactions_read_active on public.transactions;
drop policy if exists transactions_insert_self on public.transactions;
drop policy if exists transactions_manage on public.transactions;
drop policy if exists transactions_delete_manage on public.transactions;
create policy transactions_read_active on public.transactions
  for select to authenticated using (public.is_active_employee());
create policy transactions_insert_self on public.transactions
  for insert to authenticated
  with check (cashier_id = public.current_employee_id());
create policy transactions_manage on public.transactions
  for update to authenticated
  using (public.is_employee_manager())
  with check (public.is_employee_manager());
create policy transactions_delete_manage on public.transactions
  for delete to authenticated
  using (public.is_employee_manager());

drop policy if exists active_employee_access on public.attendance_records;
drop policy if exists attendance_read_active on public.attendance_records;
drop policy if exists attendance_write_self on public.attendance_records;
drop policy if exists attendance_update_self on public.attendance_records;
drop policy if exists attendance_manage on public.attendance_records;
create policy attendance_read_active on public.attendance_records
  for select to authenticated using (public.is_active_employee());
create policy attendance_write_self on public.attendance_records
  for insert to authenticated
  with check (employee_id = public.current_employee_id());
create policy attendance_update_self on public.attendance_records
  for update to authenticated
  using (employee_id = public.current_employee_id() or public.is_employee_manager())
  with check (employee_id = public.current_employee_id() or public.is_employee_manager());
create policy attendance_manage on public.attendance_records
  for delete to authenticated using (public.is_employee_manager());

do $$
begin
  if to_regclass('public.chat_messages') is not null then
    alter table public.chat_messages enable row level security;
    revoke all on table public.chat_messages from anon;
    grant select, insert, update, delete on table public.chat_messages to authenticated;
    drop policy if exists "chat_messages_read" on public.chat_messages;
    drop policy if exists "chat_messages_insert" on public.chat_messages;
    drop policy if exists "chat_messages_update" on public.chat_messages;
    drop policy if exists "chat_messages_delete" on public.chat_messages;
    create policy "chat_messages_read" on public.chat_messages
      for select to authenticated using (public.is_active_employee() and public.has_chat_access());
    create policy "chat_messages_insert" on public.chat_messages
      for insert to authenticated
      with check (sender_id = public.current_employee_id() and public.has_chat_access());
    create policy "chat_messages_update" on public.chat_messages
      for update to authenticated
      using (public.has_chat_access() and public.has_chat_permission('recall_all'))
      with check (public.has_chat_access() and public.has_chat_permission('recall_all'));
    create policy "chat_messages_delete" on public.chat_messages
      for delete to authenticated
      using (public.has_chat_access() and public.current_employee_role() = 'admin' and public.has_chat_permission('delete_all'));
  end if;

  if to_regclass('public.chat_message_deletions') is not null then
    alter table public.chat_message_deletions enable row level security;
    revoke all on table public.chat_message_deletions from anon;
    grant select, insert, update, delete on table public.chat_message_deletions to authenticated;
    drop policy if exists "chat_message_deletions_read" on public.chat_message_deletions;
    drop policy if exists "chat_message_deletions_insert" on public.chat_message_deletions;
    drop policy if exists "chat_message_deletions_delete" on public.chat_message_deletions;
    create policy "chat_message_deletions_read" on public.chat_message_deletions
      for select to authenticated using (public.has_chat_access() and employee_id = public.current_employee_id());
    create policy "chat_message_deletions_insert" on public.chat_message_deletions
      for insert to authenticated
      with check (public.has_chat_access() and public.has_chat_permission('delete_for_me') and employee_id = public.current_employee_id());
    create policy "chat_message_deletions_delete" on public.chat_message_deletions
      for delete to authenticated
      using (public.current_employee_role() = 'admin' and public.has_chat_permission('delete_all'));
  end if;
end $$;

update storage.buckets set public = false where id = 'chat-attachments';
drop policy if exists "chat_attachments_read" on storage.objects;
drop policy if exists "chat_attachments_insert" on storage.objects;
create policy "chat_attachments_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-attachments' and public.is_active_employee() and public.has_chat_access());
create policy "chat_attachments_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-attachments' and owner = auth.uid() and public.has_chat_access());

revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- Realtime broadcasts carry full sync rows; only authenticated active employees may join.
drop policy if exists "active employee realtime access" on realtime.messages;
create policy "active employee realtime access" on realtime.messages
  for all to authenticated
  using (
    public.is_active_employee()
    and (topic = 'nands-pos' or (topic = 'employee-chat' and public.has_chat_access()) or topic like 'nands-notifications-%')
  )
  with check (
    public.is_active_employee()
    and (topic = 'nands-pos' or (topic = 'employee-chat' and public.has_chat_access()) or topic like 'nands-notifications-%')
  );
