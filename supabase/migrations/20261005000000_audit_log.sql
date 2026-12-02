-- Audit log aktivitas penting.
-- Jalankan setelah database/release-security.sql di Supabase SQL Editor.
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  employee_id text,
  name text,
  role text,
  action text not null,
  detail text
);

create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);
create index if not exists audit_log_employee_idx on public.audit_log (employee_id);

alter table public.audit_log enable row level security;

revoke all on table public.audit_log from public, anon, authenticated;
grant insert, select on table public.audit_log to authenticated;

drop policy if exists "audit_log_anon_insert" on public.audit_log;
drop policy if exists "audit_log_anon_select" on public.audit_log;
drop policy if exists audit_log_insert_self on public.audit_log;
drop policy if exists audit_log_select_admin on public.audit_log;

create policy audit_log_insert_self
  on public.audit_log for insert to authenticated
  with check (
    public.is_active_employee()
    and employee_id = public.current_employee_id()
    and role = public.current_employee_role()
  );

create policy audit_log_select_admin
  on public.audit_log for select to authenticated
  using (public.current_employee_role() = 'admin');
