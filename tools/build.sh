#!/usr/bin/env bash
# 배포용 dist/를 만든다. 앱 파일만 복사해서 CLAUDE.md·tools·sources 같은 파일은 올라가지 않는다.
# Cloudflare Pages: 빌드 명령 `bash tools/build.sh`, 출력 디렉터리 `dist`
set -euo pipefail
cd "$(dirname "$0")/.."
node tools/check_scenes.js
rm -rf dist && mkdir -p dist/vendor
cp index.html privacy.html shorts.html dist/
cp vendor/supabase-*.js dist/vendor/
cp -r assets dist/
if [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_ANON_KEY:-}" ]; then
  printf 'window.APP_CONFIG={supabaseUrl:%s,supabaseAnonKey:%s};\n' \
    "$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$SUPABASE_URL")" \
    "$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$SUPABASE_ANON_KEY")" > dist/config.js
  echo "config.js: 로그인 기능 켬"
else
  echo 'window.APP_CONFIG=null;' > dist/config.js
  echo "config.js: SUPABASE_URL/SUPABASE_ANON_KEY가 없어 로그인 없이 배포해요"
fi
cat > dist/_headers <<'H'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
H
echo "dist/ 준비 완료"
