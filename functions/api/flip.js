// GET  /api/flip?no=2011다109500 → 저장된 지문 묶음(없으면 404). 공개 판결요지에서 만든 것이라 로그인 없이 읽는다.
// POST /api/flip {no, fresh?} → 판결요지 문장마다 O 지문·X 지문(한 곳 뒤집기)을 만든다(로그인 필요, fresh는 개발용 계정만).
// 흐름: 코드(판결요지 문장 나누기) → AI(keep·span·to 고르기) → 코드(flipCheck: 원문 포함·한 곳·함정 짝) → 검사(검증 에이전트: O는 supported, X는 그 밖이어야)
import { json, CASE_NO, cachedCase } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { accessOf, kvError } from '../../server/sources.mjs';
import { client, structured, verify, slowJson } from '../../server/nb.mjs';
import { summaryParts } from '../../server/card.mjs';
import { FLIP_SYSTEM, FLIP_SCHEMA, flipCheck, TRAP_KIND } from '../../server/flip.mjs';

const KEY = no => `flip:v1:${no}`;
const cleanNo = s => String(s || '').replace(/\s+/g, '');
// 판결요지 → 문장(앞의 [1]·가. 번호는 뗀다)
export const sentencesOf = c => summaryParts(c).map(s => s.replace(/^\[\d+\]\s*/, '').replace(/^[가-하]\.\s*/, '').trim()).filter(s => s.length > 15 && !/사례\.?$/.test(s)).slice(0, 8);   // "…한 사례"는 사안 적용이라 지문으로 쓰지 않는다

export async function onRequestGet({ request, env }) {
  const no = cleanNo(new URL(request.url).searchParams.get('no'));
  if (!CASE_NO.test(no)) return json({ error: '사건번호 꼴이 아니에요.' }, 400);
  const hit = env.ASK_SOURCES && await env.ASK_SOURCES.get(KEY(no), 'json').catch(() => null);
  return hit ? json(hit) : json({ error: '아직 만든 지문이 없어요.' }, 404);
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  if (!(await requireUser(request, env)).ok) return json({ error: '로그인한 뒤에 만들 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const no = cleanNo(body.no);
  if (!CASE_NO.test(no)) return json({ error: '사건번호 꼴이 아니에요.' }, 400);
  if (!body.fresh && env.ASK_SOURCES) {
    const hit = await env.ASK_SOURCES.get(KEY(no), 'json').catch(() => null);
    if (hit) return json({ ...hit, cached: true });
  }
  if (body.fresh && (await accessOf(request, env)) !== 'admin') return json({ error: '다시 만들기는 개발용 계정만 할 수 있어요.' }, 403);
  const ctx = { waitUntil, origin: new URL(request.url).origin };

  return slowJson(async () => {
    const t0 = Date.now(), work = [], log = (who, msg, ok = true) => work.push({ who, msg, ms: Date.now() - t0, ok });
    const c0 = await cachedCase(no, env, ctx);
    if (!c0) throw new Error('법제처에서 이 판결문을 찾지 못했어요.');
    const sents = sentencesOf(c0);
    if (!sents.length) throw new Error('이 판결은 법제처에 판결요지가 없어 지문을 만들 수 없어요.');
    log('코드', `판결요지를 문장 ${sents.length}개로 나눴어요.`);
    // 판례 카드가 있으면 보호 축을 함께 준다
    const card = env.ASK_SOURCES ? await env.ASK_SOURCES.get('card:v1:' + no, 'json').catch(() => null) : null;
    const axes = card ? card.card.issues.map(i => i.axis).filter(Boolean) : [];
    if (axes.length) log('자료', `판례 카드의 보호 축 ${axes.length}개를 함께 줬어요.`);

    const c = client(env), tries = [], t1 = Date.now();
    const r = await structured(c, {
      tries, system: FLIP_SYSTEM, effort: 'medium', max_tokens: 8000, schema: FLIP_SCHEMA,
      user: `<판결요지 사건번호="${no}">\n${sents.map((s, i) => `[s${i + 1}] ${s}`).join('\n')}\n</판결요지>\n<보호 축>${axes.map(a => `보호: ${a.protects} / 제한: ${a.limits} / 가치: ${a.value}`).join('\n') || '(없음)'}</보호 축>\nsrc에는 문장 번호(s1…)를 써요.`
    });
    log('AI', `${Date.now() - t1}ms · 지문 후보 ${r.items.length}개를 골랐어요.${tries.length ? ` (${tries.join(' / ')})` : ''}`);

    // 코드 검사
    const items = [], dropped = [];
    for (const it of r.items) {
      const k = Number(String(it.src).replace(/\D/g, '')) - 1, src = sents[k];
      if (!src) { dropped.push({ ...it, why: '없는 문장 번호예요.' }); continue; }
      const ck = flipCheck(src, it);
      if (!ck.ok) { dropped.push({ ...it, why: ck.why }); continue; }
      items.push({ id: `s${k + 1}:${ck.answer}`, s: k + 1, answer: ck.answer, text: ck.text, keep: it.keep, span: ck.answer === 'X' ? it.span : '', to: ck.answer === 'X' ? it.to : '', trap: ck.trap ? TRAP_KIND[ck.trap.kind] || ck.trap.kind : '', why: it.why, axis: it.axis });
    }
    log('코드', `원문 포함·한 곳·함정 짝 검사: 통과 ${items.length}개, 버림 ${dropped.length}개.`, !dropped.length || items.length > 0);

    // 검사: O는 판결요지가 뒷받침(supported)해야, X는 뒷받침하지 않아야(정답이 둘인 문제 막기)
    const t2 = Date.now();
    const docs = [{ id: 's', role: '판결요지', court: c0.court, no, meta: [], blocks: sents.map((t, i) => ({ id: `s${i + 1}`, text: t })) }];
    const v = await verify(c, { docs, context: [] }, items.map(x => ({ text: x.text, cites: [`s${x.s}`] })));
    let bad = 0;
    v.forEach((res, i) => {
      const x = items[i], good = x.answer === 'O' ? res.verdict === 'supported' : res.verdict !== 'supported' && res.verdict !== 'unchecked';
      Object.assign(x, { verdict: res.verdict, ok: good, note: res.note });
      if (!good) bad++;
    });
    log('검사', `${Date.now() - t2}ms · 지문 ${items.length}개 중 정답과 판정이 맞음 ${items.length - bad}개${bad ? `, 어긋남 ${bad}개(문제에서 빼요)` : ''}.`, !bad);

    const out = { no, made: new Date().toISOString(), court: c0.court, date: c0.date, name: c0.name || '', sents, items, dropped, work };
    out.stored = false;
    if (env.ASK_SOURCES) {
      try {
        await env.ASK_SOURCES.put(KEY(no), JSON.stringify(out), { metadata: { n: items.filter(x => x.ok).length, made: out.made } });
        out.stored = true;
      } catch (e) { out.work.push({ who: '코드', msg: kvError(e).status === 429 ? '오늘 서버 저장 한도를 넘었어요(한국 시간 오전 9시에 풀려요).' : '서버에 저장하지 못했어요.', ok: false }); }
    }
    return out;
  });
}
