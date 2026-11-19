// GET  /api/card?no=88다카4253 → 저장된 판례 카드(없으면 404). 공개 판결문의 정리라 로그인 없이 읽는다.
// POST /api/card {no, fresh?} → 판례 카드를 만든다(로그인 필요). fresh(다시 만들기)는 개발용 계정만.
// 만든 카드는 KV(ASK_SOURCES)의 card:v1:<사건번호>에 두고 다시 쓴다.
import { json, CASE_NO } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { accessOf, kvError } from '../../server/sources.mjs';
import { loadCustomTerms } from '../../server/terms.mjs';
import { client, structured, verify, slowJson, apiError } from '../../server/nb.mjs';
import { caseChain, docsText, sliceLaw, overlap, summaryParts, CARD_SCHEMA, CARD_SYSTEM } from '../../server/card.mjs';

const KEY = no => `card:v1:${no}`;
const cleanNo = s => String(s || '').replace(/\s+/g, '');

// GET /api/card?list=1 → 엔진이 만든 카드 전체 목록 [{no, one, made}] (KV 목록 읽기는 하루 1,000번 한도라 엣지에 5분 둔다)
async function listCards(env, waitUntil) {
  const key = new Request('https://card-cache.invalid/list-v1');
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const hit = await cache.match(key); if (hit) return hit.json(); }
  const out = []; let cursor;
  do {
    const r = await env.ASK_SOURCES.list({ prefix: 'card:v1:', cursor });
    for (const k of r.keys) out.push({ no: k.name.slice(8), ...(k.metadata || {}) });
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor && out.length < 3000);
  out.sort((a, b) => String(b.made || '').localeCompare(String(a.made || '')));
  if (cache) waitUntil(cache.put(key, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' } })));
  return out;
}

export async function onRequestGet({ request, env, waitUntil }) {
  const u = new URL(request.url);
  if (u.searchParams.get('list')) {
    if (!env.ASK_SOURCES) return json({ cards: [] });
    try { return json({ cards: await listCards(env, waitUntil) }); } catch (e) { return json({ error: '카드 목록을 읽지 못했어요.' }, 500); }
  }
  const no = cleanNo(u.searchParams.get('no'));
  if (!CASE_NO.test(no)) return json({ error: '사건번호 꼴이 아니에요.' }, 400);
  const card = env.ASK_SOURCES && await env.ASK_SOURCES.get(KEY(no), 'json').catch(() => null);
  return card ? json(card) : json({ error: '아직 만든 카드가 없어요.' }, 404);
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  if (!(await requireUser(request, env)).ok) return json({ error: '로그인한 뒤에 만들 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const no = cleanNo(body.no);
  if (!CASE_NO.test(no)) return json({ error: '사건번호 꼴이 아니에요(예: 88다카4253).' }, 400);
  if (!body.fresh && env.ASK_SOURCES) {
    const hit = await env.ASK_SOURCES.get(KEY(no), 'json').catch(() => null);
    if (hit) return json({ ...hit, cached: true });
  }
  if (body.fresh && (await accessOf(request, env)) !== 'admin') return json({ error: '다시 만들기는 개발용 계정만 할 수 있어요.' }, 403);
  const origin = new URL(request.url).origin, ctx = { waitUntil, origin };

  return slowJson(async () => {
    // 작업 기록: 누가(법제처·코드·AI·검사·자료) 무엇을, 시작부터 몇 ms에, 성공했는지(피드백: 도구 호출을 날것으로)
    const t0 = Date.now(), work = [], log = (who, msg, ok = true) => work.push({ who, msg, ms: Date.now() - t0, ok });
    const { top, docs, order } = await caseChain(no, env, ctx, log);
    const all = new Map();
    for (const d of docs) { all.set(`${d.id}-0`, { text: `당사자 칸: ${d.meta.join(' / ')}` }); for (const b of d.blocks) all.set(b.id, b); }
    log('코드', `판결문 ${docs.length}개를 문단 ${docs.reduce((n, d) => n + d.blocks.length, 0)}개로 나눴어요(${docs.map(d => `${d.id} ${d.role}`).join(', ')}).`);

    // 교재 단원(앱 장면에 실린 곳)
    let units = [];
    try { const r = await env.ASSETS.fetch(new Request(`${origin}/assets/case-index.json`)); if (r.ok) units = (await r.json())[no] || []; } catch (e) {}
    if (units.length) log('코드', `교재에서 이 판례가 실린 곳 ${units.length}곳을 찾았어요.`);

    await loadCustomTerms(env);
    const c = client(env), tries = [], t1 = Date.now();
    const card = await structured(c, {
      tries, system: CARD_SYSTEM, note: docsText(docs), effort: 'high', max_tokens: 24000, schema: CARD_SCHEMA,
      user: `사건번호 ${no}의 판례 카드를 만들어 주세요.
<심급>주문(코드가 읽음): ${order.kind || '읽지 못함'}${order.partial ? '(일부)' : ''} — ${order.text || ''}
${docs.map(d => `${d.id}: ${d.role} ${d.court} ${d.date} ${d.no}`).join('\n')}</심급>
<판결요지>${String(top.summary || '').replace(/<br\s*\/?>/g, '\n') || '(법제처에 판결요지가 없어요)'}</판결요지>
<판시사항>${String(top.holding || '').replace(/<br\s*\/?>/g, '\n')}</판시사항>
<교재>${units.map(u => `${u.chapter} · ${u.unit} · ${u.pages} (앱 장면: ${u.title})`).join('\n') || '(없음)'}</교재>`
    });
    log('AI', `${Date.now() - t1}ms · 쟁점 ${card.issues.length}개, 사실 ${card.issues.reduce((n, i) => n + i.facts.length, 0)}개, 사람 ${card.people.length}명으로 카드를 썼어요.${tries.length ? ` (${tries.join(' / ')})` : ''}`);

    // 코드: 사람·선 정리, 법리 자르기, 판결요지와 겹침
    const pid = new Set(card.people.map(p => p.id));
    card.edges = card.edges.filter(e => pid.has(e.a) && pid.has(e.b));
    const sums = summaryParts(top);
    let lawOk = 0, lawN = 0, sumN = 0;
    for (const is of card.issues) for (const l of is.law) {
      const s = sliceLaw(all.get(l.c), l.from, l.to); lawN++; if (s.ok) lawOk++;
      const best = Math.max(0, ...sums.map(x => overlap(s.text, x)));
      Object.assign(l, { text: s.text, ok: s.ok && !!all.get(l.c), summary: Math.round(best * 100) });
      if (best >= 0.8) sumN++;
    }
    log('코드', `법리 ${lawN}개를 판결문에서 잘라 왔어요(자르는 말 확인 ${lawOk}/${lawN}). 판결요지와 같은 문장 ${sumN}개.`);

    // 검사: 사실·결론·놓치는 것·관계선의 문장마다 근거 확인
    const claims = [], at = [];
    const add = (x, where) => { claims.push({ text: x.t || x.label, cites: x.cites }); at.push([x, where]); };
    card.edges.forEach(e => add(e, '관계선'));
    card.issues.forEach((is, i) => { is.facts.forEach(f => add(f, `쟁점 ${i + 1} 사실`)); is.apply.forEach(a => add(a, `쟁점 ${i + 1} 적용`)); add(is.result, `쟁점 ${i + 1} 결론`); if (is.axis && is.axis.stated) add(is.axis, `쟁점 ${i + 1} 보호 축`); });
    add(card.final, '사건의 결론'); card.miss.forEach(m => add(m, '놓치는 것'));
    const t2 = Date.now(), v = await verify(c, { docs, context: [], laws: [] }, claims);
    v.forEach((r, k) => Object.assign(at[k][0], { ok: r.ok, verdict: r.verdict, note: r.note, ...(r.terms ? { terms: r.terms } : {}) }));
    const bad = v.filter(r => !r.ok);
    log('검사', `${Date.now() - t2}ms · 문장 ${v.length}개 중 근거와 맞음 ${v.length - bad.length}개${bad.length ? `, 확인 필요 ${bad.length}개(${[...new Set(bad.map(r => r.verdict))].join(', ')})` : ''}.`);

    const out = {
      no, made: new Date().toISOString(), card, units,
      docs: docs.map(d => ({ id: d.id, role: d.role, court: d.court, date: d.date, no: d.no, name: d.name, meta: d.meta, blocks: d.blocks, ...(d.src ? { src: d.src } : {}) })),
      summary: top.summary || '', order, work,
      stats: { claims: v.length, ok: v.length - bad.length, law: lawN, lawOk, sum: sumN, docs: docs.length }
    };
    // 저장: KV에 쓰고 다시 읽어 같은지 확인한다(목록에 보일 한 줄 요약은 메타데이터로)
    out.stored = false;
    if (env.ASK_SOURCES) {
      const body = JSON.stringify(out);
      try {
        await env.ASK_SOURCES.put(KEY(no), body, { metadata: { one: String(card.one || '').slice(0, 200), made: out.made, issues: card.issues.length } });
        const back = await env.ASK_SOURCES.get(KEY(no));
        out.stored = !!back && JSON.parse(back).made === out.made;
        out.work.push({ who: '코드', msg: out.stored ? '카드를 서버(KV)에 저장하고 다시 읽어 확인했어요. 다음부터는 누구나 바로 볼 수 있어요.' : '카드를 저장했지만 다시 읽어 확인하지 못했어요. 잠시 뒤 새로 고쳐 보세요.' });
      } catch (e) { out.work.push({ who: '코드', msg: kvError(e).status === 429 ? '오늘 서버 저장 한도를 넘어 카드를 저장하지 못했어요(한국 시간 오전 9시에 풀려요).' : '카드를 서버에 저장하지 못했어요.' }); }
    } else out.work.push({ who: '코드', msg: '서버 저장소(KV)가 없어 카드를 저장하지 못했어요.' });
    return out;
  });
}
