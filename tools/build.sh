#!/usr/bin/env bash
# 배포용 dist/를 만든다. 앱 파일만 복사해서 CLAUDE.md·tools·sources 같은 파일은 올라가지 않는다.
# Cloudflare Pages: 빌드 명령 `bash tools/build.sh`, 출력 디렉터리 `dist`
set -euo pipefail
cd "$(dirname "$0")/.."
node tools/check_scenes.js
node tools/case_index.js   # 사건번호 → 교재 단원·앱 장면(판례 카드가 쓴다)
node tools/engine_doc.mjs  # 엔진 속 화면(engine.html)의 프롬프트·규칙을 서버 상수에서 뽑는다
rm -rf dist && mkdir -p dist/vendor
cp index.html privacy.html shorts.html judgment.html notebook.html terms.html cards.html engine.html drill.html jd-core.mjs legal-terms.mjs dist/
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
  X-Robots-Tag: noai, noimageai
H
# AI 수집기는 robots.txt로 거절하고, 무시하는 봇은 functions/_middleware.js가 403으로 막는다.
{
  for b in GPTBot ChatGPT-User OAI-SearchBot ClaudeBot Claude-User Claude-SearchBot Claude-Web anthropic-ai \
    CCBot PerplexityBot Perplexity-User Bytespider Amazonbot meta-externalagent meta-externalfetcher FacebookBot \
    cohere-ai cohere-training-data-crawler Diffbot ImagesiftBot omgili omgilibot YouBot DuckAssistBot \
    MistralAI-User Timpibot AI2Bot PetalBot Google-Extended Applebot-Extended Google-CloudVertexBot GoogleOther; do
    echo "User-agent: $b"
  done
  printf 'Disallow: /\n\nUser-agent: *\nDisallow: /api/\n'
} > dist/robots.txt
# 미들웨어는 페이지와 /api에만 돌린다(그림·소리 같은 정적 파일은 Functions 호출 수를 쓰지 않게).
cat > dist/_routes.json <<'R'
{"version":1,"include":["/*"],"exclude":["/assets/*","/vendor/*","/config.js","/robots.txt"]}
R
echo "dist/ 준비 완료"
