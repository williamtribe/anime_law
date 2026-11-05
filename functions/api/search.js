// GET /api/search?q=채권자대위 일신전속 | 2016다1045 → 대법원 판례 목록 [{no, court, date, name}]
// GET /api/search?q=2016다1045&mode=cite → 이 사건번호를 본문에 적은 판결(모든 법원, 공개 판례만)
import { CASE_NO, searchCases, json } from '../../server/law.mjs';

export async function onRequestGet({ request, env, waitUntil }) {
  const sp = new URL(request.url).searchParams, q = (sp.get('q') || '').replace(/\s+/g, ' ').trim(), cite = sp.get('mode') === 'cite';
  if (cite && !CASE_NO.test(q)) return json({ error: '인용 판결은 사건번호로만 찾을 수 있어요.' }, 400);
  if (q.length < 2 || q.length > 60) return json({ error: '두 글자 이상, 60자까지 적어 주세요.' }, 400);
  if (!env.LAW_OC) return json({ error: '서버에 법제처 OC(LAW_OC)가 없어요.' }, 503);
  const key = new Request(`https://search-cache.invalid/v3/${cite ? 'cite/' : ''}${encodeURIComponent(q)}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const hit = await cache.match(key); if (hit) return json(await hit.json(), 200, { 'Cache-Control': 'public, max-age=3600' }); }
  try {
    const opts = { cite };
    const items = await searchCases(q, env.LAW_OC, new URL(request.url).origin, opts);
    const body = opts.checked ? { items, checked: opts.checked } : { items };   // cite: 본문 검색 후보 수와 본문에서 번호를 확인한 수
    if (cache && items.length) waitUntil(cache.put(key, new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } })));
    return json(body, 200, { 'Cache-Control': 'public, max-age=3600' });
  } catch (e) {
    return json({ error: e.message || '법제처에서 판례를 찾지 못했어요.' }, 502);
  }
}
