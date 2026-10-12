// GET /api/case?no=2016다1045 → 법제처 판결문(판시사항·판결요지·전문)
import { CASE_NO, cachedCase, json } from '../../server/law.mjs';

export async function onRequestGet({ request, env, waitUntil }) {
  const no = (new URL(request.url).searchParams.get('no') || '').trim();
  if (!CASE_NO.test(no)) return json({ error: '사건번호 형식이 아니에요.' }, 400);
  try {
    const data = await cachedCase(no, env, { waitUntil, origin: new URL(request.url).origin });
    if (!data) return json({ error: '법제처에서 이 판결문을 찾지 못했어요.' }, 404);
    return json(data, 200, { 'Cache-Control': 'public, max-age=3600' });
  } catch (e) {
    return json({ error: e.message || '법제처에서 판결문을 가져오지 못했어요.' }, 502);
  }
}
