// /api/sources — 질문용 학습 자료 관리. 개발용 계정(server/sources.mjs의 isAdmin)만 쓸 수 있다.
// GET            → {admin, docs:[{id,kind,title,chars,pages?,added}], meta}   (개발용 계정이 아니면 {admin:false})
// GET ?id=       → 자료 한 건의 본문
// POST {op:'add', kind, title, text | pages:[{page,text}]} → {doc}
// POST {op:'del', id}
// POST {op:'scenes', items:[{id,text}], meta?} → 장면별 묶음 저장(브라우저가 ragBundles로 만든 것)
import { json } from '../../server/law.mjs';
import { isAdmin } from '../../server/sources.mjs';

const KINDS = ['study', 'lecture', 'book'];
const DOC_ID = /^[a-z0-9-]{1,40}$/, SCENE_ID = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_DOC = 3_000_000, MAX_SCENE = 80_000, MAX_ITEMS = 20;

export async function onRequestGet({ request, env }) {
  if (!(await isAdmin(request, env))) return json({ admin: false });
  const kv = env.ASK_SOURCES, id = new URL(request.url).searchParams.get('id');
  if (id) {
    if (!DOC_ID.test(id)) return json({ error: '자료 id 형식이 아니에요.' }, 400);
    const d = await kv.get('doc:' + id, 'json');
    return d ? json({ ...d, id }) : json({ error: '이 자료를 찾지 못했어요.' }, 404);
  }
  const docs = [];
  let cursor;
  do {
    const r = await kv.list({ prefix: 'doc:', cursor });
    for (const k of r.keys) docs.push({ id: k.name.slice(4), ...(k.metadata || {}) });
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  docs.sort((a, b) => String(a.added).localeCompare(String(b.added)));
  return json({ admin: true, docs, meta: await kv.get('meta', 'json') });
}

export async function onRequestPost({ request, env }) {
  if (!(await isAdmin(request, env))) return json({ error: '개발용 계정만 쓸 수 있어요.' }, 403);
  const kv = env.ASK_SOURCES;
  let b;
  try { b = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }

  if (b.op === 'add') {
    const title = String(b.title || '').trim().slice(0, 60);
    if (!KINDS.includes(b.kind) || !title) return json({ error: '종류와 제목을 확인해 주세요.' }, 400);
    const doc = { kind: b.kind, title };
    if (Array.isArray(b.pages)) {
      doc.pages = b.pages.filter(p => p && Number.isInteger(p.page) && typeof p.text === 'string').map(p => ({ page: p.page, text: p.text }));
      if (!doc.pages.length) return json({ error: '쪽 내용이 비어 있어요.' }, 400);
    } else if (typeof b.text === 'string' && b.text.trim()) doc.text = b.text;
    else return json({ error: '파일 내용이 비어 있어요.' }, 400);
    const chars = doc.pages ? doc.pages.reduce((n, p) => n + p.text.length, 0) : doc.text.length;
    if (chars > MAX_DOC) return json({ error: `한 번에 ${MAX_DOC.toLocaleString()}자까지 올릴 수 있어요. 파일을 나눠 주세요.` }, 413);
    const id = `${b.kind}-${Date.now().toString(36)}`;
    const meta = { kind: b.kind, title, chars, added: new Date().toISOString(), ...(doc.pages ? { pages: doc.pages.length } : {}) };
    await kv.put('doc:' + id, JSON.stringify(doc), { metadata: meta });
    return json({ doc: { id, ...meta } });
  }

  if (b.op === 'del') {
    if (!DOC_ID.test(String(b.id || ''))) return json({ error: '자료 id 형식이 아니에요.' }, 400);
    await kv.delete('doc:' + b.id);
    return json({ ok: true });
  }

  if (b.op === 'scenes') {
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > MAX_ITEMS) return json({ error: `장면은 한 번에 ${MAX_ITEMS}개까지 보낼 수 있어요.` }, 400);
    for (const it of items) if (!it || !SCENE_ID.test(String(it.id || '')) || typeof it.text !== 'string' || it.text.length > MAX_SCENE) return json({ error: '장면 묶음 형식이 잘못됐어요.' }, 400);
    await Promise.all(items.map(it => it.text ? kv.put('scene:' + it.id, it.text) : kv.delete('scene:' + it.id)));
    if (b.meta && typeof b.meta === 'object') {
      const m = b.meta;
      await kv.put('meta', JSON.stringify({ built: String(m.built || ''), hash: String(m.hash || ''), docs: (Array.isArray(m.docs) ? m.docs : []).map(String), scenes: Number(m.scenes) || 0 }));
    }
    return json({ ok: true });
  }
  return json({ error: '알 수 없는 요청이에요.' }, 400);
}
