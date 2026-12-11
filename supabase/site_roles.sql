-- Shared staff and officeholder roles used across the public website.
-- Run county_documents.sql first so private.is_calendar_admin() exists.

begin;

create table if not exists public.site_roles (
  id uuid primary key default gen_random_uuid(),
  role_key text not null unique check (role_key ~ '^[a-z][a-z0-9_]*$'),
  department text not null check (char_length(btrim(department)) between 1 and 140),
  role_title text not null check (char_length(btrim(role_title)) between 1 and 180),
  person_name text check (person_name is null or char_length(btrim(person_name)) between 1 and 140),
  email text check (email is null or char_length(email) <= 254),
  secondary_email text check (secondary_email is null or char_length(secondary_email) <= 254),
  phone text check (phone is null or char_length(phone) <= 40),
  display_order integer not null default 0,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function private.set_site_role_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_site_role_updated_at on public.site_roles;
create trigger set_site_role_updated_at
before update on public.site_roles
for each row execute function private.set_site_role_updated_at();

alter table public.site_roles enable row level security;

revoke all on table public.site_roles from anon, authenticated;
grant select on table public.site_roles to anon;
grant select, update on table public.site_roles to authenticated;

drop policy if exists "Website roles are public" on public.site_roles;
create policy "Website roles are public"
on public.site_roles
for select
to anon, authenticated
using (true);

drop policy if exists "County admins can update website roles" on public.site_roles;
create policy "County admins can update website roles"
on public.site_roles
for update
to authenticated
using ((select private.is_calendar_admin()))
with check ((select private.is_calendar_admin()) and updated_by = (select auth.uid()));

insert into public.site_roles (
  role_key, department, role_title, person_name, email, secondary_email, phone, display_order
)
values
  ('county_administrator', 'County Administration', 'County Administrator', 'Clint Carter', 'ccarter@leecova.org', null, '(276) 346-7714', 10),
  ('administrative_assistant', 'County Administration', 'Administrative Assistant', 'Angie Thomas', 'athomas@leecova.org', null, '(276) 346-7714', 20),
  ('building_code_official', 'Building Safety / Inspection', 'Building Code Official', 'Joshua Cox', 'jcox@leecova.org', null, '(276) 346-7715', 30),
  ('planning_zoning_secretary', 'Building and Zoning', 'Secretary', 'Cathy Wilder', 'cpwilder@leecova.org', null, '(276) 346-7715', 40),
  ('litter_control_coordinator', 'Litter Control and Recycling', 'Litter Control Coordinator', null, 'leelc@leecova.org', 'lcac@leecova.org', '(276) 346-7710', 50),
  ('victim_witness_director', 'Victim/Witness Assistance Program', 'Director, Victim/Witness Assistance Program', 'Billie Kay Coleman', 'bcoleman@leecova.org', null, '(276) 346-2689', 60),
  ('animal_control_chief_deputy', 'Animal Control', 'Chief Deputy Animal Control Officer', 'Allen Fortner', 'lcac@leecova.org', null, '(276) 346-7710', 70),
  ('animal_control_deputy', 'Animal Control', 'Deputy Animal Control Officer', 'Cecil Miles', null, null, '(276) 346-7710', 80),
  ('central_accounting_clerk', 'Central Accounting', 'Accounting Clerk', 'Jeny Hughes', 'jhughes@leecova.org', null, '(276) 346-7714', 90),
  ('central_purchasing_clerk', 'Central Purchasing', 'Purchasing Clerk', 'Jerrica Eldridge-Carter', 'jeldridge-carter@leecova.org', null, '(276) 346-7714', 100)
on conflict (role_key) do nothing;

commit;
