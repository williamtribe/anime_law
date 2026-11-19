// 엔진 속 화면(engine.html)의 자료를 실제 코드에서 뽑아 assets/engine.json으로 쓴다(build.sh가 돌린다).
// 화면에 보이는 프롬프트·규칙·스키마는 서버가 Claude에게 보내는 것과 같은 상수에서 온다. 손으로 옮겨 적지 않는다.
import fs from 'node:fs';
import { CARD_RULES, CARD_SYSTEM, CARD_SCHEMA, orderOf } from '../server/card.mjs';
import { FLIP_RULES, FLIP_SYSTEM, FLIP_SCHEMA, TRAPS, TRAP_KIND, flipCheck } from '../server/flip.mjs';
import { BOOK_RULES, BOOK_SYSTEM, BOOK_SCHEMA } from '../server/book.mjs';
import { VERIFY_SYSTEM, MODEL } from '../server/nb.mjs';
import { TERMS, RULE_NAME } from '../legal-terms.mjs';
import { FRAMES, SIDE_RULES, SIDE_SCHEMA, sideSystem, appealOf, favoredOf } from '../server/side.mjs';
import { parseText, lawGoText } from '../jd-core.mjs';

// 교재 판례(assets/cases)의 주문: 파기 판결이 얼마나 되나(파기환송 오염 문제의 크기)
const orders = {}; let cases = 0;
for (const f of fs.readdirSync('assets/cases')) {
  if (!f.endsWith('.json')) continue;
  const c = JSON.parse(fs.readFileSync('assets/cases/' + f, 'utf8'));
  const k = orderOf(c.text).kind || '주문 없음'; orders[k] = (orders[k] || 0) + 1; cases++;
}
const index = JSON.parse(fs.readFileSync('assets/case-index.json', 'utf8'));
// 단원별 승패 구조: 코드만으로(주문 + 상고인) 대법원 판단이 누구에게 유리했는지 세기
const byNo = new Map(fs.readdirSync('assets/cases').filter(f => f.endsWith('.json')).map(f => { const c = JSON.parse(fs.readFileSync('assets/cases/' + f, 'utf8')); return [c.no, c]; }));
const sides = {};
for (const ch of Object.keys(FRAMES)) {
  const list = [], tally = {};
  for (const [no, us] of Object.entries(index)) {
    const u = us.find(x => x.chapter === ch); if (!u) continue;
    const c = byNo.get(no); if (!c) continue;
    const meta = parseText(lawGoText(c), { id: 'd1', paragraphLines: true }).meta, ap = appealOf(meta), od = orderOf(c.text), fav = favoredOf(od, ap) || '';
    tally[fav || '정하지 못함'] = (tally[fav || '정하지 못함'] || 0) + 1;
    list.push({ no, unit: u.unit, title: u.title, pages: u.pages, appellant: ap.appellant, order: od.kind, fav });
  }
  list.sort((a, b) => a.unit.localeCompare(b.unit, 'ko') || a.no.localeCompare(b.no));
  sides[ch] = { frame: FRAMES[ch], tally, list, system: sideSystem(ch) };
}

// 용어 사전을 두 층으로: 엔진 규칙(검사가 쓰는 짝·조동사·범위어)과 학습자 풀이(밑줄)
const terms = { total: TERMS.length, byRule: {}, engine: [], learner: [] };
for (const t of TERMS) {
  terms.byRule[t.rule] = (terms.byRule[t.rule] || 0) + 1;
  if (t.rule !== 'gloss') terms.engine.push({ t: t.t, rule: RULE_NAME[t.rule] || t.rule, pair: t.pair || '' });
  terms.learner.push({ t: t.t, legal: t.legal || '', misread: t.misread || '' });
}

// 예시: 지문 변형 코드 검사를 실제로 돌린 결과(2026년 기출 28번 ⑤·③과 같은 법리)
const ex1 = '비법인사단의 채권자가 총유재산에 관한 권리를 대위행사하는 경우에는 사원총회의 결의를 거칠 필요가 없다.';
const ex2 = '채권자는 제3채무자로 하여금 직접 대위채권자 자신에게 이행하도록 청구할 수 있다.';
const flipExamples = [
  { src: ex1, item: { answer: 'X', keep: ex1, span: '거칠 필요가 없다', to: '거쳐야 한다' } },
  { src: ex2, item: { answer: 'X', keep: ex2, span: '청구할 수 있다', to: '청구할 수 없다' } },
  { src: ex1, item: { answer: 'X', keep: ex1, span: '사원총회', to: '이사회' } },
  { src: ex2, item: { answer: 'O', keep: '직접 대위채권자에게 이행하도록 청구할 수 있다.' } }
].map(x => ({ ...x, result: flipCheck(x.src, x.item) }));

const out = {
  made: new Date().toISOString().slice(0, 10), model: MODEL,
  stats: { cases, orders, indexed: Object.keys(index).length, flipTraps: TRAPS.length },
  prompts: {
    card: { system: CARD_SYSTEM, rules: CARD_RULES, schema: CARD_SCHEMA, file: 'server/card.mjs', effort: 'high' },
    verify: { system: VERIFY_SYSTEM, file: 'server/nb.mjs', effort: 'low' },
    flip: { system: FLIP_SYSTEM, rules: FLIP_RULES, schema: FLIP_SCHEMA, file: 'server/flip.mjs' },
    book: { system: BOOK_SYSTEM, rules: BOOK_RULES, schema: BOOK_SCHEMA, file: 'server/book.mjs' },
    side: { system: sides.채권자취소권.system, rules: SIDE_RULES, schema: SIDE_SCHEMA, file: 'server/side.mjs', effort: 'high' }
  },
  traps: TRAPS.map(([a, b, k]) => ({ a, b, kind: TRAP_KIND[k] })),
  terms, flipExamples, sides
};
fs.writeFileSync('assets/engine.json', JSON.stringify(out));
console.log(`engine.json: 판례 ${cases}개(${Object.entries(orders).map(([k, v]) => `${k} ${v}`).join(', ')}), 프롬프트 5개, 승패 구조 ${Object.entries(sides).map(([k, v]) => `${k} ${v.list.length}개`).join(', ')}, 함정 짝 ${TRAPS.length}개`);
