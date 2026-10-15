// GET /api/statutes?no=2016다1045 → 판결문 참조조문의 현행 조문 [{label, law, title, old, text}]
import { CASE_NO, cachedCase, caseStatutes, json } from '../../server/law.mjs';

export async function onRequestGet({ request, env, waitUntil }) {
  const no = (new URL(request.url).searchParams.get('no') || '').trim();
  if (!CASE_NO.test(no)) return json({ error: '사건번호 형식이 아니에요.' }, 400);
  const ctx = { waitUntil, origin: new URL(request.url).origin };
  try {
    const c = await cachedCase(no, env, ctx);
    if (!c) return json({ error: '법제처에서 이 판결문을 찾지 못했어요.' }, 404);
    return json({ no, refs: c.refs || '', items: await caseStatutes(c, env, ctx) }, 200, { 'Cache-Control': 'public, max-age=3600' });
  } catch (e) {
    return json({ error: e.message || '법제처에서 조문을 가져오지 못했어요.' }, 502);
  }
}
