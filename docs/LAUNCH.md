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
6. **Project Settings → API Keys**에서 `Project URL`과 publishable 키(`sb_publishable_…`)를 복사한다. 현재 프로젝트는 `https://izoecepefqptejxhweuh.supabase.co`(서울 리전)이다.
   - anon 키는 브라우저에 공개되는 키라 괜찮다. `service_role` 키는 절대 앱에 넣지 않는다.

## 1-1. 로그인한 사람의 기본 인물(cast_people)
예전 기본 인물 13명(지인 사진, 기업 로고, 캐릭터 이미지)은 공개 빌드에 넣지 않고 Supabase `cast_people` 테이블에 둔다. 사진은 160px JPEG data URL로 `img` 열에 들어간다.
- `tier='login'`(11명): 로그인하지 않은 방문자도 누구나 기본 인물로 본다.
- `tier='secret'`(조준한·김근형): `private_members`에 있는 이메일로 로그인한 뒤, 화면 위 "비공개 인물 비밀번호"를 통과해야 본다. 비밀번호는 `private_secret`에 bcrypt 해시로만 있고, 15분에 5번 틀리면 잠긴다.
- 서버에서 못 받으면(설정 없음·오프라인) 가상 인물(SEED)이 나온다.

다시 넣거나 고칠 때(현재 프로젝트 `izoecepefqptejxhweuh`에는 이미 들어가 있다):
1. `python3 tools/private_cast.py > cast.sql` (Pillow 필요). 파일은 git에 올리지 않는다.
2. SQL Editor에 붙여 넣고 실행한다. 마지막에 `md5(img)`를 확인할 수 있다.

허용 이메일과 비밀번호(저장소에 쓰지 않는다. SQL Editor에서 실행):
```
insert into public.private_members(email) values ('someone@example.com');      -- 추가(소문자)
delete from public.private_members where email = 'someone@example.com';        -- 빼기(바로 못 봄)
insert into public.private_secret(id, hash) values (1, extensions.crypt('새 비밀번호', extensions.gen_salt('bf', 10)))
on conflict (id) do update set hash = excluded.hash;                             -- 비밀번호 바꾸기
delete from public.private_unlocked;                                             -- 모두 다시 입력하게 하기
```

## 2. Cloudflare Pages 연결
1. Cloudflare 대시보드 → **Workers & Pages → Create → Pages → Connect to Git** → `williamtribe/anime_law` 선택(비공개 저장소도 된다).
2. 빌드 설정
   - Production branch: `main`
   - Build command: `bash tools/build.sh`
   - Build output directory: `dist`
3. **Environment variables**(Production)
   - `SUPABASE_URL` = 1-6의 Project URL
   - `SUPABASE_ANON_KEY` = 1-6의 anon 키
   - `LAW_OC` = 법제처 국가법령정보 공동활용(open.law.go.kr)에서 신청한 OC 값(가입한 이메일의 @ 앞부분). 값이 틀리면 법제처가 "사용자 정보 검증에 실패"로 답한다(IP·도메인 문제와 같은 문구라 헷갈리기 쉽다). **Secret**으로 넣는다.
   - `ANTHROPIC_API_KEY` = Claude API 키(console.anthropic.com). **Secret**으로 넣는다. 저장소·`config.js`에는 절대 쓰지 않는다.
4. 배포되면 `https://<프로젝트>.pages.dev` 주소가 생긴다. 이 주소를 1-4의 Site URL·Redirect URLs에 넣는다.
5. 도메인을 쓰려면 **Custom domains**에서 연결한다(연결 후 1-4에도 추가).

이후 `main`에 머지할 때마다 자동으로 다시 배포된다.
환경 변수는 **다음 배포부터** 적용된다. 값을 넣거나 바꾼 뒤에는 Cloudflare 대시보드 → Pages → `anime-law` → **Deployments** → 맨 위 배포의 `⋯` → **Retry deployment**를 누르거나, `main`에 아무 커밋이나 머지하면 된다.

### 판례 원문·질문 기능(`/api`)
- 저장소의 `functions/`가 Cloudflare Pages Functions로 함께 배포된다. `package.json`이 있어 빌드 때 의존성(`@anthropic-ai/sdk`)이 자동으로 설치된다.
- `GET /api/case?no=2016다1045`: 법제처에서 판결문을 가져온다(하루 캐시). `LAW_OC`가 필요하다.
- `POST /api/ask`: 판결문을 근거로 Claude가 답한다. `ANTHROPIC_API_KEY`와 `LAW_OC`가 필요하고, **로그인한 사용자만** 쓸 수 있다(`SUPABASE_URL`이 없으면 localhost에서만 열린다).
- 질문용 학습 자료(스터디 녹취·강의 녹취·교재)는 저작권이 있어 저장소와 정적 파일에 두지 않고 Cloudflare KV(네임스페이스·바인딩 이름 모두 `ASK_SOURCES`)에만 둔다. 서버 함수만 읽고, 바인딩이 없으면 판결문만으로 답한다.
  - 바인딩: 대시보드 → Pages → `anime-law` → **Settings → Bindings → Add → KV namespace**, 변수 이름 `ASK_SOURCES` → 다시 배포.
  - 개발용 계정: KV의 `admin:emails`에 이메일 배열(소문자)을 둔다. 저장소에는 쓰지 않는다. 바꾸려면 `npx wrangler kv key put admin:emails '["…"]' --namespace-id <id> --remote`.
  - 자료 추가: 개발용 계정으로 로그인하면 위쪽에 **질문 자료 관리**가 보인다. 종류(스터디 녹취·강의 녹취·교재)와 제목을 정해 `.md`·`.txt`·글자가 있는 `.pdf`를 올리면, 브라우저가 장면마다 관련 부분을 골라(`ragBundles`) 서버에 다시 올린다. 장면이나 설명을 고쳐 배포한 뒤에는 이 화면에서 **장면에 다시 엮기**를 누른다(화면이 알려 준다).
  - 자료 읽기: 개발용 계정과 허용 이메일(`private_members`)에 **자료 읽기** 패널이 보인다("화면 배치" 또는 관리 화면의 "읽기"). 허용 이메일은 읽기만 하고 올리기·고치기·지우기는 못 한다. PDF로 올린 교재는 원본을 넘겨 보고, 그 쪽에 나오는 판례 번호를 누르면 해당 장면과 판결문이 열린다. `.md`·`.txt`로 올린 자료는 그 자리에서 고쳐 저장한다. PDF 원본은 10MB 조각(`pdf:<id>:<n>`)으로 KV에 둔다(120MB까지).
  - 한도: KV 무료 요금제는 하루 쓰기 1,000번(00:00 UTC = 한국 시간 오전 9시에 풀림)이다. 자료를 올리거나 다시 엮을 때, 질문 기록을 남길 때 쓴다. 넘으면 화면에 "오늘 서버에 저장할 수 있는 횟수를 다 썼어요"가 나오고 읽기·질문은 계속 된다. 자주 넘으면 Workers Paid(월 5달러)로 올린다.
  - 첫 묶음을 내 컴퓨터의 원천 자료로 넣을 때만: `node tools/build_ask_sources.mjs` → `npx wrangler kv bulk put sources/ask/_bulk.json --namespace-id <id> --remote`. 이어서 `bash sources/ask/put_pdf.sh <id>`로 교재 PDF 조각을 올린다. 장면 묶음을 덮어쓰니, 화면에서 자료를 더 올린 뒤에는 쓰지 않는다.
- 법제처 Open API는 신청할 때 등록한 IP·도메인에서 온 요청만 받는다. Cloudflare는 나가는 IP가 고정돼 있지 않아 실시간 호출이 "사용자 정보 검증에 실패"로 거부될 수 있다. 그래서 판결문을 **미리 받아 저장소에 넣어 둔다**: open.law.go.kr 신청 정보의 "서버장비의 IP주소"에 작업하는 컴퓨터의 공인 IP를 추가한 뒤 `LAW_OC=내아이디 node tools/fetch_cases.mjs`를 돌리면 `assets/cases/*.json`이 생긴다. `/api/case`는 이 파일을 먼저 쓰고, 없을 때만 법제처를 부른다. 장면에 새 판례를 넣으면 이 스크립트를 다시 돌린다(이미 받은 것은 건너뛴다).
- 사용량 한도는 따로 두지 않았다. 비용이 걱정되면 Anthropic Console에서 이 키의 월 한도를 정해 둔다.
- 로컬 시험: `.dev.vars`에 `LAW_OC=…`, `ANTHROPIC_API_KEY=…`를 적고 `npm install && npm run dev`(`http://localhost:8788`). `./start.sh`로 연 화면에서는 `/api`가 없어 안내 문구만 보인다.

## 3. 런칭 전 확인
- [ ] `privacy.html`의 `[시행일]` `[Supabase 리전]` `[운영자 이름]` `[연락 이메일]`을 채운다.
- [ ] 기본 인물 일러스트를 `SEED`의 `img`에 넣는다(256px 정사각형 JPEG base64). 없으면 이름 첫 글자로 보인다.
- [ ] 두 기기에서 같은 이메일로 로그인해 인물이 함께 보이는지 확인한다.
- [ ] 다른 계정으로 로그인해 내 인물이 안 보이는지 확인한다.
- [ ] "계정 삭제" 후 Supabase의 `people`·`prefs`·Storage에서 내 데이터가 사라졌는지 확인한다.
- [ ] 교재 쪽수·판결문 외에 강의·스터디 문장을 길게 옮긴 곳이 없는지 한 번 더 본다.

## 로컬에서 로그인 시험
`config.example.js`를 `config.js`로 복사해 값을 채우고 `./start.sh`로 연다. `config.js`는 git에 올라가지 않는다.
