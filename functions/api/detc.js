// 헌법재판소 결정(법제처 헌재결정례)
// GET /api/detc?no=2024헌나8 → 결정문 {no, name, court, date, kind, bench, holding, summary, refs, refCases, target, text, url}
// GET /api/detc?q=탄핵        → 결정 목록 {items:[{id, no, date, name}]} (최근 결정부터)
import { DETC_NO, cachedDetc, fetchDetc, searchDetc, json } from '../../server/law.mjs';

export async function onRequestGet({ request, env, waitUntil }) {
  const u = new URL(request.url), no = (u.searchParams.get('no') || '').replace(/\s+/g, ''), q = (u.searchParams.get('q') || '').replace(/\s+/g, ' ').trim();
  try {
    if (no && u.searchParams.get('raw') === 'xml') {   // 같은 결정의 XML·HTML 원문 앞부분(줄바꿈이 살아 있는지 확인)
      if (!DETC_NO.test(no) || !env.LAW_OC) return json({ error: '사건번호나 LAW_OC를 확인해 주세요.' }, 400);
      const hit = (await searchDetc(no, env.LAW_OC, u.origin))[0];
      if (!hit) return json({ error: '찾지 못했어요.' }, 404);
      const out = {};
      for (const type of ['XML', 'HTML']) {
        const r = await fetch(`https://www.law.go.kr/DRF/lawService.do?${new URLSearchParams({ OC: env.LAW_OC, target: 'detc', type, ID: hit.id })}`, { headers: { Referer: u.origin + '/', Origin: u.origin } });
        const t = await r.text(), i = t.indexOf('사건개요');
        out[type] = { len: t.length, head: t.slice(0, 700), around: t.slice(Math.max(0, i - 400), i + 600) };
      }
      return json(out);
    }
    if (no && u.searchParams.has('raw')) {   // 법제처 원문 앞부분(필드마다 600자)
      if (!DETC_NO.test(no) || !env.LAW_OC) return json({ error: '사건번호나 LAW_OC를 확인해 주세요.' }, 400);
      return json(await fetchDetc(no, env.LAW_OC, u.origin, true) || { error: '찾지 못했어요.' });
    }
    if (no) {
      if (!DETC_NO.test(no)) return json({ error: '헌재 사건번호 형식이 아니에요(예: 2024헌나8).' }, 400);
      const d = await cachedDetc(no, env, { waitUntil, origin: u.origin });
      if (!d) return json({ error: '법제처에서 이 결정문을 찾지 못했어요.' }, 404);
      return json(d, 200, { 'Cache-Control': 'public, max-age=3600' });
    }
    if (q.length < 2 || q.length > 60) return json({ error: '사건번호(no)나 두 글자 이상의 낱말(q)을 적어 주세요.' }, 400);
    if (!env.LAW_OC) return json({ error: '서버에 법제처 OC(LAW_OC)가 없어요.' }, 503);
    return json({ items: await searchDetc(q, env.LAW_OC, u.origin) }, 200, { 'Cache-Control': 'public, max-age=3600' });
  } catch (e) {
    return json({ error: e.message || '법제처에서 결정문을 가져오지 못했어요.' }, 502);
  }
}
