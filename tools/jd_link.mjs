#!/usr/bin/env node
// 엔진 ② 사건 묶기: 묶음 JSON 안의 판결문끼리 서로 가리키는 곳을 찾아 간선을 만든다(법제처 없이 판결문 글만으로).
// - 심급: 당사자 칸의 "원심판결 …"·"제1심판결 …"
// - 관련 사건: 본문에 다른 판결의 사건번호가 나오는 곳(문단 번호와 함께)
// 묶음에 없는 판결을 가리키면 "없는 판결"로 남긴다(법제처에서 받거나 업로드해야 한다).
// 사용: node tools/jd_link.mjs private/jd/<묶음id>.json
import fs from 'node:fs';
import { CASE_KINDS } from '../server/law.mjs';

const set = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const NO = new RegExp(`\\d{4}(?:${CASE_KINDS}|전고|전노|전도|초기|가단|가합|나)\\s?\\d{1,7}`, 'g');
const norm = s => s.replace(/\s/g, '');
const byNo = new Map(set.docs.map(d => [norm(d.no), d]));
// 판결 하나가 여러 번호를 함께 쓴다(2009고합6, 2009전고1 …). 그 번호들도 같은 판결로 본다.
for (const d of set.docs) for (const n of (d.cite || '').match(NO) || []) if (!byNo.has(norm(n))) byNo.set(norm(n), d);

const edges = [], missing = [];
for (const d of set.docs) {
  // 심급: 당사자 칸에서 "원심판결"·"제1심판결" 뒤의 첫 사건번호. 줄이 나뉘어 있으면 이어 붙인다.
  const meta = d.meta.join(' ');
  const m = /(원심판결|제1심판결)\s*(.+)/.exec(meta);
  if (m) {
    const n = (m[2].match(NO) || [])[0];
    const to = n && byNo.get(norm(n));
    if (to) edges.push({ kind: '심급', from: to.id, to: d.id, why: `${d.id} 당사자 칸 "${m[1]}" → ${n}` });
    else if (n) missing.push({ from: d.id, no: n, why: `${m[1]}(${m[2].slice(0, 40)})` });
  }
  // 관련 사건: 본문 문단에 나온 다른 판결의 사건번호
  for (const b of d.blocks) for (const n of new Set(b.text.match(NO) || [])) {
    const to = byNo.get(norm(n));
    if (!to || to.id === d.id) continue;
    edges.push({ kind: '언급', from: d.id, to: to.id, at: b.id, why: `${b.id}에 ${n}` });
  }
}
// 같은 두 판결 사이의 언급은 한 줄로 모은다
const seen = new Map();
for (const e of edges) { const k = `${e.kind}|${e.from}|${e.to}`; if (!seen.has(k)) seen.set(k, { ...e, at: [] }); const x = seen.get(k); if (e.at && !x.at.includes(e.at)) x.at.push(e.at); }
const out = [...seen.values()];
// 심급 사슬: 원심이 없는 판결부터 따라간다
const up = new Map(out.filter(e => e.kind === '심급').map(e => [e.from, e.to]));
const roots = set.docs.filter(d => !out.some(e => e.kind === '심급' && e.to === d.id));
const chains = roots.map(r => { const c = [r.id]; while (up.has(c[c.length - 1])) c.push(up.get(c[c.length - 1])); return c; });
// 같은 일을 적은 문단 후보: 서로 다른 판결의 두 문단이 같은 날짜(연·월·일)를 함께 적은 곳. 판결 선고일·당사자 칸은 뺀다.
const DATE = /(19|20)\d{2}\.\s?\d{1,2}\.\s?\d{1,2}\./g;
const ymdOf = s => [...new Set((s.match(DATE) || []).map(x => x.replace(/\s/g, '')))];
const judged = new Set(set.docs.map(d => d.date.replace(/\s/g, '')));
const dated = set.docs.flatMap(d => d.blocks.filter(b => b.kind === 'p' || b.kind === 'li').map(b => ({ doc: d.id, id: b.id, dates: ymdOf(b.text).filter(x => !judged.has(x)) })).filter(x => x.dates.length));
const same = [];
for (let i = 0; i < dated.length; i++) for (let j = i + 1; j < dated.length; j++) {
  const a = dated[i], b = dated[j];
  if (a.doc === b.doc) continue;
  const common = a.dates.filter(x => b.dates.includes(x));
  if (common.length) same.push({ a: a.id, b: b.id, dates: common });
}
console.log(JSON.stringify({ chains: chains.map(c => c.map(id => { const d = set.docs.find(x => x.id === id); return `${id} ${d.court} ${d.no}`; })), edges: out, missing, sameEvent: same }, null, 1));
