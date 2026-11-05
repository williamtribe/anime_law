// GET /api/law?refs=형법 제301조, 제10조 제2항&at=20081211 → 조문마다 그날 시행 중이던 글과 현행 글
// {at, items:[{label, law, title, then, thenFrom, now, changed}]}
import { statutesThenNow, json } from '../../server/law.mjs';

export async function onRequestGet({ request, env, waitUntil }) {
  const u = new URL(request.url), refs = (u.searchParams.get('refs') || '').trim().slice(0, 400), at = (u.searchParams.get('at') || '').trim();
  if (!refs) return json({ error: '조문(refs)을 적어 주세요. 예: 형법 제301조, 제10조' }, 400);
  if (!/^\d{8}$/.test(at)) return json({ error: '날짜(at)는 20081211처럼 8자리로 적어 주세요.' }, 400);
  if (!env.LAW_OC) return json({ error: '서버에 법제처 OC(LAW_OC)가 없어요.' }, 503);
  try {
    const items = await statutesThenNow(refs, at, env, { waitUntil, origin: u.origin });
    // 일부 조문이 비었으면(법제처 일시 오류) 캐시하지 않아 다음에 다시 받게 한다
    return json({ at, items }, 200, { 'Cache-Control': items.complete ? 'public, max-age=3600' : 'no-store' });
  } catch (e) {
    return json({ error: e.message || '법제처에서 조문을 가져오지 못했어요.' }, 502);
  }
}
