begin;

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('pdf', 'web')),
  title text not null check (char_length(btrim(title)) between 1 and 500),
  source_key text not null check (char_length(source_key) between 1 and 2048),
  source_url text,
  created_at timestamptz not null default now(),
  unique (owner_id, id, kind),
  unique (owner_id, kind, source_key),
  check (
    (kind = 'pdf' and source_url is null and source_key ~ '^[a-f0-9]{64}$') or
    (kind = 'web' and source_url is not null and source_url = source_key and source_url like 'https://%')
  )
);

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid(),
  document_id uuid not null,
  kind text not null,
  file_path text,
  web_blocks jsonb,
  created_at timestamptz not null default now(),
  foreign key (owner_id, document_id, kind)
    references public.documents(owner_id, id, kind) on delete cascade,
  unique (owner_id, document_id, id, kind),
  check (
    (kind = 'pdf' and file_path is not null and web_blocks is null and
      file_path = (owner_id::text || '/' || document_id::text || '/' || id::text || '/original.pdf')) or
    (kind = 'web' and file_path is null and web_blocks is not null and
      jsonb_typeof(web_blocks) = 'array')
  )
);

create index document_versions_by_document
  on public.document_versions(owner_id, document_id, created_at desc);

create table public.reading_progress (
  owner_id uuid not null default auth.uid(),
  document_id uuid not null,
  version_id uuid not null,
  kind text not null,
  page integer check (page is null or page >= 1),
  block_id text check (block_id is null or char_length(block_id) between 1 and 200),
  updated_at timestamptz not null default now(),
  primary key (owner_id, document_id),
  foreign key (owner_id, document_id, version_id, kind)
    references public.document_versions(owner_id, document_id, id, kind) on delete cascade,
  check ((kind = 'pdf' and page is not null and block_id is null) or
         (kind = 'web' and page is null and block_id is not null))
);

alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
alter table public.reading_progress enable row level security;

revoke all on public.documents, public.document_versions, public.reading_progress
  from public, anon, authenticated;
grant select, insert on public.documents, public.document_versions to authenticated;
grant select, insert, update on public.reading_progress to authenticated;

create policy documents_read on public.documents
  for select to authenticated using (owner_id = (select auth.uid()));
create policy documents_insert on public.documents
  for insert to authenticated with check (owner_id = (select auth.uid()));

create policy document_versions_read on public.document_versions
  for select to authenticated using (owner_id = (select auth.uid()));
create policy document_versions_insert on public.document_versions
  for insert to authenticated with check (owner_id = (select auth.uid()));

create policy reading_progress_read on public.reading_progress
  for select to authenticated using (owner_id = (select auth.uid()));
create policy reading_progress_insert on public.reading_progress
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy reading_progress_update on public.reading_progress
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create function public.create_reader_document(
  document_id uuid,
  version_id uuid,
  source_kind text,
  document_title text,
  document_key text,
  document_url text default null,
  pdf_path text default null,
  blocks jsonb default null
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  insert into public.documents (id, kind, title, source_key, source_url)
  values (document_id, source_kind, document_title, document_key, document_url);

  insert into public.document_versions (id, document_id, kind, file_path, web_blocks)
  values (version_id, document_id, source_kind, pdf_path, blocks);
end;
$$;

revoke execute on function public.create_reader_document(uuid, uuid, text, text, text, text, text, jsonb)
  from public, anon;
grant execute on function public.create_reader_document(uuid, uuid, text, text, text, text, text, jsonb)
  to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reader-pdfs', 'reader-pdfs', false, 26214400, array['application/pdf']);

create policy reader_pdfs_read on storage.objects
  for select to authenticated using (
    bucket_id = 'reader-pdfs' and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy reader_pdfs_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'reader-pdfs' and
    (storage.foldername(name))[1] = (select auth.uid())::text and
    cardinality(storage.foldername(name)) = 3 and storage.filename(name) = 'original.pdf'
  );
create policy reader_pdfs_remove_unlinked on storage.objects
  for delete to authenticated using (
    bucket_id = 'reader-pdfs' and
    (storage.foldername(name))[1] = (select auth.uid())::text and
    not exists (select 1 from public.document_versions where file_path = storage.objects.name)
  );

commit;
