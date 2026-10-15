// GET /api/search?q=채권자대위 일신전속 | 2016다1045 → 대법원 판례 목록 [{no, court, date, name}]
import { searchCases, json } from '../../server/law.mjs';

export async function onRequestGet({ request, env, waitUntil }) {
  const q = (new URL(request.url).searchParams.get('q') || '').replace(/\s+/g, ' ').trim();
  if (q.length < 2 || q.length > 60) return json({ error: '두 글자 이상, 60자까지 적어 주세요.' }, 400);
  if (!env.LAW_OC) return json({ error: '서버에 법제처 OC(LAW_OC)가 없어요.' }, 503);
  const key = new Request(`https://search-cache.invalid/v1/${encodeURIComponent(q)}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const hit = await cache.match(key); if (hit) return json(await hit.json(), 200, { 'Cache-Control': 'public, max-age=3600' }); }
  try {
    const items = await searchCases(q, env.LAW_OC, new URL(request.url).origin);
    if (cache && items.length) waitUntil(cache.put(key, new Response(JSON.stringify({ items }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } })));
    return json({ items }, 200, { 'Cache-Control': 'public, max-age=3600' });
  } catch (e) {
    return json({ error: e.message || '법제처에서 판례를 찾지 못했어요.' }, 502);
  }
}
