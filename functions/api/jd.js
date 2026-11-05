// GET /api/jd?set=jodusun → 판결문 학습 묶음(여러 심급 판결문을 문단으로 나눈 것). 로그인한 사용자만.
import { json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { loadSet } from '../../server/jd.mjs';

export async function onRequestGet({ request, env }) {
  const auth = await requireUser(request, env);
  if (!auth.ok) return json({ error: '로그인하면 판결문 원문을 읽을 수 있어요.' }, 401);
  const set = await loadSet(env, new URL(request.url).searchParams.get('set'));
  if (!set) return json({ error: '이 사건 묶음을 찾지 못했어요.' }, 404);
  return json(set, 200, { 'Cache-Control': 'private, max-age=600' });
}
