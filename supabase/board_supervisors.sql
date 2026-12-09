-- Editable Board of Supervisors profiles and public images.
-- Run county_documents.sql first so the shared storage bucket and
-- private.is_calendar_admin() authorization helper are available.

begin;

create table if not exists public.board_supervisors (
  id uuid primary key default gen_random_uuid(),
  district smallint not null unique check (district between 1 and 5),
  name text not null check (char_length(btrim(name)) between 1 and 140),
  address_line_1 text not null check (char_length(btrim(address_line_1)) between 1 and 180),
  address_line_2 text not null check (char_length(btrim(address_line_2)) between 1 and 180),
  phone text check (phone is null or char_length(phone) <= 40),
  image_url text check (image_url is null or char_length(image_url) <= 1000),
  image_path text unique check (image_path is null or (char_length(image_path) between 1 and 500 and image_path like 'board-supervisors/%')),
  image_file_name text check (image_file_name is null or char_length(image_file_name) <= 240),
  image_mime_type text check (image_mime_type is null or image_mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  image_file_size bigint check (image_file_size is null or (image_file_size > 0 and image_file_size <= 5242880)),
  image_alt text check (image_alt is null or char_length(image_alt) <= 240),
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function private.set_board_supervisor_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_board_supervisor_updated_at on public.board_supervisors;
create trigger set_board_supervisor_updated_at
before update on public.board_supervisors
for each row execute function private.set_board_supervisor_updated_at();

alter table public.board_supervisors enable row level security;

revoke all on table public.board_supervisors from anon, authenticated;
grant select on table public.board_supervisors to anon;
grant select, update on table public.board_supervisors to authenticated;

drop policy if exists "Board supervisors are public" on public.board_supervisors;
create policy "Board supervisors are public"
on public.board_supervisors
for select
to anon, authenticated
using (true);

drop policy if exists "County admins can update Board supervisors" on public.board_supervisors;
create policy "County admins can update Board supervisors"
on public.board_supervisors
for update
to authenticated
using ((select private.is_calendar_admin()))
with check ((select private.is_calendar_admin()) and updated_by = (select auth.uid()));

insert into public.board_supervisors (
  district, name, address_line_1, address_line_2, phone, image_url, image_alt
)
values
  (1, 'Mike Kidwell', '903 Trojan Dr.', 'Ewing, VA 24248', null, 'https://static.wixstatic.com/media/0fdb7d_fb33f416b99b4b5badaca03dabd6aa7a~mv2.png/v1/fill/w_146,h_125,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/Lee%20County%202048x1747.png', 'Lee County, Virginia seal'),
  (2, 'Roger Waddell', 'P.O. Box 333', 'Jonesville, VA 24263', '423-335-1987', 'https://static.wixstatic.com/media/0fdb7d_fb33f416b99b4b5badaca03dabd6aa7a~mv2.png/v1/fill/w_146,h_125,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/Lee%20County%202048x1747.png', 'Lee County, Virginia seal'),
  (3, 'Brian Shoemaker', '777 Hickory Flats Rd.', 'Pennington Gap, VA 24277', null, 'https://static.wixstatic.com/media/0fdb7d_fb33f416b99b4b5badaca03dabd6aa7a~mv2.png/v1/fill/w_146,h_125,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/Lee%20County%202048x1747.png', 'Lee County, Virginia seal'),
  (4, 'Josh Flanary', 'P.O. Box 703', 'Dryden, VA 24243', null, 'https://static.wixstatic.com/media/0fdb7d_fb33f416b99b4b5badaca03dabd6aa7a~mv2.png/v1/fill/w_146,h_125,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/Lee%20County%202048x1747.png', 'Lee County, Virginia seal'),
  (5, 'D.D. Leonard', '120 Bear Road', 'Keokee, VA 24265', null, 'https://static.wixstatic.com/media/0fdb7d_fb33f416b99b4b5badaca03dabd6aa7a~mv2.png/v1/fill/w_146,h_125,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/Lee%20County%202048x1747.png', 'Lee County, Virginia seal')
on conflict (district) do nothing;

drop policy if exists "Public can view Board supervisor images" on storage.objects;
create policy "Public can view Board supervisor images"
on storage.objects
for select
to anon, authenticated
using (
  bucket_id = 'county-documents'
  and name like 'board-supervisors/%'
  and exists (
    select 1
    from public.board_supervisors
    where image_path = name
  )
);

commit;
