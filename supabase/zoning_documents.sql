-- Editable PDF slots for the public Zoning Department page.
-- Run county_documents.sql, public_notices.sql, and meeting_documents.sql first.

begin;

create table if not exists public.zoning_documents (
  document_key text primary key check (document_key in (
    'zoning-ordinance',
    'comprehensive-plan',
    'zoning-permit-application',
    'variance-application',
    'rezoning-application',
    'special-use-application'
  )),
  title text not null check (char_length(btrim(title)) between 1 and 180),
  description text check (description is null or char_length(description) <= 1000),
  external_url text check (external_url is null or char_length(external_url) <= 1000),
  storage_path text unique check (storage_path is null or char_length(storage_path) between 1 and 500),
  file_name text check (file_name is null or char_length(file_name) between 1 and 240),
  mime_type text check (mime_type is null or mime_type = 'application/pdf'),
  file_size bigint check (file_size is null or (file_size > 0 and file_size <= 52428800)),
  display_order integer not null default 0,
  is_published boolean not null default true,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (storage_path is not null or external_url is not null)
);

-- This also updates installations where this setup script was run before the
-- zoning limit increased from 25 MB to 50 MB.
alter table public.zoning_documents
  drop constraint if exists zoning_documents_file_size_check;
alter table public.zoning_documents
  add constraint zoning_documents_file_size_check
  check (file_size is null or (file_size > 0 and file_size <= 52428800));

-- The bucket is shared, so its physical ceiling must accommodate zoning PDFs.
-- The other content tables and admin forms retain their own 25 MB limits.
update storage.buckets
set file_size_limit = greatest(coalesce(file_size_limit, 0), 52428800)
where id = 'county-documents';

create index if not exists zoning_documents_public_idx
  on public.zoning_documents (display_order)
  where is_published = true;

create or replace function private.set_zoning_document_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_zoning_document_updated_at on public.zoning_documents;
create trigger set_zoning_document_updated_at
before update on public.zoning_documents
for each row execute function private.set_zoning_document_updated_at();

alter table public.zoning_documents enable row level security;

revoke all on table public.zoning_documents from anon, authenticated;
grant select on table public.zoning_documents to anon;
grant select, update on table public.zoning_documents to authenticated;

drop policy if exists "Published zoning documents are public" on public.zoning_documents;
create policy "Published zoning documents are public"
on public.zoning_documents
for select
to anon, authenticated
using (is_published = true);

drop policy if exists "County admins can read every zoning document" on public.zoning_documents;
create policy "County admins can read every zoning document"
on public.zoning_documents
for select
to authenticated
using ((select private.is_calendar_admin()));

drop policy if exists "County admins can update zoning documents" on public.zoning_documents;
create policy "County admins can update zoning documents"
on public.zoning_documents
for update
to authenticated
using ((select private.is_calendar_admin()))
with check ((select private.is_calendar_admin()) and updated_by = (select auth.uid()));

insert into public.zoning_documents (
  document_key, title, description, external_url, display_order
)
values
  (
    'zoning-ordinance',
    'Lee County Zoning Ordinance',
    'Review the county ordinance governing zoning districts, land uses, and development standards.',
    'https://www.leecova.com/_files/ugd/174d8e_2f7c6228017c4dc08bad880c65e0e986.pdf',
    10
  ),
  (
    'comprehensive-plan',
    '2025 Updated Comprehensive Plan',
    'Read Lee County''s long-range guide for land use, growth, public facilities, and community development.',
    'https://www.leecova.com/_files/ugd/0394e7_de4fe8a4731a4b21958fb9430a6956d2.pdf',
    20
  ),
  (
    'zoning-permit-application',
    'Zoning Permit Application',
    'Application for a zoning permit for a dwelling, manufactured home, replacement home, or other project.',
    'https://www.leecova.com/_files/ugd/174d8e_5f3a31c8ea3240588d27959927cbf588.pdf',
    30
  ),
  (
    'variance-application',
    'Variance Application',
    'Application for consideration by the Lee County Board of Zoning Appeals.',
    'https://www.leecova.com/_files/ugd/174d8e_6852920433674bcd8cfbd2b4c94b9a1b.pdf',
    40
  ),
  (
    'rezoning-application',
    'Rezoning Application',
    'Application to request an amendment to the zoning map or a change to a property''s zoning classification.',
    'https://www.leecova.com/_files/ugd/174d8e_09c5f3482c8943679b18b2ef2fbb07a6.pdf',
    50
  ),
  (
    'special-use-application',
    'Special Use Permit Application',
    'Application for a use that requires review by the Planning Commission and Board of Supervisors.',
    'https://www.leecova.com/_files/ugd/174d8e_b4891acf3a724f7f8a9c0688f8b98af6.pdf',
    60
  )
on conflict (document_key) do nothing;

-- Extend the shared private bucket policy so published zoning replacements
-- can be opened by visitors while hidden records remain private.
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
  )
);

commit;
