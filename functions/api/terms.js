// /api/terms — 관리자가 추가한 법률 용어. 읽기는 누구나, 바꾸기는 개발용 계정(admin:emails)만.
// GET                         → {terms:[…], admin}
// POST {op:'add'|'edit', term:{t, find, rule:'gloss'|'effect', group?, legal, misread?, pair?}, from?(고칠 때 원래 용어)}
// POST {op:'del', t}          → {terms}
import { json } from '../../server/law.mjs';
import { accessOf, kvError } from '../../server/sources.mjs';
import { TERMS_KEY, loadCustomTerms, setCustomCache } from '../../server/terms.mjs';
import { cleanCustom, builtIn } from '../../legal-terms.mjs';

const MAX = 300;

export async function onRequestGet({ request, env }) {
  const terms = await loadCustomTerms(env, true);
  const admin = request.headers.get('Authorization') ? (await accessOf(request, env)) === 'admin' : false;
  return json({ terms, admin }, 200, { 'Cache-Control': 'no-store' });
}

export async function onRequestPost({ request, env }) {
  if (!env.ASK_SOURCES) return json({ error: '서버에 용어 저장소가 없어요.' }, 503);
  if ((await accessOf(request, env)) !== 'admin') return json({ error: '관리자 계정만 용어를 고칠 수 있어요.' }, 403);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const list = [...await loadCustomTerms(env, true)];
  if (body.op === 'del') {
    const i = list.findIndex(x => x.t === body.t);
    if (i < 0) return json({ error: '그 용어가 없어요.' }, 404);
    list.splice(i, 1);
  } else if (body.op === 'add' || body.op === 'edit') {
    const x = cleanCustom(body.term);
    if (x.error) return json({ error: x.error }, 400);
    if (builtIn(x.t)) return json({ error: `코드에 있는 용어예요(${x.t}). 코드 용어는 저장소의 legal-terms.mjs에서 고쳐요.` }, 409);
    const from = body.op === 'edit' ? String(body.from || x.t) : null;
    const i = from ? list.findIndex(y => y.t === from) : -1;
    if (body.op === 'edit' && i < 0) return json({ error: '고칠 용어가 없어요.' }, 404);
    if (list.some((y, j) => y.t === x.t && j !== i)) return json({ error: `이미 추가한 용어예요(${x.t}).` }, 409);
    const item = { ...x, at: new Date().toISOString().slice(0, 10) };
    if (i >= 0) list[i] = item; else { if (list.length >= MAX) return json({ error: `용어는 ${MAX}개까지 추가할 수 있어요.` }, 400); list.push(item); }
  } else return json({ error: '알 수 없는 요청이에요.' }, 400);
  try { await env.ASK_SOURCES.put(TERMS_KEY, JSON.stringify(list)); }
  catch (e) { const k = kvError(e); return json({ error: k.error }, k.status); }
  setCustomCache(list);
  return json({ terms: list });
}
