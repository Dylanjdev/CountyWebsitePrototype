-- Add new editable department roles and the department PDF manager.

begin;

insert into public.site_roles (
  role_key, department, role_title, person_name, email, secondary_email, phone, display_order
)
values
  ('animal_control_chief_deputy', 'Animal Control', 'Chief Deputy Animal Control Officer', 'Allen Fortner', 'lcac@leecova.org', null, '(276) 346-7710', 70),
  ('animal_control_deputy', 'Animal Control', 'Deputy Animal Control Officer', 'Cecil Miles', null, null, '(276) 346-7710', 80),
  ('central_accounting_clerk', 'Central Accounting', 'Accounting Clerk', 'Jeny Hughes', 'jhughes@leecova.org', null, '(276) 346-7714', 90),
  ('central_purchasing_clerk', 'Central Purchasing', 'Purchasing Clerk', 'Jerrica Eldridge-Carter', 'jeldridge-carter@leecova.org', null, '(276) 346-7714', 100)
on conflict (role_key) do nothing;

create table if not exists public.employee_form_documents (
  document_key text primary key check (document_key in (
    'insurance-enrollment',
    'airmed-application',
    'federal-tax-withholding',
    'virginia-tax-withholding',
    'direct-deposit-request',
    'sick-leave-sharing-application',
    'sick-leave-sharing-donation',
    'bcbs-name-address-change',
    'vrs-beneficiary-designation',
    'purchasing-bidders-list',
    'purchasing-w9'
  )),
  group_key text not null check (group_key in ('enrollment', 'tax', 'payroll', 'vrs', 'purchasing')),
  title text not null check (char_length(btrim(title)) between 1 and 180),
  description text check (description is null or char_length(description) <= 1000),
  external_url text check (external_url is null or char_length(external_url) <= 1000),
  storage_path text unique check (storage_path is null or char_length(storage_path) between 1 and 500),
  file_name text check (file_name is null or char_length(file_name) between 1 and 240),
  mime_type text check (mime_type is null or mime_type = 'application/pdf'),
  file_size bigint check (file_size is null or (file_size > 0 and file_size <= 26214400)),
  display_order integer not null default 0,
  is_published boolean not null default true,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (storage_path is not null or external_url is not null)
);

alter table public.employee_form_documents
  drop constraint if exists employee_form_documents_document_key_check;
alter table public.employee_form_documents
  add constraint employee_form_documents_document_key_check check (document_key in (
    'insurance-enrollment',
    'airmed-application',
    'federal-tax-withholding',
    'virginia-tax-withholding',
    'direct-deposit-request',
    'sick-leave-sharing-application',
    'sick-leave-sharing-donation',
    'bcbs-name-address-change',
    'vrs-beneficiary-designation',
    'purchasing-bidders-list',
    'purchasing-w9'
  ));

alter table public.employee_form_documents
  drop constraint if exists employee_form_documents_group_key_check;
alter table public.employee_form_documents
  add constraint employee_form_documents_group_key_check check (group_key in ('enrollment', 'tax', 'payroll', 'vrs', 'purchasing'));

create index if not exists employee_form_documents_public_idx
  on public.employee_form_documents (display_order)
  where is_published = true;

create or replace function private.set_employee_form_document_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_employee_form_document_updated_at on public.employee_form_documents;
create trigger set_employee_form_document_updated_at
before update on public.employee_form_documents
for each row execute function private.set_employee_form_document_updated_at();

alter table public.employee_form_documents enable row level security;

revoke all on table public.employee_form_documents from anon, authenticated;
grant select on table public.employee_form_documents to anon;
grant select, update on table public.employee_form_documents to authenticated;

drop policy if exists "Published employee form documents are public" on public.employee_form_documents;
create policy "Published employee form documents are public"
on public.employee_form_documents
for select
to anon, authenticated
using (is_published = true);

drop policy if exists "County admins can read every employee form document" on public.employee_form_documents;
create policy "County admins can read every employee form document"
on public.employee_form_documents
for select
to authenticated
using ((select private.is_calendar_admin()));

drop policy if exists "County admins can update employee form documents" on public.employee_form_documents;
create policy "County admins can update employee form documents"
on public.employee_form_documents
for update
to authenticated
using ((select private.is_calendar_admin()))
with check ((select private.is_calendar_admin()) and updated_by = (select auth.uid()));

insert into public.employee_form_documents (
  document_key, group_key, title, external_url, display_order
)
values
  ('insurance-enrollment', 'enrollment', 'Insurance Enrollment Form', 'https://www.leecova.com/_files/ugd/174d8e_5e4bd52d5ebc48eaab90da16d1ea27de.pdf', 10),
  ('airmed-application', 'enrollment', 'AirMed Application', 'https://www.leecova.com/_files/ugd/174d8e_859745a4b71c413db505aa40de65aef7.pdf', 20),
  ('federal-tax-withholding', 'tax', 'Federal Tax Withholding Form', 'https://www.leecova.com/_files/ugd/174d8e_8e2e0b0fa6e34825ab20a60b8526cfae.pdf', 30),
  ('virginia-tax-withholding', 'tax', 'Virginia Tax Withholding Form', 'https://www.leecova.com/_files/ugd/174d8e_ec3d83e768f64db78ae7be619fef7324.pdf', 40),
  ('direct-deposit-request', 'payroll', 'Direct Deposit Request Form', 'https://www.leecova.com/_files/ugd/174d8e_27a0190c19ad428a8448ef07fa8aba43.pdf', 50),
  ('sick-leave-sharing-application', 'payroll', 'Sick Leave Sharing Application', 'https://www.leecova.com/_files/ugd/174d8e_2f0b6ed05b3148b5a898b32e13360788.pdf', 60),
  ('sick-leave-sharing-donation', 'payroll', 'Sick Leave Sharing Donation', 'https://www.leecova.com/_files/ugd/174d8e_608c49415792440e888ed9dd953ea1df.pdf', 70),
  ('bcbs-name-address-change', 'payroll', 'BC/BS Name / Address Change', 'https://www.leecova.com/_files/ugd/174d8e_8bfbd2e3c86447529c8493141a90afff.pdf', 80),
  ('vrs-beneficiary-designation', 'vrs', 'Beneficiary Designation', 'https://www.leecova.com/_files/ugd/174d8e_c7f149945df94edd816bf431bb5dabb8.pdf', 90),
  ('purchasing-bidders-list', 'purchasing', 'Bidder’s List Form', 'https://www.leecova.com/_files/ugd/174d8e_1d3bf97954d04f6bb9594941587d4541.pdf', 100),
  ('purchasing-w9', 'purchasing', 'W-9', 'https://www.leecova.com/_files/ugd/174d8e_ef896f8b856249dc99f855d3a21262e9.pdf', 110)
on conflict (document_key) do nothing;

drop policy if exists "Public can download published county documents" on storage.objects;
create policy "Public can download published county documents"
on storage.objects
for select
to anon, authenticated
using (
  bucket_id = 'county-documents'
  and (
    exists (
      select 1 from public.county_documents
      where storage_path = name and is_published = true
    )
    or exists (
      select 1 from public.public_notices
      where attachment_path = name
        and status = 'published'
        and (expires_at is null or expires_at >= current_date)
        and coalesce(posted_at, published_at::date, created_at::date) >= (current_date - interval '3 years')::date
    )
    or exists (
      select 1 from public.meeting_documents
      where storage_path = name
        and is_published = true
        and meeting_date >= (current_date - interval '3 years')::date
    )
    or exists (
      select 1 from public.zoning_documents
      where storage_path = name and is_published = true
    )
    or exists (
      select 1 from public.employee_form_documents
      where storage_path = name and is_published = true
    )
  )
);

commit;
