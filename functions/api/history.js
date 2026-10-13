// /api/history — 로그인한 사용자 본인의 질문 기록.
// GET          → {items:[{no, scene, n, last, q}]}   (판례별, 최근 것부터. q는 마지막 질문 앞부분)
// GET ?no=     → {no, scene, turns:[{q, a, t}]}
// DELETE ?no=  → 그 판례의 기록 지우기, DELETE → 내 기록 모두 지우기(계정 삭제 때도 부른다)
import { CASE_NO, json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { chatKey, uidOf } from '../../server/history.mjs';
import { kvError } from '../../server/sources.mjs';

async function mine(request, env) {
  if (!env.ASK_SOURCES) return null;
  const auth = await requireUser(request, env);
  return auth.ok ? uidOf(auth) : null;
}
async function keysOf(kv, uid) {
  const out = [];
  let cursor;
  do {
    const r = await kv.list({ prefix: chatKey(uid, ''), cursor });
    out.push(...r.keys);
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out;
}

export async function onRequestGet({ request, env }) {
  const uid = await mine(request, env);
  if (!uid) return json({ error: '로그인한 뒤에 볼 수 있어요.' }, 401);
  const kv = env.ASK_SOURCES, no = new URL(request.url).searchParams.get('no');
  if (no) {
    if (!CASE_NO.test(no)) return json({ error: '사건번호 형식이 아니에요.' }, 400);
    return json((await kv.get(chatKey(uid, no), 'json')) || { no, turns: [] });
  }
  const items = (await keysOf(kv, uid)).map(k => k.metadata).filter(Boolean).sort((a, b) => String(b.last).localeCompare(String(a.last)));
  return json({ items });
}

export async function onRequestDelete(ctx) {
  try { return await del(ctx); } catch (e) { const k = kvError(e); return json({ error: k.error }, k.status); }
}
async function del({ request, env }) {
  const uid = await mine(request, env);
  if (!uid) return json({ error: '로그인한 뒤에 지울 수 있어요.' }, 401);
  const kv = env.ASK_SOURCES, no = new URL(request.url).searchParams.get('no');
  if (no) {
    if (!CASE_NO.test(no)) return json({ error: '사건번호 형식이 아니에요.' }, 400);
    await kv.delete(chatKey(uid, no));
  } else {
    const keys = await keysOf(kv, uid);
    for (let i = 0; i < keys.length; i += 40) await Promise.all(keys.slice(i, i + 40).map(k => kv.delete(k.name)));
  }
  return json({ ok: true });
}
