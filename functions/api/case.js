// GET /api/case?no=2016다1045 → 법제처 판결문(판시사항·판결요지·전문)
// 하급심 번호가 여러 법원에 있으면 409 {error, courts}. court=안산 처럼 법원명 일부로 고른다.
import { CASE_NO, AmbiguousCase, cachedCase, json } from '../../server/law.mjs';

export async function onRequestGet({ request, env, waitUntil }) {
  const sp = new URL(request.url).searchParams, no = (sp.get('no') || '').trim(), court = (sp.get('court') || '').trim().slice(0, 20);
  if (!CASE_NO.test(no)) return json({ error: '사건번호 형식이 아니에요.' }, 400);
  try {
    const data = await cachedCase(no, env, { waitUntil, origin: new URL(request.url).origin }, court);
    if (!data) return json({ error: '법제처에서 이 판결문을 찾지 못했어요.' }, 404);
    return json(data, 200, { 'Cache-Control': 'public, max-age=3600' });
  } catch (e) {
    if (e instanceof AmbiguousCase) return json({ error: e.message, courts: e.courts }, 409);
    return json({ error: e.message || '법제처에서 판결문을 가져오지 못했어요.' }, 502);
  }
}
