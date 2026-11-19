// 지문 변형 엔진(설계 단계, 아직 화면·API 없음): 판결요지 한 문장 → 시험 지문(O) 또는 한 곳만 뒤집은 지문(X)
// 근거: 변리사 1차 기출의 틀린 지문은 판례 문장 한 곳(할 수 있다/없다, 선의/악의, 원칙/예외, 개념)을 바꿔 만든다.
// 역할 나누기:
//   AI    어느 곳을 뒤집을지 고른다(원문에서 그대로 옮긴 span + 바꿀 말). 문장 전체를 다시 쓰지 않는다.
//   코드  span이 원문에 정확히 있는지, 바꾼 말이 함정 짝 목록(TRAPS)에 있는지, 바뀐 곳이 한 곳뿐인지 확인한다.
//   검사  검증 에이전트가 O 지문은 근거와 맞고(supported) X 지문은 근거와 어긋나는지(unsupported) 판정한다.

// 함정 짝: 출제자가 뒤집는 말. kind는 화면과 통계에 쓰인다.
export const TRAPS = [
  ['할 수 있다', '할 수 없다', 'modal'], ['할 수 있고', '할 수 없고', 'modal'], ['할 수 있으나', '할 수 없으나', 'modal'],
  ['될 수 있다', '될 수 없다', 'modal'], ['청구할 수 있다', '청구할 수 없다', 'modal'], ['대항할 수 있다', '대항할 수 없다', 'modal'],
  ['하여야 한다', '할 필요가 없다', 'modal'], ['거쳐야 한다', '거칠 필요가 없다', 'modal'],
  ['미친다', '미치지 않는다', 'neg'], ['있다', '없다', 'neg'], ['된다', '되지 않는다', 'neg'], ['인정된다', '인정되지 않는다', 'neg'],
  ['해당한다', '해당하지 않는다', 'neg'], ['허용된다', '허용되지 않는다', 'neg'], ['소멸한다', '소멸하지 않는다', 'neg'],
  ['선의', '악의', 'know'], ['선의이고 무과실', '선의', 'know'], ['중대한 과실', '경과실', 'fault'], ['과실', '고의', 'fault'],
  ['무효', '유효', 'void'], ['무효', '취소할 수 있는', 'void'], ['추정한다', '본다', 'presume'], ['추정된다', '간주된다', 'presume'],
  ['이상', '초과', 'range'], ['이하', '미만', 'range'], ['각하', '기각', 'dismiss'], ['해제', '해지', 'end'],
  ['소멸시효', '제척기간', 'period'], ['원칙적으로', '예외적으로', 'rule'], ['특별한 사정이 없는 한', '언제나', 'rule'],
  ['채권자', '채무자', 'party'], ['수익자', '전득자', 'party'], ['양도인', '양수인', 'party'], ['주채무자', '보증인', 'party'],
  ['종류채권', '선택채권', 'concept'], ['불가분채무', '연대채무', 'concept'], ['분할채무', '연대채무', 'concept'],
  ['동시이행관계에 있다', '동시이행관계에 있지 않다', 'neg'],
  ['요한다', '요하지 아니한다', 'neg'], ['요한다', '요하는 것도 아니다', 'neg'], ['필요가 있다', '필요가 없다', 'neg'], ['필요하다', '필요하지 않다', 'neg'],
  ['한다', '하지 아니한다', 'neg'], ['된다', '되지 아니한다', 'neg'], ['미친다', '미치지 아니한다', 'neg'], ['볼 수 있다', '볼 수 없다', 'modal']
];
// 짝 목록에 없어도, 바뀐 곳이 부정어(아니하·않·아니다·없)를 붙이거나 뗀 것뿐이면 긍정 ↔ 부정으로 본다
const NEG = /지\s*아니하|지\s*않|것도\s*아니|것은\s*아니|아니다|없/;
export const TRAP_KIND = { modal: '할 수 있다 ↔ 없다', neg: '긍정 ↔ 부정', know: '선의 ↔ 악의', fault: '고의·과실 정도', void: '무효·취소·유효', presume: '추정 ↔ 간주', range: '이상·초과·이하·미만', dismiss: '각하 ↔ 기각', end: '해제 ↔ 해지', period: '소멸시효 ↔ 제척기간', rule: '원칙 ↔ 예외', party: '사람 바꾸기', concept: '개념 바꾸기' };

const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
// 바꾼 말이 함정 짝인지: span과 to에서 같은 앞뒤를 덜어 내고 남은 차이를 짝 목록과 맞춘다
export function trapOf(span, to) {
  let a = norm(span), b = norm(to);
  while (a && b && a[0] === b[0]) { a = a.slice(1); b = b.slice(1); }
  while (a && b && a.at(-1) === b.at(-1)) { a = a.slice(0, -1); b = b.slice(0, -1); }
  for (const [x, y, kind] of TRAPS) {
    for (const [p, q] of [[x, y], [y, x]]) {
      if ((norm(span).includes(p) && norm(to).includes(q) && norm(span).replace(p, q) === norm(to))) return { kind, from: p, to: q };
    }
  }
  if (NEG.test(a) !== NEG.test(b) && a.length + b.length < 24) return { kind: 'neg', from: a, to: b, loose: true };
  // 덜어 낸 뒤의 차이가 짝의 일부인지(예: "있" ↔ "없")
  for (const [x, y, kind] of TRAPS) if ((x.includes(a) && y.includes(b) || y.includes(a) && x.includes(b)) && (a || b) && a !== b) return { kind, from: a, to: b, loose: true };
  return null;
}

// 코드 검사: 뒤집은 지문이 원문과 정확히 한 곳만 다른가
export function flipCheck(source, item) {
  const src = norm(source);
  const keep = norm(item.keep || source);
  if (!src.includes(keep)) return { ok: false, why: '지문으로 쓸 부분(keep)이 원문에 그대로 있지 않아요.' };
  if (item.answer === 'O') return { ok: true, text: keep, answer: 'O' };
  const span = norm(item.span);
  if (!span || !keep.includes(span)) return { ok: false, why: '뒤집을 곳(span)이 원문에 그대로 있지 않아요.' };
  if (keep.split(span).length !== 2) return { ok: false, why: '뒤집을 곳이 원문에 여러 번 나와서 어디인지 정할 수 없어요.' };
  const trap = trapOf(span, item.to);
  if (!trap) return { ok: false, why: `함정 짝 목록에 없는 바꾸기예요: "${span}" → "${norm(item.to)}"` };
  return { ok: true, text: keep.replace(span, norm(item.to)), answer: 'X', trap };
}

const S = (p, r = Object.keys(p)) => ({ type: 'object', additionalProperties: false, required: r, properties: p });
const str = { type: 'string' };
export const FLIP_SCHEMA = S({
  items: { type: 'array', items: S({ src: str, answer: { type: 'string', enum: ['O', 'X'] }, keep: str, span: str, to: str, why: str, axis: str }) }
});

export const FLIP_RULES = [
  { r: '<판결요지>의 문장마다 지문을 두 개 만들어요. 하나는 answer=O(판례 그대로), 하나는 answer=X(한 곳만 뒤집기)예요.', why: '같은 판례의 O와 X를 함께 풀어야 어느 말이 결론을 정하는지 보인다.' },
  { r: 'keep은 그 문장에서 지문으로 쓸 부분을 원문 글자 그대로 옮겨요. 문장이 길면 결론이 든 한 명제만 남기되, 글자를 고치거나 덧붙이지 않아요.', why: 'AI가 문장을 다시 쓰면 O 지문도 틀릴 수 있다. 코드가 keep이 원문에 그대로 있는지 확인한다.' },
  { r: 'X 지문은 keep 안의 한 곳(span, 원문 글자 그대로)을 to로 바꿔요. 바꾸기는 <함정 짝>에 있는 것만 써요. O 지문의 span과 to는 빈 문자열이에요.', why: '기출의 틀린 지문은 한 곳만 바꾼다. 코드가 짝 목록에 있는지, 한 곳뿐인지 확인한다.' },
  { r: '뒤집을 곳은 판례의 결론을 정하는 말(방향어)을 고르고, 결론과 상관없는 수식어는 고르지 않아요.', why: '수식어를 바꾸면 여전히 옳은 지문이 될 수 있다(정답이 둘이 되는 문제).' },
  { r: '<보호 축>이 있으면, 뒤집었을 때 보호받는 쪽이 바뀌는 곳을 먼저 고르고 axis에 "뒤집으면 ~가 보호돼요"처럼 써요.', why: '"누구 편인가"로 방향을 추론하는 연습이 되게 한다.' },
  { r: 'why에는 이 지문이 왜 O/X인지 한 문장으로 써요. 판결요지에 없는 이유를 지어내지 않아요.', why: '해설도 근거 밖으로 나가지 않게.' },
  { r: '실명과 회사 이름은 쓰지 않아요.', why: '' }
];
export const FLIP_SYSTEM = `변리사 1차 민법 객관식 지문을 판례 문장에서 만들어요. 출제자는 판례 문장 한 곳을 바꿔 틀린 지문을 만들어요.

<함정 짝>
${TRAPS.map(([a, b, k]) => `${a} ↔ ${b} (${TRAP_KIND[k]})`).join('\n')}
</함정 짝>

규칙
${FLIP_RULES.map(x => '- ' + x.r).join('\n')}`;
