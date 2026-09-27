# 런칭 절차

앱은 정적 파일이고, 로그인과 인물 저장만 Supabase를 쓴다. 로그인하지 않으면 지금처럼 이 기기(IndexedDB)에만 저장된다.

## 1. Supabase 만들기
1. https://supabase.com 에서 새 프로젝트를 만든다. 리전은 `Northeast Asia (Seoul)`을 권장한다.
2. **SQL Editor**에서 `supabase/schema.sql` 내용을 붙여 넣고 실행한다.
   - `people`·`prefs` 테이블, 본인 행만 보는 RLS 정책, 비공개 `avatars` 버킷, `delete_my_account()` 함수가 만들어진다.
3. **Authentication → Sign In / Providers → Email**이 켜져 있는지 확인한다(기본값).
4. **Authentication → URL Configuration**
   - Site URL: 배포 주소(예: `https://anime-law.pages.dev`)
   - Redirect URLs: 같은 주소와 `http://localhost:8000` (로컬 시험용)
5. **Authentication → Emails → SMTP Settings**: 기본 메일 발송은 시간당 몇 통으로 제한된다. 사용자가 늘면 Resend 같은 SMTP를 연결한다.
6. **Project Settings → API**에서 `Project URL`과 `anon public` 키를 복사한다.
   - anon 키는 브라우저에 공개되는 키라 괜찮다. `service_role` 키는 절대 앱에 넣지 않는다.

## 1-1. 비공개 기본 인물(지인 사진) 올리기
예전 기본 인물 13명(지인 사진, 기업 로고, 캐릭터 이미지)은 공개 빌드에 넣지 않는다. Supabase의 비공개 영역에 올리고, 허용한 이메일로 로그인한 사람에게만 기본 인물로 보여 준다.
1. 저장소 폴더에서 목록 확인: `node tools/private_cast.mjs --dry-run`
2. 올리기(**Project Settings → API**의 `service_role` 키. 이 키는 이 명령에만 쓰고 어디에도 저장하지 않는다):
   ```
   SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=… node tools/private_cast.mjs
   ```
3. SQL Editor에서 볼 수 있는 사람 추가(소문자 이메일):
   ```
   insert into public.private_members(email) values ('me@example.com'), ('friend@example.com');
   ```
   빼려면 `delete from public.private_members where email = '…';`
4. 그 이메일로 로그인하면 덴지·조준한·마키마캐피탈 등이 기본 인물로 나오고, 예전 자리 배치도 그대로 이어진다. 다른 사람에게는 가상 인물이 나온다.

## 2. Cloudflare Pages 연결
1. Cloudflare 대시보드 → **Workers & Pages → Create → Pages → Connect to Git** → `williamtribe/anime_law` 선택(비공개 저장소도 된다).
2. 빌드 설정
   - Production branch: `main`
   - Build command: `bash tools/build.sh`
   - Build output directory: `dist`
3. **Environment variables**(Production)
   - `SUPABASE_URL` = 1-6의 Project URL
   - `SUPABASE_ANON_KEY` = 1-6의 anon 키
4. 배포되면 `https://<프로젝트>.pages.dev` 주소가 생긴다. 이 주소를 1-4의 Site URL·Redirect URLs에 넣는다.
5. 도메인을 쓰려면 **Custom domains**에서 연결한다(연결 후 1-4에도 추가).

이후 `main`에 머지할 때마다 자동으로 다시 배포된다.

## 3. 런칭 전 확인
- [ ] `privacy.html`의 `[시행일]` `[Supabase 리전]` `[운영자 이름]` `[연락 이메일]`을 채운다.
- [ ] 기본 인물 일러스트를 `SEED`의 `img`에 넣는다(256px 정사각형 JPEG base64). 없으면 이름 첫 글자로 보인다.
- [ ] 두 기기에서 같은 이메일로 로그인해 인물이 함께 보이는지 확인한다.
- [ ] 다른 계정으로 로그인해 내 인물이 안 보이는지 확인한다.
- [ ] "계정 삭제" 후 Supabase의 `people`·`prefs`·Storage에서 내 데이터가 사라졌는지 확인한다.
- [ ] 교재 쪽수·판결문 외에 강의·스터디 문장을 길게 옮긴 곳이 없는지 한 번 더 본다.

## 로컬에서 로그인 시험
`config.example.js`를 `config.js`로 복사해 값을 채우고 `./start.sh`로 연다. `config.js`는 git에 올라가지 않는다.
