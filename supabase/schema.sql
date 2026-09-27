-- 판례 캐스팅: Supabase SQL Editor에서 한 번 실행한다.
-- 인물(people)과 화면 상태(prefs)는 본인 행만 읽고 쓸 수 있다. 사진은 비공개 버킷 avatars/<user_id>/ 아래에 둔다.

create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  tag text check (tag in ('villain','bank','build')),
  img_path text,
  created_at timestamptz not null default now()
);
create index if not exists people_user_idx on public.people(user_id);

create table if not exists public.prefs (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.people enable row level security;
alter table public.prefs  enable row level security;

drop policy if exists "own people" on public.people;
create policy "own people" on public.people for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own prefs" on public.prefs;
create policy "own prefs" on public.prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 사진 버킷(비공개, 파일당 1MB, JPEG만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists "own avatars" on storage.objects;
create policy "own avatars" on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- 계정 삭제: 앱이 사진을 먼저 지운 뒤 부른다. people·prefs는 on delete cascade로 함께 지워진다.
create or replace function public.delete_my_account()
returns void language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
