// 판결문 노트의 AI 부품: 노트(브라우저에 있는 판결문 묶음)를 받아 Claude에게 주고, 검증 에이전트로 근거를 검사한다.
// 노트의 판결문은 사용자가 올린 것이라 서버에 저장하지 않는다(요청마다 받아 쓰고 버린다).
import { claudeClient, causeOf } from './key.mjs';
import Anthropic from '@anthropic-ai/sdk';
import { statutesThenNow } from './law.mjs';
import { termCheck } from '../legal-terms.mjs';

export const MODEL = 'claude-opus-5-5';
const MAX_DOCS = 8, MAX_CHARS = 160000;
const KINDS = new Set(['h', 'p', 'li', 'src', 'sign']);

// 브라우저가 보낸 노트를 꼴과 크기만 검사해 다듬는다
export function cleanNote(body) {
  const docs = (Array.isArray(body && body.docs) ? body.docs : []).slice(0, MAX_DOCS).map(d => ({
    id: String(d.id || '').slice(0, 8), court: String(d.court || '').slice(0, 40), date: String(d.date || '').slice(0, 20),
    no: String(d.no || '').slice(0, 40), crimes: String(d.crimes || '').slice(0, 120), role: String(d.role || '').slice(0, 30),
    meta: (Array.isArray(d.meta) ? d.meta : []).slice(0, 30).map(x => String(x).slice(0, 200)),
    blocks: (Array.isArray(d.blocks) ? d.blocks : []).slice(0, 400).filter(b => b && /^d\d{1,2}-\d{1,4}$/.test(b.id) && KINDS.has(b.kind)).map(b => ({ id: b.id, kind: b.kind, text: String(b.text || '').slice(0, 4000), sens: !!b.sens }))
  })).filter(d => /^d\d{1,2}$/.test(d.id) && d.blocks.length);
  let total = 0;
  for (const d of docs) for (const b of d.blocks) { total += b.text.length; if (total > MAX_CHARS) b.text = ''; }
  const context = (Array.isArray(body && body.context) ? body.context : []).slice(0, 20).map(c => ({ id: String(c.id || '').slice(0, 6), text: String(c.text || '').slice(0, 400), src: String(c.src || '').slice(0, 120), url: String(c.url || '').slice(0, 300) })).filter(c => /^c\d{1,2}$/.test(c.id));
  for (const c of context) Object.assign(c, { quote: String((body.context.find(x => x && x.id === c.id) || {}).quote || '').slice(0, 600), quoteOk: (body.context.find(x => x && x.id === c.id) || {}).quoteOk === true });
  // 조문: 브라우저가 판결문에서 찾은 조문 이름과 기준일(가장 이른 선고일). 글은 서버가 법제처에서 가져온다(noteLaws).
  const lawsAt = /^\d{8}$/.test(String(body && body.lawsAt || '')) ? String(body.lawsAt) : '';
  const lawLabels = (Array.isArray(body && body.laws) ? body.laws : []).map(x => String(x).replace(/\s+/g, ' ').trim()).filter(x => /^[가-힣·\s]{1,60} 제\d{1,4}조(의\d{1,3})?$/.test(x)).slice(0, 10);
  return { docs, context, lawLabels, lawsAt, laws: [] };
}

// 노트의 조문을 법제처에서 가져와 [s1]처럼 번호를 붙인다(가져오지 못한 조문은 뺀다)
export async function noteLaws(note, env, ctx) {
  if (!note.lawLabels.length || !note.lawsAt || !env.LAW_OC) return note;
  try {
    const items = await statutesThenNow(note.lawLabels.join(', '), note.lawsAt, env, ctx, 10);   // 바깥 요청 50번 한도 때문에 10개까지
    note.laws = items.filter(x => x.then || x.now).map((x, i) => ({ id: 's' + (i + 1), label: x.label, title: x.title || '', then: x.then || (x.thenMissing ? '(그날에는 시행되지 않던 조문이에요)' : '(가져오지 못했어요)'), thenFrom: x.thenFrom || '', now: x.now || '(가져오지 못했어요)', changed: !!x.changed }));
  } catch (e) {}
  return note;
}

// Claude에게 줄 노트 글. 문단마다 번호, 판결문 밖 자료와 조문은 따로.
export function noteText({ docs, context, laws = [], lawsAt = '' }) {
  return docs.map(d => `<판결 id="${d.id}" 자리="${d.role}" 법원="${d.court}" 선고일="${d.date}" 사건번호="${d.no}" 사건명="${d.crimes}">
[${d.id}-0] (당사자 칸: 누가 항소·상고했는지 여기 적혀 있어요) ${d.meta.join(' / ')}
${d.blocks.filter(b => b.text).map(b => `[${b.id}] ${b.text}`).join('\n')}
</판결>`).join('\n\n') + (context.length ? `\n\n<판결문_밖_자료 주의="판결문이 아니에요. 원문 인용이 '확인됨'인 것만 서버가 기사 원문에서 확인한 문장이에요">\n${context.map(c => `[${c.id}] ${c.text}${c.quote ? `\n  원문 인용(${c.quoteOk ? '확인됨' : '확인 안 됨'}): "${c.quote}"` : ''} (출처: ${c.src} ${c.url})`).join('\n')}\n</판결문_밖_자료>` : '')
    + (laws.length ? `\n\n<조문 기준일="${lawsAt}" 설명="판결 당시(기준일) 시행 중이던 글과 현행 글">\n${laws.map(l => `[${l.id}] ${l.label}${l.title ? `(${l.title})` : ''}\n  당시${l.thenFrom ? `(${l.thenFrom} 시행본)` : ''}: ${l.then}\n  현행: ${l.now}${l.changed ? '\n  ※ 당시와 현행이 달라요' : ''}`).join('\n')}\n</조문>` : '');
}

export const RULES = `- 근거는 판결문 문단 번호([d1-20]), 판결문 밖 자료 번호([c1]), 조문 번호([s1])로만 단다. 실제로 있는 번호만 쓴다.
- 판결문이 직접 적지 않은 내용(예: 법정형, 감경한 형의 범위)은 조문([s1])으로 설명해도 된다. 그때는 "판결문에는 없지만 당시 조문에 따르면"이라고 밝히고, 판결 당시 조문과 현행 조문을 섞지 않는다.
- 판결문 밖 자료는 원문 인용이 '확인됨'인 것을 먼저 쓴다. '확인 안 됨'인 것을 쓰면 "보도에 따르면(원문 미확인)"이라고 밝힌다.
- 판결문에도 자료에도 없는 것은 "확인되지 않아요"라고 한다. 짐작으로 채우지 않는다.
- "왜 이런 결과가 나왔나"를 물으면 판단 내용만이 아니라 절차도 짚는다: 누가 항소·상고했는지(당사자 칸 [d2-0]의 항소인·상고인), 무엇이 다퉈졌고 무엇이 다퉈지지 않았는지, 그 절차 때문에 위 심급이 무엇을 바꿀 수 없었는지(조문이 있으면 [s1]로).
- 판결문이 어떤 쟁점을 따로 판단하지 않고 적용만 했다면 "판결문에는 이 점을 다툰 주장과 판단이 적혀 있지 않아요"라고 그 판결의 해당 문단을 근거로 말해도 된다. 다만 "그래서 아무도 다투지 않았다"고 단정하지는 않는다(판결문은 다툼을 모두 적지 않는다).
- 형사 판결과 민사 판결, 1심과 2심의 판단을 섞지 않고 어느 판결의 판단인지 밝힌다.
- 범행 수법, 피해 부위와 정도, 피해자 신상은 판결문에 있어도 다시 쓰지 않는다. 사람은 역할(피고인, 원고, 피해자)로 부른다.
- 법률 상담이 아니라 판결문을 이해하도록 돕는다.
- 한국어 해요체로 쓴다.`;

export const client = env => claudeClient(env);

// Claude가 돌려준 오류 문구(400 등의 이유)
export const errDetail = e => (e && e.error && e.error.error && e.error.error.message) || (e && e.message) || '';
const lastJson = text => {
  const m = [...text.matchAll(/```json\s*([\s\S]*?)```/g)].pop();
  return JSON.parse(m ? m[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
};

// 구조화 출력. 노트 글은 캐시한다(같은 노트로 여러 번 물으면 싸고 빠르다).
// 요청이 400으로 거절되면 ① 대체 모델 기능(fallbacks) 없이 ② 구조화 출력 없이(JSON을 글로 쓰게 하고 읽기) 차례로 다시 시도한다.
// 시도마다 실패 이유는 tries에 남겨 화면의 작업 기록에 보여 준다.
export async function structured(c, { system, note, user, schema, effort = 'medium', max_tokens = 16000, messages, tries = [] }) {
  const sys = [{ type: 'text', text: system }, ...(note ? [{ type: 'text', text: note, cache_control: { type: 'ephemeral' } }] : [])];
  const msgs = messages || [{ role: 'user', content: user }];
  const read = msg => {
    if (msg.stop_reason === 'refusal') throw new Error('이 요청에는 답할 수 없어요.');
    if (msg.stop_reason === 'max_tokens') throw new Error('답이 길어져 끊겼어요. 다시 해 주세요.');
    return msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  };
  const attempts = [
    ['구조화 출력 + 대체 모델', () => c.beta.messages.stream({ model: MODEL, max_tokens, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort, format: { type: 'json_schema', schema } }, system: sys, messages: msgs }).finalMessage().then(m => JSON.parse(read(m)))],
    ['구조화 출력', () => c.messages.stream({ model: MODEL, max_tokens, output_config: { effort, format: { type: 'json_schema', schema } }, system: sys, messages: msgs }).finalMessage().then(m => JSON.parse(read(m)))],
    ['JSON 글', () => c.messages.stream({ model: MODEL, max_tokens, output_config: { effort }, system: [...sys, { type: 'text', text: `답은 아래 JSON 스키마에 맞는 JSON 하나만 \`\`\`json 블록으로 써요.\n${JSON.stringify(schema)}` }], messages: msgs }).finalMessage().then(m => lastJson(read(m)))]
  ];
  let last;
  for (const [name, run] of attempts) {
    try { const r = await run(); if (tries.length) tries.push(`${name}: 성공`); return r; }
    catch (e) {
      last = e;
      const status = e && e.status;
      tries.push(`${name}: ${status ? `오류 ${status} ` : ''}${errDetail(e).slice(0, 200)}`);
      if (status !== 400 && !(e instanceof SyntaxError)) throw e;   // 400(요청 꼴 문제)과 JSON 읽기 실패만 다음 방법으로
    }
  }
  throw last;
}

export const VERIFY_SYSTEM = `판결문 학습 앱의 검증 에이전트예요. 문장마다 붙은 근거(판결문 문단이나 자료)만 보고, 그 근거가 문장을 뒷받침하는지 판정해요.
- supported: 근거에 그 내용이 있다(바꿔 말한 것은 괜찮다).
- partial: 일부만 있거나, 근거보다 넓게·세게 말했다.
- unsupported: 근거에 없거나 근거와 다르다. 다른 판결(1심과 2심, 형사와 민사)의 판단을 섞은 것도 여기다.
- 판결문에 어떤 주장·판단이 없다는 문장은, 근거로 든 문단(법령의 적용, 항소이유의 요지 등)에 정말 그것이 없으면 supported다.
- 판결문 밖 자료가 "원문에서 확인된 인용 없음"이면, 요약만으로는 supported가 될 수 없고 partial까지만 준다.
- "한다/할 수 있다"(필요적/임의적), "이상/초과", "추정/본다", "무효/취소"처럼 법률 효과를 정하는 말이 근거와 다르면 나머지가 맞아도 unsupported예요.
note에는 판정 이유를 한 줄로 해요체로 써요.`;

const obj = (props, req = Object.keys(props)) => ({ type: 'object', additionalProperties: false, required: req, properties: props });
const VERIFY_SCHEMA = obj({ results: { type: 'array', items: obj({ i: { type: 'integer' }, verdict: { type: 'string', enum: ['supported', 'partial', 'unsupported'] }, note: { type: 'string' } }) } });

// 검증 에이전트: 문장(claim)마다 ① 코드 — 근거 번호가 있는가, 실제로 있는 번호인가 ② LLM — 그 근거가 이 문장을 뒷받침하는가
// claims: [{text, cites:[id]}] → 같은 배열에 {ok, verdict, note}를 붙여 돌려준다.
export async function verify(c, note, claims) {
  const blocks = new Map(), ctx = new Map();
  for (const d of note.docs) {
    blocks.set(`${d.id}-0`, { text: `당사자 칸: ${d.meta.join(' / ')}`, where: `${d.role || d.id} ${d.court} ${d.no}` });
    for (const b of d.blocks) blocks.set(b.id, { text: b.text, where: `${d.role || d.id} ${d.court} ${d.no}` });
  }
  // 기사는 서버가 원문에서 확인한 인용문을 근거로 쓴다(Claude가 쓴 요약은 근거가 되지 못한다)
  for (const x of note.context) ctx.set(x.id, { text: x.quoteOk && x.quote ? `기사 원문 인용: "${x.quote}"` : `(원문에서 확인된 인용 없음) 요약: ${x.text}`, where: `판결문 밖 자료(${x.src})` });
  for (const l of note.laws || []) ctx.set(l.id, { text: `판결 당시: ${l.then}\n현행: ${l.now}`, where: `조문 ${l.label}` });
  const out = claims.map(cl => {
    const cites = [...new Set((cl.cites || []).filter(x => typeof x === 'string'))];
    const missing = cites.filter(id => !blocks.has(id) && !ctx.has(id));
    if (!cites.length) return { ...cl, cites, ok: false, verdict: 'no-cite', note: '근거 번호가 없어요.' };
    if (missing.length) return { ...cl, cites, ok: false, verdict: 'bad-cite', note: `없는 번호: ${missing.join(', ')}` };
    return { ...cl, cites, ok: null };
  });
  const todo = out.map((cl, i) => ({ cl, i })).filter(x => x.cl.ok === null);
  if (!todo.length) return out;
  const prompt = todo.map(({ cl, i }) => `<문장 i="${i}">${cl.text}</문장>\n${cl.cites.map(id => { const s = blocks.get(id) || ctx.get(id); return `<근거 id="${id}" 출처="${s.where}">${s.text}</근거>`; }).join('\n')}`).join('\n\n');
  try {
    const r = await structured(c, {
      system: VERIFY_SYSTEM,
      user: prompt, schema: VERIFY_SCHEMA, effort: 'low', max_tokens: 8000
    });
    for (const x of r.results || []) {
      const cl = out[x.i];
      if (!cl || cl.ok !== null) continue;
      cl.verdict = x.verdict; cl.note = String(x.note || '').slice(0, 200); cl.ok = x.verdict === 'supported';
    }
  } catch (e) { for (const { i } of todo) Object.assign(out[i], { ok: false, verdict: 'unchecked', note: '검증 에이전트가 판정하지 못했어요.' }); }
  for (const cl of out) if (cl.ok === null) Object.assign(cl, { ok: false, verdict: 'unchecked', note: '판정 결과가 없어요.' });
  // 민감어 검사(코드, legal-terms.mjs): 답이 근거의 효과어·조동사·범위어를 바꿨는지. 조동사·범위어가 다르면 LLM 판정과 상관없이 틀림으로 친다.
  for (const cl of out) {
    const srcs = cl.cites.map(id => { const s = blocks.get(id) || ctx.get(id); return s && { id, text: s.text, statute: /^s\d/.test(id) }; }).filter(Boolean);
    const terms = srcs.length ? termCheck(cl.text, srcs) : [];
    if (!terms.length) continue;
    cl.terms = terms;
    if (terms.some(t => t.hard)) Object.assign(cl, { ok: false, verdict: 'term-mismatch', note: `민감어 불일치: ${terms.filter(t => t.hard).map(t => t.msg).join(' / ')}` });
  }
  return out;
}

// Claude 오류를 사용자 문구로
export function apiError(e) {
  if (e instanceof Anthropic.AuthenticationError) return '서버의 Claude API 키가 올바르지 않아요.';
  if (e instanceof Anthropic.RateLimitError) return '지금 요청이 많아요. 잠시 뒤에 다시 해 주세요.';
  if (e instanceof Anthropic.APIError) return `Claude API 오류(${e.status || '연결'})가 났어요: ${errDetail(e).slice(0, 300)}${causeOf(e) ? ` (원인: ${causeOf(e).slice(0, 200)})` : ''}`;
  return e && e.message || '처리하는 중에 문제가 생겼어요.';
}

// 오래 걸리는 작업: 공백으로 연결을 유지하다가 마지막에 JSON 하나를 보낸다
export function slowJson(work) {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    async start(ctrl) {
      const beat = setInterval(() => { try { ctrl.enqueue(enc.encode(' ')); } catch (e) {} }, 8000);
      let res;
      try { res = await work(); } catch (e) { res = { error: apiError(e) }; }
      clearInterval(beat);
      ctrl.enqueue(enc.encode(JSON.stringify(res)));
      ctrl.close();
    }
  }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
