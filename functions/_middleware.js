// AI 수집기·자동화 도구가 페이지를 통째로 가져가는 요청을 막는다.
// 링크 미리보기(카카오톡·페이스북·슬랙 등)와 일반 검색 엔진은 그대로 둔다.
// 목록을 고치면 tools/build.sh의 robots.txt도 함께 고친다.
const AI_BOTS = /GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-User|Claude-SearchBot|Claude-Web|anthropic-ai|CCBot|PerplexityBot|Perplexity-User|Bytespider|Amazonbot|meta-externalagent|meta-externalfetcher|FacebookBot|cohere-ai|cohere-training-data-crawler|Diffbot|ImagesiftBot|Omgili|YouBot|DuckAssistBot|MistralAI-User|Timpibot|AI2Bot|PetalBot|Kangaroo Bot|Google-CloudVertexBot|GoogleOther|Gemini-Deep-Research|NovaAct|Devin|Manus|Firecrawl|Crawl4AI|Jina|Scrapy|v0bot|bolt\.new|Lovable|Replit/i;
const TOOLS = /^(curl|Wget|python-requests|python-httpx|Python-urllib|aiohttp|node-fetch|node|undici|axios|got|Go-http-client|okhttp|Java|libwww-perl|HTTPie|Bun|Deno)\b|HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium/i;

export async function onRequest({ request, next }) {
  const ua = request.headers.get('User-Agent') || '';
  if (AI_BOTS.test(ua) || TOOLS.test(ua)) {
    return new Response('이 사이트는 자동 수집을 허용하지 않아요.\n', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noai, noimageai', 'Cache-Control': 'no-store' },
    });
  }
  return next();
}
