// GET /api/lterm?q=선의&target=lstrm|dlytrm|lstrmRlt|dlytrmRlt|lstrmRltJo — 법제처 법령용어·일상용어 API를 그대로 보여 준다(공개 자료).
// 사전 화면에 붙이기 전에 응답 모양을 확인하려는 것. 하루 엣지 캐시.
import { drf, json } from '../../server/law.mjs';

const TARGETS = new Set(['lstrm', 'dlytrm', 'lstrmRlt', 'dlytrmRlt', 'lstrmRltJo']);
export async function onRequestGet({ request, env, waitUntil }) {
  const u = new URL(request.url);
  const target = u.searchParams.get('target') || 'lstrm';
  const q = (u.searchParams.get('q') || '').trim().slice(0, 30), id = (u.searchParams.get('id') || '').trim().slice(0, 30);
  const svc = u.searchParams.get('svc') === '1';
  if (!TARGETS.has(target) || (!q && !id)) return json({ error: 'target과 q(또는 id)를 주세요.' }, 400);
  if (!env.LAW_OC) return json({ error: '서버에 LAW_OC가 없어요.' }, 503);
  const key = new Request(`https://law-cache.invalid/lterm-v1/${target}/${svc ? 's' : 'q'}/${encodeURIComponent(q || id)}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const hit = await cache.match(key); if (hit) return hit; }
  try {
    const params = { OC: env.LAW_OC, target, type: 'JSON' };
    if (svc) Object.assign(params, id ? { ID: id } : { query: q });
    else Object.assign(params, { query: q || id, display: '20' });
    const d = await drf(svc ? 'lawService.do' : 'lawSearch.do', params, u.origin);
    const res = json({ target, svc, data: d }, 200, { 'Cache-Control': 'public, max-age=86400' });
    if (cache) waitUntil(cache.put(key, res.clone()));
    return res;
  } catch (e) { return json({ error: e.message }, 502); }
}
