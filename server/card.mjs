// 판례 카드 엔진: 사건번호 → 대법원 판결 + 원심 + 제1심(법제처에 있으면) → 쟁점마다 사실관계 → 법리 → 결론.
// 역할 나누기(설명 가능성):
//   코드   판결문 가져오기·심급 잇기(원심 줄의 법원·선고일이 맞는지 확인)·문단 나누기·근거 번호 확인·법리 문장 자르기·판결요지와 겹침
//   AI     쟁점 나누기, 사실 고르기와 문장 쓰기(근거 문단 번호 필수), 법리는 "어느 문단의 어디부터 어디까지"만 고른다
//   검사   검증 에이전트(근거가 문장을 뒷받침하나) + 민감어 검사(legal-terms.mjs)
import { cachedCase } from './law.mjs';
import { parseText, lawGoText } from '../jd-core.mjs';

// 【원심판결】·【제1심판결】 줄: "서울고법 2005. 9. 28. 선고 2004나38749 판결", "광주고법 2020. 11. 12. 선고 (전주)2018나10468 판결"
export function lowerRef(text, label) {
  // 법제처 전문은 【원심판결】, 직접 붙여 넣은 판결문은 괄호 없이 줄 맨 앞에 "원심판결 서울고법 …"으로 온다
  const line = (new RegExp(`(?:^|\\n)\\s*【?\\s*${label}\\s*】?\\s*:?\\s*([^\\n]*\\d{4}\\.[^\\n]*선고[^\\n]*)`).exec(String(text || '')) || [])[1];
  if (!line) return null;
  // 법원 이름은 날짜 바로 앞 낱말(옛 판결의 "제1심 대전지법, 제2심서울고법 1963. …"과 "춘천지법 강릉지원 2004. …"도 읽는다)
  const m = /(\S+)\s+(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\.?\s*,?\s*선고\s*,?\s*(?:\([^)]*\))?\s*(\d{2,4}[가-힣]{1,3}\d+)/.exec(line);
  if (!m) return { line: line.trim() };
  const name = m[1].replace(/^제\d심/, '');
  // 법제처의 법원 이름(서울고등법원, 서울중앙지방법원, 광주고등법원(전주))에 들어 있는 부분으로 줄인다: 고법→고등, 지법→지방
  const court = name.replace(/\([^)]*\)/g, '').replace(/고법$/, '고등').replace(/지법$/, '지방').replace(/법원$/, '');
  return { line: line.trim(), courtName: name, court, date: m[2] + m[3].padStart(2, '0') + m[4].padStart(2, '0'), no: m[5] };
}
export const dateKey = s => { const m = /(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})/.exec(String(s || '')); return m ? m[1] + m[2].padStart(2, '0') + m[3].padStart(2, '0') : ''; };

// 사용자가 직접 넣은 하급심 판결문(KV lower:<사건번호>, tools/put_lower.mjs): 붙여 넣은 글을 그대로 나눈다
export function rawDoc(e, id, role) {
  const d = parseText(e.raw, { id, paragraphLines: true });
  return { id, role, court: e.court, date: e.date, no: e.no, name: e.name || '', meta: d.meta, blocks: d.blocks, src: e.src || '직접 넣은 판결문' };
}
export function toDoc(c, id, role) {
  const d = parseText(lawGoText(c), { id, paragraphLines: true });
  return { id, role, court: c.court, date: c.date, no: c.no, name: c.name || '', meta: d.meta, blocks: d.blocks };
}

// 대법원 판결에서 원심, 원심에서 제1심을 따라 내려간다. log: 작업 기록
export async function caseChain(no, env, ctx, log) {
  const top = await cachedCase(no, env, ctx);
  if (!top) throw new Error('법제처에서 이 판결문을 찾지 못했어요.');
  log('법제처', `${top.court} ${top.date} 선고 ${top.no} 판결을 가져왔어요.`);
  const raw = [top], docs = [toDoc(top, 'd1', /대법원/.test(top.court) ? '대법원' : '이 판결')];
  let cur = top;
  for (const [label, role] of [['원심판결', '원심'], ['제1심판결', '제1심']]) {
    const ref = lowerRef(cur.text, label);
    if (!ref) { if (label === '원심판결') log('코드', '판결문에 원심판결 줄이 없어요.'); break; }
    if (!ref.no) { log('코드', `${role} 줄을 읽지 못했어요: ${ref.line}`); break; }
    // 직접 넣은 판결문이 있으면 먼저 쓴다(법제처에 없는 하급심). 같은 번호를 여러 법원이 쓰니 선고일로 고른다.
    const own = env.ASK_SOURCES ? await env.ASK_SOURCES.get('lower:' + ref.no, 'json').catch(() => null) : null;
    const mine = (Array.isArray(own) ? own : []).find(e => dateKey(e.date) === ref.date);
    if (mine) {
      docs.push(rawDoc(mine, 'd' + (docs.length + 1), role));
      log('자료', `${role} ${mine.court} ${mine.date} 선고 ${mine.no} 판결은 법제처에 없어 직접 넣은 판결문(${mine.src || '사용자'})을 썼어요(선고일 확인).`);
      cur = { text: mine.raw };
      continue;
    }
    let got = null;
    try { got = await cachedCase(ref.no, env, ctx, ref.court); } catch (e) { log('법제처', `${role}(${ref.courtName} ${ref.no})을 가져오지 못했어요: ${e.message}`); break; }
    if (!got) { log('법제처', `${role}(${ref.courtName} ${ref.no})은 법제처에 공개되지 않았어요. 사실관계는 위 판결이 적은 만큼만 써요.`); break; }
    if (dateKey(got.date) !== ref.date) { log('코드', `${role}로 받은 판결(${got.court} ${got.date})의 선고일이 판결문에 적힌 날과 달라서 쓰지 않았어요.`); break; }
    docs.push(toDoc(got, 'd' + (docs.length + 1), role)); raw.push(got);
    log('법제처', `${role} ${got.court} ${got.date} 선고 ${got.no} 판결을 가져왔어요(법원·선고일 확인).`);
    cur = got;
  }
  return { top, raw, docs };
}

export function docsText(docs) {
  return docs.map(d => `<판결 id="${d.id}" 자리="${d.role}" 법원="${d.court}" 선고일="${d.date}" 사건번호="${d.no}">
[${d.id}-0] 당사자 칸: ${d.meta.join(' / ')}
${d.blocks.map(b => `[${b.id}] ${b.text}`).join('\n')}
</판결>`).join('\n\n');
}

// 법리: 판결문 문단에서 from~to를 잘라 온다(못 찾으면 ok:false, 문단 전체)
export function sliceLaw(block, from, to) {
  if (!block) return { text: '', ok: false };
  let t = block.text, ok = true;
  if (from) { const i = t.indexOf(from); if (i < 0) ok = false; else t = t.slice(i); }
  if (to) { const j = t.indexOf(to); if (j < 0) ok = false; else t = t.slice(0, j + to.length); }
  if (!ok) t = block.text;
  return { text: t.replace(/\s+/g, ' ').trim(), ok };
}
// 판결요지와 같은 문장인지(글자 두 개씩 겹치는 비율)
const bigrams = s => { const t = String(s).replace(/[^가-힣0-9]/g, ''), m = new Map(); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
export function overlap(a, b) { const A = bigrams(a), B = bigrams(b); let n = 0, na = 0; for (const [g, k] of A) { na += k; n += Math.min(k, B.get(g) || 0); } return na ? n / na : 0; }
export const summaryParts = c => String(c.summary || '').replace(/<br\s*\/?>/g, '\n').split(/\n+|(?=\[\d+\])|(?=(?:^|\s)[가-하]\.\s)/).map(s => s.trim()).filter(s => s.length > 15);

const S = (p, r = Object.keys(p)) => ({ type: 'object', additionalProperties: false, required: r, properties: p });
const str = { type: 'string' }, ids = { type: 'array', items: str }, arr = x => ({ type: 'array', items: x });
const line = S({ t: str, cites: ids });
export const CARD_SCHEMA = S({
  one: str,
  people: arr(S({ id: str, label: str, sub: str })),
  edges: arr(S({ a: str, b: str, label: str, kind: { type: 'string', enum: ['청구', '계약', '권리 이전', '대위', '기타'] }, cites: ids })),
  issues: arr(S({ q: str, unit: str, facts: arr(S({ t: str, cites: ids, key: { type: 'boolean' } })), law: arr(S({ c: str, from: str, to: str })), apply: arr(line), result: line })),
  final: line,
  miss: arr(line),
  gaps: arr(str)
});

export const CARD_SYSTEM = `변리사 민법 수험생을 위한 "판례 카드"를 만들어요. 교수님 요청에 따라 쟁점마다 사실관계 → 법리 → 결론 순서로 세워요.
판결문은 <판결>로 주고, 문단마다 [d1-12]처럼 번호가 있어요. d1은 대법원 판결, d2·d3은 원심·제1심이에요(있을 때만).

규칙
- 쟁점(issues)은 대법원 판결이 판단한 상고이유 단위로 나눠요. q는 수험생이 묻는 꼴의 질문 한 문장이에요.
- 사실관계(facts): 그 쟁점의 결론에 쓰인 사실만 key=true로, 다퉈졌지만 결론에 쓰이지 않은 사실은 key=false로 둬요. 원심·제1심의 인정 사실(기초사실)이 있으면 그 문단을 근거로 우선 써요. 날짜·금액은 판결문 그대로 써요.
- 판결문에 없는 사실은 쓰지 않아요. 쟁점을 이해하는 데 필요한데 판결문에 없는 것은 gaps에 "판결문에 ~가 적혀 있지 않아요"로 적어요.
- 법리(law): 법리 문장을 직접 쓰지 말고, 대법원 판결(d1) 문단 번호(c)와 그 문단 안에서 법리가 시작하는 말(from)과 끝나는 말(to)을 문단 글자 그대로 10~25자씩 옮겨 적어요. 문단 전체가 법리면 from과 to는 빈 문자열이에요. 화면이 그 부분을 판결문에서 잘라 보여 줘요.
- 결론: apply는 법리를 이 사건 사실에 적용한 한두 문장, result는 그 상고이유를 받아들였는지예요. final은 주문 기준으로 누가 이겼는지예요(일부 파기면 부분마다).
- miss: 판결요지(교재가 싣는 문장)만 읽으면 놓치는 사실이나 대비를 1~3개 써요. 판결요지와 판결 이유가 다르게 읽히는 곳이 있으면 그것을 써요.
- unit: <교재>에 단원 목록이 있으면 그 쟁점에 맞는 단원 이름과 쪽을 쓰고, 없으면 빈 문자열이에요.
- people은 2~5명이에요. label은 판결문의 자리(원고, 피고 1, 피고 2), sub는 실제 지위(임대인, 보증금반환채권 양수인 등)예요. edges label은 12자 안팎이에요.
- 사람은 자리로만 불러요. 판결문에 실명이나 회사 이름이 보여도 쓰지 않아요(은행·회사처럼 일반 명사로).
- 모든 문장(facts, apply, result, final, miss, edges)에 근거 문단 번호(cites)를 붙여요. 당사자 칸은 [d1-0]이에요.
- 쉬운 해요체로 쓰되, 법률 효과를 정하는 말(무효/취소, 한다/할 수 있다, 이상/초과, 선의/악의, 추정/본다)은 판결문의 말을 바꾸지 않아요.
- 법률 상담이 아니라 판결문을 이해하도록 돕는 글이에요.`;
