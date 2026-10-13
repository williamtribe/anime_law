// /api/sources — 질문용 학습 자료. 읽기(GET)는 개발용 계정과 허용 이메일(private_members), 바꾸기(POST)는 개발용 계정만(server/sources.mjs의 accessOf).
// GET            → {admin, read, docs:[{id,kind,title,chars,pages?,added}], meta}   (권한이 없으면 {admin:false})
// GET ?id=       → 자료 한 건의 본문
// POST {op:'add', kind, title, text | pages:[{page,text}]} → {doc}
// POST {op:'del', id}
// POST {op:'edit', id, title?, text?}       → 제목 바꾸기, 글 자료 본문 고치기
// POST ?pdf=<id>&part=<n> (본문: PDF 조각)   → 원본 PDF 조각 저장, POST {op:'pdf', id, parts, size}로 마무리
// GET  ?pdf=<id>&part=<n>                   → 원본 PDF 조각
// POST {op:'scenes', items:[{id,text}], meta?} → 장면별 묶음 저장(브라우저가 ragBundles로 만든 것)
import { json } from '../../server/law.mjs';
import { accessOf, isAdmin, kvError } from '../../server/sources.mjs';

const KINDS = ['study', 'lecture', 'book'];
const DOC_ID = /^[a-z0-9-]{1,40}$/, SCENE_ID = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_DOC = 3_000_000, MAX_SCENE = 80_000, MAX_ITEMS = 20;
const MAX_PART = 12 * 1024 * 1024, MAX_PARTS = 12;   // PDF는 10MB 조각으로 온다(KV 값 하나는 25MB까지)
const partKey = (id, n) => `pdf:${id}:${n}`;
function pdfPart(url) {
  const id = url.searchParams.get('pdf'), n = Number(url.searchParams.get('part'));
  return id && DOC_ID.test(id) && Number.isInteger(n) && n >= 0 && n < MAX_PARTS ? { id, n } : null;
}

export async function onRequestGet({ request, env }) {
  const access = await accessOf(request, env);
  if (!access) return json({ admin: false });
  const kv = env.ASK_SOURCES, url = new URL(request.url), id = url.searchParams.get('id');
  if (url.searchParams.has('pdf')) {
    const p = pdfPart(url);
    if (!p) return json({ error: 'PDF 조각 주소가 잘못됐어요.' }, 400);
    const buf = await kv.get(partKey(p.id, p.n), 'arrayBuffer');
    if (!buf) return json({ error: '이 PDF 조각을 찾지 못했어요.' }, 404);
    return new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } });
  }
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
  return json({ admin: access === 'admin', read: true, docs, meta: await kv.get('meta', 'json') });
}

export async function onRequestPost(ctx) {
  try { return await post(ctx); } catch (e) { const k = kvError(e); return json({ error: k.error }, k.status); }
}
async function post({ request, env }) {
  if (!(await isAdmin(request, env))) return json({ error: '개발용 계정만 쓸 수 있어요.' }, 403);
  const kv = env.ASK_SOURCES, url = new URL(request.url);
  if (url.searchParams.has('pdf')) {
    const p = pdfPart(url);
    if (!p) return json({ error: 'PDF 조각 주소가 잘못됐어요.' }, 400);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > MAX_PART) return json({ error: 'PDF 조각 크기가 맞지 않아요.' }, 413);
    await kv.put(partKey(p.id, p.n), buf);
    return json({ ok: true });
  }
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
    const old = await kv.getWithMetadata('doc:' + b.id, 'json');
    // 올리다 만 자료는 조각 수가 기록되지 않았으니, 남아 있는 조각을 찾아서 지운다.
    const parts = (await kv.list({ prefix: `pdf:${b.id}:` })).keys.map(k => k.name);
    await Promise.all([kv.delete('doc:' + b.id), ...parts.map(k => kv.delete(k))]);
    return json({ ok: true });
  }

  if (b.op === 'edit' || b.op === 'pdf') {
    if (!DOC_ID.test(String(b.id || ''))) return json({ error: '자료 id 형식이 아니에요.' }, 400);
    const old = await kv.getWithMetadata('doc:' + b.id, 'json');
    if (!old.value) return json({ error: '이 자료를 찾지 못했어요.' }, 404);
    const doc = old.value, meta = { ...(old.metadata || {}) };
    if (b.op === 'edit') {
      if (b.title == null && b.text == null) return json({ error: '바꿀 내용이 없어요.' }, 400);
      if (b.title != null) {
        const title = String(b.title).trim().slice(0, 60);
        if (!title) return json({ error: '제목이 비어 있어요.' }, 400);
        doc.title = title; meta.title = title;
      }
      if (b.text != null) {
        if (doc.pages) return json({ error: 'PDF로 올린 자료는 여기서 고칠 수 없어요.' }, 400);
        if (typeof b.text !== 'string' || !b.text.trim()) return json({ error: '내용이 비어 있어요.' }, 400);
        if (b.text.length > MAX_DOC) return json({ error: `${MAX_DOC.toLocaleString()}자까지 저장할 수 있어요.` }, 413);
        doc.text = b.text; meta.chars = b.text.length;
      }
      meta.edited = new Date().toISOString();
    } else {
      const parts = Number(b.parts);
      if (!doc.pages || !Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) return json({ error: 'PDF 조각 수가 맞지 않아요.' }, 400);
      doc.pdf = { parts, size: Number(b.size) || 0 }; meta.pdf = parts;
    }
    await kv.put('doc:' + b.id, JSON.stringify(doc), { metadata: meta });
    return json({ doc: { id: b.id, ...meta } });
  }

  if (b.op === 'scenes') {
    const items = Array.isArray(b.items) ? b.items : [];
    const hasMeta = b.meta && typeof b.meta === 'object';
    if ((!items.length && !hasMeta) || items.length > MAX_ITEMS) return json({ error: `장면은 한 번에 ${MAX_ITEMS}개까지 보낼 수 있어요.` }, 400);
    for (const it of items) if (!it || !SCENE_ID.test(String(it.id || '')) || typeof it.text !== 'string' || it.text.length > MAX_SCENE) return json({ error: '장면 묶음 형식이 잘못됐어요.' }, 400);
    await Promise.all(items.map(it => it.text ? kv.put('scene:' + it.id, it.text) : kv.delete('scene:' + it.id)));
    if (hasMeta) {
      const m = b.meta, sh = {};
      // sh: 장면별 묶음의 해시. 다음에 엮을 때 바뀐 장면만 올리려고 둔다(KV 쓰기 한도를 아낀다).
      if (m.sh && typeof m.sh === 'object') for (const [k, v] of Object.entries(m.sh).slice(0, 500)) if (SCENE_ID.test(k) && /^[0-9a-f]{8}$/.test(String(v))) sh[k] = v;
      await kv.put('meta', JSON.stringify({ built: String(m.built || ''), hash: String(m.hash || ''), docs: (Array.isArray(m.docs) ? m.docs : []).map(String), scenes: Number(m.scenes) || 0, sh }));
    }
    return json({ ok: true });
  }
  return json({ error: '알 수 없는 요청이에요.' }, 400);
}
