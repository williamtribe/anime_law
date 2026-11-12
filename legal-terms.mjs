// 법률 용어 사전과 민감어 검사기. 브라우저(notebook.html)·서버(server/nb.mjs)·도구(tools/terms_doc.mjs)가 함께 쓴다.
//
// 용어마다 하는 일(rule):
//   effect  효과어: 짝과 바꾸면 법률 효과가 바뀐다. 답과 근거가 서로 다른 짝을 쓰면 경고한다.
//   modal   조동사: 한다(필요적) / 할 수 있다(임의적) / 하지 못한다(금지). 조문 근거와 같은 동사에서 비교한다.
//   range   범위어: 이상·이하(그 수를 포함) / 초과·미만(포함하지 않음). 같은 숫자에 붙은 말을 비교한다.
//   gloss   풀이만: 뜻을 보여 주기만 하고 검사하지 않는다.
// 풀이는 교재·강의 문장을 옮기지 않고 새로 쓴 것이다.

export const TERMS = [
  // ---- 효과어(짝끼리 바꾸면 결론이 바뀐다)
  { t: '선의', re: /(?<![가-힣])선의(?![무])/g, rule: 'effect', group: 'know', legal: '어떤 사실을 몰랐다는 뜻이에요.', misread: '착한 마음이 아니에요.', pair: '악의' },
  { t: '악의', re: /(?<![가-힣])악의/g, rule: 'effect', group: 'know', legal: '어떤 사실을 알았다는 뜻이에요.', misread: '나쁜 마음이나 해칠 뜻이 아니에요.', pair: '선의' },
  { t: '추정', re: /추정(?:한다|된다|되|하|돼|해)/g, rule: 'effect', group: 'presume', legal: '일단 그렇다고 보되, 반대 증거로 뒤집을 수 있어요.', misread: '"짐작한다"보다 강해요. 뒤집으려는 쪽이 증명해야 해요.', pair: '간주(본다)' },
  { t: '간주(본다)', re: /간주|(?:으|)로 본다|(?:으|)로 봐요/g, rule: 'effect', group: 'presume', legal: '법이 그렇다고 정해 버려요. 반대 증거를 대도 뒤집을 수 없어요.', misread: '"그렇게 본다"는 의견이 아니라 확정이에요.', pair: '추정' },
  { t: '무효', re: /무효/g, rule: 'effect', group: 'void', legal: '처음부터 효력이 없어요. 누가 주장하지 않아도 그래요.', misread: '"취소"와 달리 취소할 필요가 없어요.', pair: '취소·대항하지 못한다' },
  { t: '취소', re: /취소/g, rule: 'effect', group: 'void', legal: '일단 유효하지만, 취소하면 처음부터 효력이 없었던 것이 돼요.', misread: '취소권자가 취소하기 전까지는 유효해요.', pair: '무효·철회' },
  { t: '대항하지 못한다', re: /대항하지 못|대항할 수 없|대항하지 못해/g, rule: 'effect', group: 'void', legal: '그 사람에게는 그 효과를 주장할 수 없다는 뜻이에요. 당사자끼리는 유효해요.', misread: '무효라는 뜻이 아니에요.', pair: '무효' },
  { t: '해제', re: /해제/g, rule: 'effect', group: 'end', legal: '계약을 처음부터 없던 것으로 돌려요. 그래서 원상회복을 해요.', misread: '"해지"와 달리 지난 일까지 거슬러 올라가요.', pair: '해지' },
  { t: '해지', re: /해지/g, rule: 'effect', group: 'end', legal: '계속되던 계약을 앞으로만 끝내요. 지난 부분은 그대로예요.', misread: '"해제"처럼 처음으로 돌리지 않아요.', pair: '해제' },
  { t: '각하', re: /각하/g, rule: 'effect', group: 'dismiss', legal: '소송 요건이 없어 내용을 판단하지 않고 끝내요.', misread: '진 것(기각)과 달라요. 요건을 갖추면 다시 낼 수 있어요.', pair: '기각' },
  { t: '기각', re: /기각/g, rule: 'effect', group: 'dismiss', legal: '내용을 판단했는데 청구(또는 상소)가 이유 없다는 거예요.', misread: '"각하"와 달리 내용에서 진 거예요.', pair: '각하' },
  { t: '고의', re: /(?<![원피최])고의(?![사])/g, rule: 'effect', group: 'fault', legal: '결과를 알면서 일부러 한 거예요.', misread: '"과실"보다 책임이 무거운 경우가 많아요.', pair: '과실' },
  { t: '과실', re: /(?<!중대한 )(?<![가-힣])과실/g, rule: 'effect', group: 'fault', legal: '주의를 다하지 않은 잘못이에요.', misread: '"과일·열매"(과실)와 같은 글자라 문맥으로 구별해요.', pair: '고의·중대한 과실' },
  { t: '소멸시효', re: /소멸시효/g, rule: 'effect', group: 'period', legal: '권리를 오래 쓰지 않으면 사라지는 기간이에요. 중단·정지가 있어요.', misread: '"제척기간"과 달리 중단될 수 있어요.', pair: '제척기간' },
  { t: '제척기간', re: /제척기간/g, rule: 'effect', group: 'period', legal: '권리가 처음부터 정해진 기간에만 있는 거예요. 중단이 없어요.', misread: '"소멸시효"와 달리 늘어나지 않아요.', pair: '소멸시효' },

  // ---- 조동사(필요적·임의적)
  { t: '한다(필요적)', rule: 'modal', legal: '반드시 그렇게 해야 해요. 형의 감경이라면 "필요적 감경"이에요.', misread: '"할 수 있다"와 다르게 판사에게 선택권이 없어요.', pair: '할 수 있다' },
  { t: '할 수 있다(임의적)', rule: 'modal', legal: '그렇게 할지 말지 고를 수 있어요. 형의 감경이라면 "임의적 감경"이에요.', misread: '"한다"와 다르게 하지 않아도 돼요.', pair: '한다' },

  // ---- 범위어
  { t: '이상·이하', rule: 'range', legal: '그 수를 포함해요. "7년 이상"에는 7년이 들어가요.', misread: '"초과·미만"과 헷갈리기 쉬워요.', pair: '초과·미만' },
  { t: '초과·미만', rule: 'range', legal: '그 수를 포함하지 않아요. "7년 초과"에는 7년이 안 들어가요.', misread: '"이상·이하"와 헷갈리기 쉬워요.', pair: '이상·이하' },

  // ---- 풀이만(판결문·답에 밑줄)
  { t: '원심', re: /원심/g, rule: 'gloss', legal: '바로 아래 심급의 판결이에요. 2심에서 보면 1심, 대법원에서 보면 2심이에요.', misread: '"원래 마음"이 아니에요.' },
  { t: '항소', re: /항소(?!심)/g, rule: 'gloss', legal: '1심 판결에 불복해 2심을 구하는 거예요.' },
  { t: '상고', re: /상고(?!심)/g, rule: 'gloss', legal: '2심 판결에 불복해 대법원 판단을 구하는 거예요.' },
  { t: '파기환송', re: /파기(?:하고|하여)?[^.]{0,20}?환송/g, rule: 'gloss', legal: '위 법원이 아래 판결을 깨고 다시 재판하라고 돌려보내는 거예요.' },
  { t: '항변', re: /항변/g, rule: 'gloss', legal: '상대 주장을 인정하더라도 결과를 막는 다른 사실을 내세우는 거예요.', misread: '단순한 반박(부인)과 달라요. 항변한 쪽이 증명해요.' },
  { t: '증명책임', re: /증명책임|입증책임/g, rule: 'gloss', legal: '증명하지 못하면 불리하게 판단받는 쪽이 누구인지예요.' },
  { t: '특별한 사정이 없는 한', re: /특별한 사정이 없는 한/g, rule: 'gloss', legal: '원칙을 말하는 표현이에요. 예외가 있다는 뜻도 함께 담겨 있어요.' },
  { t: '준용', re: /준용/g, rule: 'gloss', legal: '다른 조문을 성질에 맞게 고쳐서 가져다 쓰는 거예요.' },
  { t: '유추적용', re: /유추적용/g, rule: 'gloss', legal: '법이 정하지 않은 비슷한 경우에 그 조문을 빌려 쓰는 거예요.' },
  { t: '지체 없이', re: /지체 ?없이/g, rule: 'gloss', legal: '정당한 이유 없이 미루지 말라는 뜻이에요. "즉시"보다는 여유가 있어요.' },
  { t: '상당한 기간', re: /상당한 기간/g, rule: 'gloss', legal: '정해진 숫자가 아니라 사정에 비추어 적당한 기간이에요.' },
  { t: '제3자', re: /제3자/g, rule: 'gloss', legal: '그 법률관계의 당사자가 아닌 사람이에요. 조문마다 범위가 달라요.' },
  { t: '신의칙', re: /신의(?:성실의 원칙|칙)/g, rule: 'gloss', legal: '권리를 쓰고 의무를 지킬 때 상대의 믿음을 저버리지 말라는 원칙이에요.' },
  { t: '원상회복', re: /원상회복/g, rule: 'gloss', legal: '받은 것을 돌려줘 계약 전 상태로 되돌리는 거예요.' },
  { t: '부당이득', re: /부당이득/g, rule: 'gloss', legal: '법률상 이유 없이 얻은 이익이에요. 손해 본 사람에게 돌려줘야 해요.' },
  { t: '이행지체', re: /이행지체/g, rule: 'gloss', legal: '할 수 있는데 기한이 지나도록 이행하지 않은 거예요.' },
  { t: '동시이행', re: /동시이행/g, rule: 'gloss', legal: '서로 주고받을 것을 같이 이행해야 해서, 상대가 하기 전엔 나도 안 해도 되는 관계예요.' },
  { t: '대위', re: /대위/g, rule: 'gloss', legal: '남의 자리에 대신 서서 그 사람의 권리를 행사하는 거예요.' },
  { t: '구상', re: /구상/g, rule: 'gloss', legal: '남의 몫까지 갚은 사람이 그 몫을 돌려 달라고 하는 거예요.' },
  { t: '공탁', re: /공탁/g, rule: 'gloss', legal: '받을 사람에게 직접 주지 못할 때 법원 공탁소에 맡기는 거예요.' },
  { t: '가압류', re: /가압류/g, rule: 'gloss', legal: '나중에 강제집행을 할 수 있도록 상대 재산을 미리 묶어 두는 거예요.' },
  { t: '소급', re: /소급/g, rule: 'gloss', legal: '효력이 과거의 어느 때로 거슬러 올라가는 거예요.' },
  { t: '사해행위', re: /사해행위/g, rule: 'gloss', legal: '빚진 사람이 채권자를 해칠 줄 알면서 재산을 줄이는 행위예요.' },
  // 형사
  { t: '공소사실', re: /공소사실/g, rule: 'gloss', legal: '검사가 기소하면서 적은, 피고인이 했다는 범죄 사실이에요.' },
  { t: '피고인', re: /피고인/g, rule: 'gloss', legal: '형사재판에서 기소된 사람이에요.', misread: '민사재판의 "피고"와 달라요.' },
  { t: '법정형', re: /법정형/g, rule: 'gloss', legal: '조문에 정해진 형의 범위예요.' },
  { t: '처단형', re: /처단형/g, rule: 'gloss', legal: '법정형에 가중·감경을 한 뒤의 형의 범위예요. 그 안에서 형을 골라요.' },
  { t: '선고형', re: /선고형/g, rule: 'gloss', legal: '처단형 범위 안에서 실제로 선고한 형이에요.' },
  { t: '양형', re: /양형/g, rule: 'gloss', legal: '처단형 범위 안에서 구체적인 형을 정하는 일이에요.' },
  { t: '심신미약', re: /심신미약/g, rule: 'gloss', legal: '정신 장애로 옳고 그름을 가리거나 행동을 통제하는 능력이 약한 상태예요.', misread: '판결 당시 형법은 반드시 감경(필요적)했고, 2018년 개정 뒤에는 감경할 수 있어요(임의적).' },
  { t: '불이익변경금지', re: /불이익변경(?:의 )?금지/g, rule: 'gloss', legal: '피고인만 불복했으면 위 법원이 원래 형보다 무겁게 선고하지 못한다는 원칙이에요.' }
];

// 검사하지 않는 말과 그 이유(문서에 함께 적는다)
export const NOT_CHECKED = [
  { t: '및 / 또는', why: '요건을 모두 갖춰야 하는지 하나면 되는지가 갈리지만, 판결문·답에서 너무 흔하고 무엇과 무엇을 잇는지 글자만으로 정하기 어려워 아직 검사하지 않아요.' },
  { t: '등', why: '예시인지 전부인지가 갈리지만 "등기" 같은 말과 섞이고 흔해서 아직 검사하지 않아요.' },
  { t: '다만', why: '예외를 여는 말이라 중요하지만, 무엇의 예외인지는 문장 구조를 봐야 해서 아직 검사하지 않아요.' }
];

// ---- 검사기
const MODAL_SRC = /([가-힣]{2,6}?)(하여야 한다|한다|할 수 있다|할 수 있고|할 수 있으며|하지 못한다|할 수 없다)/g;
const modalOf = form => /할 수 있/.test(form) ? 'may' : /하지 못|할 수 없/.test(form) ? 'cannot' : 'must';
const MODAL_NAME = { must: '한다(필요적)', may: '할 수 있다(임의적)', cannot: '하지 못한다(금지)' };
// 답 문장(해요체)에서: "감경할 수 있어요", "감경해야 해요", "필요적 감경", "임의적으로 감경", "감경하지 못해요"
function sentModals(s) {
  const out = [];
  for (const m of s.matchAll(/([가-힣]{2,6}?)(할 수 있|해야|하여야|하지 못|할 수 없)/g)) out.push({ stem: m[1], kind: modalOf(m[2]) === 'must' ? 'must' : modalOf(m[2]) });
  for (const m of s.matchAll(/(필요적|임의적)(?:으로)? ?([가-힣]{2,4})/g)) out.push({ stem: m[2], kind: m[1] === '필요적' ? 'must' : 'may' });
  return out;
}
const RANGE = /(\d+(?:\.\d+)?)\s*(년|개월|월|일|시간|원|퍼센트|%|세|명|배|분의 \d+)?\s*(이상|이하|초과|미만)/g;
const rangeOf = t => [...t.matchAll(RANGE)].map(m => ({ key: m[1] + (m[2] || ''), word: m[3] }));
const has = (re, t) => { re.lastIndex = 0; const r = re.test(t); re.lastIndex = 0; return r; };

// sentence: AI가 쓴 문장, sources: [{id, text, statute:boolean}] → [{kind, term, hard, msg}]
// hard: 조동사·범위어처럼 글자로 정확히 비교한 것(틀림으로 친다). 효과어는 부정·반대해석이 정당할 수 있어 확인 요청(hard:false)만 한다.
export function termCheck(sentence, sources) {
  const warns = [], all = sources.map(s => s.text).join('\n');
  // 1 효과어: 문장에 쓴 말이 근거 어디에도 없고, 같은 무리의 다른 말만 근거에 있으면
  const groups = {};
  for (const x of TERMS) if (x.rule === 'effect') (groups[x.group] = groups[x.group] || []).push(x);
  for (const list of Object.values(groups)) for (const x of list) {
    if (!has(x.re, sentence) || has(x.re, all)) continue;
    const other = list.filter(o => o !== x && has(o.re, all) && !has(o.re, sentence));
    if (other.length) warns.push({ kind: 'effect', term: x.t, hard: false, msg: `답 "${x.t}" ↔ 근거 "${other.map(o => o.t).join('·')}" — 근거에 없는 말로 바뀌었는지 확인해요.` });
  }
  // 2 조동사: 조문 근거의 같은 동사가 다른 조동사로 쓰였으면
  const stat = sources.filter(s => s.statute).map(s => s.text).join('\n');
  if (stat) {
    const src = new Map();
    for (const m of stat.matchAll(MODAL_SRC)) { const k = m[1].replace(/^(형을|을|를)/, ''); (src.get(k) || src.set(k, new Set()).get(k)).add(modalOf(m[2])); }
    for (const m of sentModals(sentence)) {
      const kinds = src.get(m.stem);
      if (kinds && !kinds.has(m.kind)) warns.push({ kind: 'modal', term: m.stem, hard: true, msg: `답 "${m.stem}: ${MODAL_NAME[m.kind]}" ↔ 조문 "${m.stem}: ${[...kinds].map(k => MODAL_NAME[k]).join('·')}"` });
    }
  }
  // 3 범위어: 같은 숫자에 다른 범위어
  const srcRange = new Map();
  for (const r of rangeOf(all)) (srcRange.get(r.key) || srcRange.set(r.key, new Set()).get(r.key)).add(r.word);
  for (const r of rangeOf(sentence)) {
    const w = srcRange.get(r.key);
    if (w && !w.has(r.word)) warns.push({ kind: 'range', term: r.key, hard: true, msg: `답 "${r.key} ${r.word}" ↔ 근거 "${r.key} ${[...w].join('·')}"` });
  }
  const seen = new Set();
  return warns.filter(w => !seen.has(w.msg) && seen.add(w.msg));
}

// 글에서 풀이할 용어 찾기(밑줄용): 용어마다 첫 위치 하나만 → [{start, end, term}]
export function glossSpans(text) {
  const out = [];
  for (const x of TERMS) {
    if (!x.re) continue;
    x.re.lastIndex = 0;
    const m = x.re.exec(text);
    x.re.lastIndex = 0;
    if (m && !out.some(o => m.index < o.end && o.start < m.index + m[0].length)) out.push({ start: m.index, end: m.index + m[0].length, term: x.t });
  }
  return out.sort((a, b) => a.start - b.start);
}
export const termOf = t => TERMS.find(x => x.t === t);

// 효과어 무리(관리자가 추가하는 효과어는 이 중 하나에 넣거나 새 무리를 만든다)
export const GROUPS = { know: '선의·악의', presume: '추정·간주', void: '무효·취소·대항', end: '해제·해지', dismiss: '각하·기각', fault: '고의·과실', period: '소멸시효·제척기간' };
export const RULE_NAME = { effect: '효과어', modal: '조동사', range: '범위어', gloss: '풀이' };

// ---- 관리자가 추가한 용어(KV terms:custom). 코드의 용어는 바꾸지 않고, 추가한 것만 넣고 뺀다.
const ESC = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const VARIANT = /^[가-힣A-Za-z0-9·()\s]{1,20}$/;
// 꼴 검사·다듬기. 잘못되면 {error}
export function cleanCustom(x) {
  const t = String(x && x.t || '').replace(/\s+/g, ' ').trim();
  if (!t || !VARIANT.test(t)) return { error: '용어는 20자 안의 한글·영문·숫자로 써 주세요.' };
  const find = String(x.find || t).split(/[,，]/).map(v => v.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!find.length || find.length > 6 || !find.every(v => VARIANT.test(v))) return { error: '찾을 말은 쉼표로 나눠 6개까지, 각각 20자 안으로 써 주세요.' };
  const rule = x.rule === 'effect' ? 'effect' : 'gloss';
  const group = String(x.group || '').trim();
  if (rule === 'effect' && !/^[a-z0-9-]{1,20}$/.test(group)) return { error: '효과어는 짝 무리를 골라 주세요.' };
  const legal = String(x.legal || '').trim(), misread = String(x.misread || '').trim(), pair = String(x.pair || '').trim();
  if (!legal || legal.length > 200) return { error: '법률 뜻을 200자 안으로 써 주세요.' };
  if (misread.length > 200 || pair.length > 40) return { error: '흔한 오해는 200자, 짝은 40자까지예요.' };
  return { t, find, rule, ...(rule === 'effect' ? { group } : {}), legal, ...(misread ? { misread } : {}), ...(pair ? { pair } : {}) };
}
export const builtIn = t => TERMS.some(x => !x.custom && x.t === t);
// 추가한 용어를 사전에 넣는다(먼저 넣었던 것은 빼고 다시 넣는다)
export function useCustom(list) {
  for (let i = TERMS.length - 1; i >= 0; i--) if (TERMS[i].custom) TERMS.splice(i, 1);
  for (const raw of Array.isArray(list) ? list : []) {
    const x = cleanCustom(raw);
    if (x.error || builtIn(x.t)) continue;
    TERMS.push({ ...x, custom: true, by: raw.by, at: raw.at, re: new RegExp(x.find.map(ESC).sort((a, b) => b.length - a.length).join('|'), 'g') });
  }
  return TERMS;
}
