// 로컬에서 로그인 기능을 시험하려면 이 파일을 config.js로 복사하고 값을 채운다(config.js는 git에 올리지 않는다).
// 배포에서는 tools/build.sh가 환경 변수 SUPABASE_URL, SUPABASE_ANON_KEY로 config.js를 만든다.
// anon 키는 브라우저에 공개되는 키다. 데이터는 supabase/schema.sql의 RLS 정책이 지킨다.
window.APP_CONFIG = {
  supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
  supabaseAnonKey: 'YOUR-ANON-KEY'
};
