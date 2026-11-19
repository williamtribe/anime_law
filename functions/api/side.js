// GET  /api/side?no=… → 저장된 승패 구조(없으면 404). 공개 판결문의 정리라 로그인 없이 읽는다.
// GET  /api/side?list=1 → 만든 것 목록 [{no, favored, decisive}]
// POST /api/side {no, fresh?} → 단원 틀(FRAMES)에 판결을 대어 칸마다 판단·유리한 쪽·승패가 갈린 칸을 만든다(로그인, fresh는 개발용 계정만).
// 흐름: 코드(판결문 사슬·주문·상고인 → 유리한 쪽) → AI(sideSystem) → 코드(유리한 쪽 대조) → 검사(검증 에이전트·민감어)
import { json, CASE_NO } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { accessOf, kvError } from '../../server/sources.mjs';
import { loadCustomTerms } from '../../server/terms.mjs';
import { client, structured, verify, slowJson } from '../../server/nb.mjs';
import { caseChain, docsText } from '../../server/card.mjs';
import { FRAMES, SIDE_SCHEMA, sideSystem, appealOf, favoredOf } from '../../server/side.mjs';

const KEY = no => `side:v1:${no}`;
const cleanNo = s => String(s || '').replace(/\s+/g, '');

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  if (u.searchParams.get('list')) {
    if (!env.ASK_SOURCES) return json({ items: [] });
    const out = []; let cursor;
    do { const r = await env.ASK_SOURCES.list({ prefix: 'side:v1:', cursor }); for (const k of r.keys) out.push({ no: k.name.slice(8), ...(k.metadata || {}) }); cursor = r.list_complete ? null : r.cursor; } while (cursor && out.length < 2000);
    return json({ items: out });
  }
  const no = cleanNo(u.searchParams.get('no'));
  if (!CASE_NO.test(no)) return json({ error: '사건번호 꼴이 아니에요.' }, 400);
  const hit = env.ASK_SOURCES && await env.ASK_SOURCES.get(KEY(no), 'json').catch(() => null);
  return hit ? json(hit) : json({ error: '아직 만든 승패 구조가 없어요.' }, 404);
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  if (!(await requireUser(request, env)).ok) return json({ error: '로그인한 뒤에 만들 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const no = cleanNo(body.no);
  if (!CASE_NO.test(no)) return json({ error: '사건번호 꼴이 아니에요.' }, 400);
  const origin = new URL(request.url).origin, ctx = { waitUntil, origin };
  // 단원: 교재 색인에서 이 판례가 실린 단원 중 틀이 있는 것
  let chapter = '';
  try { const r = await env.ASSETS.fetch(new Request(`${origin}/assets/case-index.json`)); if (r.ok) chapter = ((await r.json())[no] || []).map(u => u.chapter).find(c => FRAMES[c]) || ''; } catch (e) {}
  if (!chapter) return json({ error: `아직 틀이 있는 단원은 ${Object.keys(FRAMES).join(', ')}뿐이에요. 이 판례는 그 단원에 실려 있지 않아요.` }, 400);
  if (!body.fresh && env.ASK_SOURCES) {
    const hit = await env.ASK_SOURCES.get(KEY(no), 'json').catch(() => null);
    if (hit) return json({ ...hit, cached: true });
  }
  if (body.fresh && (await accessOf(request, env)) !== 'admin') return json({ error: '다시 만들기는 개발용 계정만 할 수 있어요.' }, 403);

  return slowJson(async () => {
    const t0 = Date.now(), work = [], log = (who, msg, ok = true) => work.push({ who, msg, ms: Date.now() - t0, ok });
    const { top, docs, order } = await caseChain(no, env, ctx, log);
    const appeal = appealOf(docs[0].meta), codeFav = favoredOf(order, appeal);
    log('코드', `당사자 칸: 상고인 ${appeal.appellant || '읽지 못함'}. 주문 ${order.kind || '읽지 못함'} → 대법원 판단이 유리한 쪽: ${codeFav || '정하지 못함'}.`, !!codeFav);

    await loadCustomTerms(env);
    const c = client(env), tries = [], t1 = Date.now();
    const r = await structured(c, {
      tries, system: sideSystem(chapter), note: docsText(docs), effort: 'high', max_tokens: 12000, schema: SIDE_SCHEMA,
      user: `사건번호 ${no}를 "${chapter}" 틀로 정리해 주세요.
<코드가 읽은 것>주문: ${order.kind || '읽지 못함'}${order.partial ? '(일부)' : ''} — ${order.text}
상고인: ${appeal.appellant || '읽지 못함'} (원고: ${appeal.원고 || '-'}, 피고: ${appeal.피고 || '-'})
${docs.map(d => `${d.id}: ${d.role} ${d.court} ${d.date} ${d.no}`).join('\n')}</코드가 읽은 것>
<판결요지>${String(top.summary || '').replace(/<br\s*\/?>/g, '\n')}</판결요지>`
    });
    log('AI', `${Date.now() - t1}ms · 칸 ${r.cells.length}개 중 판단한 칸 ${r.cells.filter(x => x.status !== '판단 안 함').length}개, 갈린 칸: ${r.decisive.req}.${tries.length ? ` (${tries.join(' / ')})` : ''}`);

    // 코드 대조: 틀의 칸이 순서대로 다 있나, 유리한 쪽이 코드 계산과 같나
    const want = FRAMES[chapter].reqs.map(x => x.req), got = r.cells.map(x => x.req);
    const frameOk = want.every((q, i) => got[i] === q);
    log('코드', frameOk ? `틀의 칸 ${want.length}개를 순서대로 모두 채웠어요.` : `틀의 칸이 순서대로 오지 않았어요(받은 것: ${got.join(', ')}).`, frameOk);
    const favOk = !codeFav || codeFav === r.favored;
    log('코드', favOk ? `AI가 쓴 유리한 쪽(${r.favored})이 주문·상고인으로 계산한 쪽과 같아요.` : `AI는 ${r.favored}, 코드는 ${codeFav} — 서로 달라요. 화면에 표시해요.`, favOk);

    const t2 = Date.now(), claims = [], at = [];
    const add = (x, text) => { if (text && (x.cites || []).length) { claims.push({ text, cites: x.cites }); at.push(x); } };
    r.parties.forEach(p => add(p, `${p.seat}: ${p.role}`));
    r.cells.filter(x => x.status !== '판단 안 함' && x.t).forEach(x => add(x, x.t));
    add(r.decisive, r.decisive.t); add(r.outcome, r.outcome.t);
    if (r.axis.stated) add(r.axis, `보호: ${r.axis.protects}, 제한: ${r.axis.limits}, 가치: ${r.axis.value}`);
    const v = await verify(c, { docs, context: [], laws: [] }, claims);
    v.forEach((res, k) => Object.assign(at[k], { ok: res.ok, verdict: res.verdict, note: res.note, ...(res.terms ? { terms: res.terms } : {}) }));
    const bad = v.filter(x => !x.ok).length;
    log('검사', `${Date.now() - t2}ms · 문장 ${v.length}개 중 근거와 맞음 ${v.length - bad}개${bad ? `, 확인 필요 ${bad}개` : ''}.`, !bad);

    const out = { no, chapter, made: new Date().toISOString(), court: top.court, date: top.date, name: top.name || '', order, appeal, codeFav, favOk, frameOk, side: r,
      docs: docs.map(d => ({ id: d.id, role: d.role, court: d.court, date: d.date, no: d.no, meta: d.meta, blocks: d.blocks })), work };
    if (env.ASK_SOURCES) {
      try { await env.ASK_SOURCES.put(KEY(no), JSON.stringify(out), { metadata: { favored: r.favored, decisive: r.decisive.req, chapter } }); out.stored = true; }
      catch (e) { out.work.push({ who: '코드', msg: kvError(e).status === 429 ? '오늘 서버 저장 한도를 넘었어요(한국 시간 오전 9시에 풀려요).' : '서버에 저장하지 못했어요.', ok: false }); }
    }
    return out;
  });
}
