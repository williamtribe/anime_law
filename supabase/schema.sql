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

-- ---------- 비공개 기본 인물(허용된 사람만) ----------
-- private_members에 있는 이메일로 로그인하면 private_people이 기본 인물로 쓰인다. 다른 사람에게는 행이 0개로 보인다.
-- 멤버 추가: insert into public.private_members(email) values ('someone@example.com');
create table if not exists public.private_members (
  email text primary key check (email = lower(email))
);
alter table public.private_members enable row level security;   -- 정책 없음: 앱에서 직접 읽거나 쓸 수 없다

create or replace function public.is_private_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.private_members m where m.email = lower(auth.jwt() ->> 'email'));
$$;
revoke all on function public.is_private_member() from public, anon;
grant execute on function public.is_private_member() to authenticated;

create table if not exists public.private_people (
  id text primary key,            -- 예전 SEED id(seed-sw 등)를 그대로 써서 저장된 자리 배치가 이어진다
  name text not null,
  tag text check (tag in ('villain','bank','build')),
  img_path text,
  sort int not null default 0
);
alter table public.private_people enable row level security;
drop policy if exists "members read" on public.private_people;
create policy "members read" on public.private_people for select to authenticated
  using (public.is_private_member());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('private-cast', 'private-cast', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false;

drop policy if exists "members read private-cast" on storage.objects;
create policy "members read private-cast" on storage.objects for select to authenticated
  using (bucket_id = 'private-cast' and public.is_private_member());
