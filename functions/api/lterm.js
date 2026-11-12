// GET /api/lterm — 법제처 법령용어·일상용어 API(공개 자료)를 읽기 전용으로 보여 준다. 하루 엣지 캐시.
//   ?target=lstrm|dlytrm&q=선의              → 목록(lawSearch.do)
//   ?target=lstrm&seq=5543412                 → 법령용어 본문(lawService.do trmSeqs)
//   ?target=dlytrmRlt|lstrmRlt&mst=2517       → 용어 사이 관계(lawService.do MST)
// 법제처 응답의 상세 링크에는 우리 OC가 들어 있으니 지우고 내보낸다.
import { drf, json } from '../../server/law.mjs';

const LIST = new Set(['lstrm', 'dlytrm']), SVC = new Set(['lstrm', 'dlytrmRlt', 'lstrmRlt', 'lstrmRltJo']);
const hideOc = d => JSON.parse(JSON.stringify(d).replace(/OC=[^&"\\]*/g, 'OC=').replace(/\/DRF\/lawService\.do\?[^"]*/g, m => m.replace(/OC=&?/, '')));

export async function onRequestGet({ request, env, waitUntil }) {
  const u = new URL(request.url), p = u.searchParams;
  const target = p.get('target') || 'lstrm';
  const q = (p.get('q') || '').trim().slice(0, 30), seq = (p.get('seq') || '').replace(/[^0-9,]/g, '').slice(0, 60), mst = (p.get('mst') || '').replace(/\D/g, '').slice(0, 12);
  let path, params;
  if (q && LIST.has(target)) { path = 'lawSearch.do'; params = { target, query: q, display: '100' }; }
  else if (seq && target === 'lstrm') { path = 'lawService.do'; params = { target, trmSeqs: seq }; }
  else if (mst && SVC.has(target)) { path = 'lawService.do'; params = { target, MST: mst }; }
  else return json({ error: 'target과 q·seq·mst 중 하나를 주세요.' }, 400);
  if (!env.LAW_OC) return json({ error: '서버에 LAW_OC가 없어요.' }, 503);
  const key = new Request(`https://law-cache.invalid/lterm-v2/${path}/${encodeURIComponent(JSON.stringify(params))}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const hit = await cache.match(key); if (hit) return hit; }
  try {
    const d = await drf(path, { OC: env.LAW_OC, type: 'JSON', ...params }, u.origin);
    const res = json({ target, data: hideOc(d) }, 200, { 'Cache-Control': 'public, max-age=86400' });
    if (cache) waitUntil(cache.put(key, res.clone()));
    return res;
  } catch (e) { return json({ error: String(e.message || e).replace(/OC=[^&\s]*/g, 'OC=') }, 502); }
}
