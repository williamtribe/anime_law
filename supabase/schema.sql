-- 판례 캐스팅: Supabase 스키마. 새 프로젝트면 SQL Editor에서 한 번 실행한다(여러 번 실행해도 된다).
-- 비공개 멤버 이메일과 비밀번호는 여기에 쓰지 않는다. docs/LAUNCH.md의 "비공개 인물" 절을 따라 따로 넣는다.

-- ---------- 사용자가 추가한 인물 ----------
-- people·prefs는 본인 행만 읽고 쓴다. 사진은 비공개 버킷 avatars/<user_id>/ 아래에 둔다.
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
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own prefs" on public.prefs;
create policy "own prefs" on public.prefs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists "own avatars" on storage.objects;
create policy "own avatars" on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------- 로그인한 사람의 기본 인물(cast_people) ----------
-- tier 'login' : 이메일 인증을 마친 계정이면 누구나 본다.
-- tier 'secret': private_members에 있는 이메일이 비밀번호로 unlock_private()을 통과한 뒤에만 본다.
-- 사진은 작은 JPEG data URL로 img에 넣는다(tools/private_cast.py가 SQL을 만든다).
create table if not exists public.cast_people (
  id text primary key,            -- 예전 SEED id(seed-sw 등)를 그대로 써서 저장된 자리 배치가 이어진다
  name text not null,
  tag text check (tag in ('villain','bank','build')),
  img text,
  sort int not null default 0,
  tier text not null default 'login' check (tier in ('login','secret'))
);
alter table public.cast_people enable row level security;

create table if not exists public.private_members (          -- 비밀 인물을 볼 수 있는 이메일(소문자)
  email text primary key check (email = lower(email))
);
create table if not exists public.private_secret (            -- 공용 비밀번호의 bcrypt 해시 한 줄
  id int primary key default 1 check (id = 1),
  hash text not null
);
create table if not exists public.private_unlocked (          -- 비밀번호를 통과한 계정
  user_id uuid primary key references auth.users(id) on delete cascade,
  unlocked_at timestamptz not null default now()
);
create table if not exists public.private_attempts (          -- 비밀번호 실패 횟수(15분에 5번까지)
  user_id uuid primary key references auth.users(id) on delete cascade,
  fails int not null default 0,
  last_at timestamptz not null default now()
);
-- 아래 네 테이블은 정책이 없어 앱에서 직접 읽거나 쓸 수 없다. 함수로만 다룬다.
alter table public.private_members  enable row level security;
alter table public.private_secret   enable row level security;
alter table public.private_unlocked enable row level security;
alter table public.private_attempts enable row level security;

create or replace function public.is_verified_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null)
     and not coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
$$;

create or replace function public.is_private_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_verified_user()
     and exists (select 1 from public.private_members m where m.email = lower(auth.jwt() ->> 'email'));
$$;

create or replace function public.is_private_unlocked()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_private_member()      -- 멤버에서 빼면 바로 못 본다
     and exists (select 1 from public.private_unlocked u where u.user_id = auth.uid());
$$;

create or replace function public.unlock_private(p text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare h text; a public.private_attempts;
begin
  if not public.is_private_member() then return false; end if;
  select * into a from public.private_attempts where user_id = auth.uid();
  if found and a.fails >= 5 and a.last_at > now() - interval '15 minutes' then
    raise exception 'too_many_attempts';
  end if;
  select hash into h from public.private_secret where id = 1;
  if h is not null and extensions.crypt(p, h) = h then
    insert into public.private_unlocked(user_id) values (auth.uid()) on conflict do nothing;
    delete from public.private_attempts where user_id = auth.uid();
    return true;
  end if;
  insert into public.private_attempts(user_id, fails, last_at) values (auth.uid(), 1, now())
  on conflict (user_id) do update set
    fails = case when public.private_attempts.last_at < now() - interval '15 minutes' then 1 else public.private_attempts.fails + 1 end,
    last_at = now();
  return false;
end;
$$;

revoke all on function public.is_verified_user()    from public, anon;
revoke all on function public.is_private_member()   from public, anon;
revoke all on function public.is_private_unlocked() from public, anon;
revoke all on function public.unlock_private(text)  from public, anon;
grant execute on function public.is_verified_user()    to authenticated;
grant execute on function public.is_private_member()   to authenticated;
grant execute on function public.is_private_unlocked() to authenticated;
grant execute on function public.unlock_private(text)  to authenticated;

-- 'login' 등급은 로그인 전에도 누구나 본다(이름은 예전 그대로 둔다). 'secret'은 허용 이메일 + 비밀번호.
drop policy if exists "verified read" on public.cast_people;
drop policy if exists "public read" on public.cast_people;
create policy "public read" on public.cast_people for select to anon, authenticated
  using (tier = 'login');
drop policy if exists "secret read" on public.cast_people;
create policy "secret read" on public.cast_people for select to authenticated
  using (tier = 'secret' and public.is_private_unlocked());

-- ---------- 계정 삭제 ----------
-- 앱이 avatars 사진을 먼저 지운 뒤 부른다. people·prefs·private_unlocked·private_attempts는 on delete cascade로 함께 지워진다.
create or replace function public.delete_my_account()
returns void language sql security definer set search_path = '' as $$
  delete from auth.users where id = auth.uid();
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- 설명 수정본(앱 안 편집기) ----------
-- 코드의 설명 문장(원문) 해시별로 수정본을 둔다. 누구나 읽고, content_editors 이메일(이메일 인증 필수)만 쓴다.
-- 편집자 추가: insert into public.content_editors(email) values ('someone@example.com');
create table if not exists public.content_editors (
  email text primary key check (email = lower(email))
);
alter table public.content_editors enable row level security;   -- 정책 없음: 함수로만 확인

create or replace function public.is_editor()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_verified_user()
     and exists (select 1 from public.content_editors e where e.email = lower(auth.jwt() ->> 'email'));
$$;
revoke all on function public.is_editor() from public, anon;
grant execute on function public.is_editor() to authenticated;

create table if not exists public.ex_overrides (
  scene_id text not null,
  level text not null check (level in ('s','j','p')),
  orig_hash text not null,          -- 코드 원문의 FNV-1a 해시(앱의 exHash). 원문이 바뀌면 수정본은 더 쓰이지 않는다
  text text not null check (char_length(text) <= 8000),
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (scene_id, level, orig_hash)
);
alter table public.ex_overrides enable row level security;
drop policy if exists "anyone reads overrides" on public.ex_overrides;
create policy "anyone reads overrides" on public.ex_overrides for select to anon, authenticated using (true);
drop policy if exists "editors write overrides" on public.ex_overrides;
create policy "editors write overrides" on public.ex_overrides for all to authenticated
  using (public.is_editor()) with check (public.is_editor());

-- ---------- 계정별로 저장한 판례 카드 ----------
-- 카드 내용은 서버만 쓰는 KV(card:v1:<사건번호>)에 있고, 여기는 계정마다의 목록만 둔다. 본인 행만 읽고 쓴다.
create table if not exists public.saved_cards (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  case_no text not null check (case_no ~ '^[0-9]{2,4}[가-힣]{1,3}[0-9]{1,7}$'),
  title text check (char_length(title) <= 300),
  made boolean not null default false,          -- 이 계정이 만들기를 눌러 만든 카드
  created_at timestamptz not null default now(),
  primary key (user_id, case_no)
);
alter table public.saved_cards enable row level security;
drop policy if exists "own saved cards" on public.saved_cards;
create policy "own saved cards" on public.saved_cards for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 회독(drill.html): 판결요지 문장마다 확실/헷갈림 기록과 다음에 볼 날(간격 반복). 본인 행만.
create table if not exists public.review_marks (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item text not null check (char_length(item) <= 80),            -- "<사건번호>#s<문장 번호>"
  box smallint not null default 0 check (box between 0 and 6),   -- 0 헷갈림 … 클수록 간격이 길다
  due date not null default current_date,
  seen int not null default 0, wrong int not null default 0,
  last text check (last in ('sure','unsure')),
  updated_at timestamptz not null default now(),
  primary key (user_id, item)
);
alter table public.review_marks enable row level security;
drop policy if exists "own review marks" on public.review_marks;
create policy "own review marks" on public.review_marks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 회독 한 번의 기록: 걸린 시간과 남은 분량(회독 시간이 줄었는지 보려고)
create table if not exists public.review_sessions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  unit text not null check (char_length(unit) <= 120),
  mode text not null check (mode in ('cloze','ox')),
  started_at timestamptz not null default now(),
  seconds int not null check (seconds between 0 and 86400),
  total int not null, sure int not null, unsure int not null
);
alter table public.review_sessions enable row level security;
drop policy if exists "own review sessions" on public.review_sessions;
create policy "own review sessions" on public.review_sessions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create index if not exists review_sessions_user_unit on public.review_sessions (user_id, unit, started_at desc);
