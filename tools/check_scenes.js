#!/usr/bin/env node
// 모든 장면의 모든 체크박스·선택지 조합으로 roles/edges/judge/ex를 호출해 오류를 보고한다.
// 사용: node tools/check_scenes.js   (오류가 있으면 종료 코드 1)
const fs = require('fs'), path = require('path'), vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('<script>'), end = html.indexOf('/* ---------- 상태');
if (start < 0 || end < 0) { console.error('<script> 또는 "/* ---------- 상태" 주석을 찾지 못했어요.'); process.exit(1); }
const ctx = {};
vm.createContext(ctx);
vm.runInContext(html.slice(start + 8, end) + ';this.UNITS=UNITS;this.POS=POS;this.castOf=castOf;this.HINTS=HINTS;', ctx);
const { UNITS, POS, castOf, HINTS } = ctx;

const KINDS = ['claim', 'real', 'act', 'direct', 'dead'];
const TONES = ['ok', 'kak', 'gi', 'note'];
const TOK = /\{([A-Z])\}/g;
const val = (x, f) => typeof x === 'function' ? x(f) : x;

function combos(facts) {
  let r = [{}];
  for (const ft of facts) {
    const vs = ft.radio ? ft.radio.map(o => o.v) : [true, false];
    r = r.flatMap(c => vs.map(v => ({ ...c, [ft.k]: v })));
  }
  return r;
}

const errors = [];
let total = 0;
const ids = new Set();

for (const u of UNITS) for (const sc of u.scenes) {
  const where = `${u.id}/${sc.id}`;
  if (ids.has(sc.id)) errors.push(`${where}: 장면 id가 중복돼요`);
  ids.add(sc.id);
  for (const ft of sc.facts) {
    if (!ft.radio && typeof ft.def !== 'boolean') errors.push(`${where}: ${ft.k} 체크박스의 def가 boolean이 아니에요`);
    if (ft.radio && !ft.radio.some(o => o.v === ft.def)) errors.push(`${where}: ${ft.k} 선택지의 def가 목록에 없어요`);
  }
  for (const f of combos(sc.facts)) {
    total++;
    const at = `${where} ${JSON.stringify(f)}`;
    const err = m => errors.push(`${at}: ${m}`);
    try {
      const roles = val(sc.roles, f);
      if (!roles || typeof roles !== 'object') { err('roles가 객체가 아니에요'); continue; }
      const has = k => Object.prototype.hasOwnProperty.call(roles, k);
      for (const k of Object.keys(roles)) if (!POS[k]) err(`POS에 없는 배역 ${k}`);
      const toks = (s, what) => {
        if (typeof s !== 'string') return;
        for (const m of s.matchAll(TOK)) if (!has(m[1])) err(`${what}에 없는 배역 {${m[1]}}`);
        // 자동 조사 변환은 이/가·은/는·을/를·과/와·으로/로만 한다. 받침에 따라 바뀌어야 하는 다른 말은 이름 뒤에 바로 붙이지 않는다.
        for (const m of s.matchAll(/\{[A-Z]\}(이에요|예요|이고|이다|이랑|랑|이야|야|아)(?![가-힣])/g)) err(`${what}: "${m[0]}"는 받침에 따라 틀려요`);
      };
      for (const k of Object.keys(roles)) toks(roles[k], `roles.${k}`);
      const hint = castOf(u, sc, f);
      for (const k of Object.keys(hint)) {
        if (!has(k)) err(`cast에 없는 배역 ${k}`);
        if (!HINTS.includes(hint[k])) err(`cast.${k} "${hint[k]}"`);
      }
      for (const ft of sc.facts) {
        if (ft.show && !ft.show(f)) continue;
        if (ft.radio) ft.radio.forEach(o => toks(o.label, `선택지 ${ft.k}`)); else toks(ft.label, `체크박스 ${ft.k}`);
      }
      const edges = val(sc.edges, f);
      if (!Array.isArray(edges)) err('edges가 배열이 아니에요');
      else edges.forEach((e, i) => {
        if (!has(e.a) || !has(e.b)) err(`edges[${i}] ${e.a}→${e.b}: 없는 배역`);
        if (!KINDS.includes(e.kind)) err(`edges[${i}] kind "${e.kind}"`);
        if (typeof e.label !== 'string') err(`edges[${i}] label이 문자열이 아니에요`);
        toks(e.label, `edges[${i}].label`);
      });
      const j = sc.judge(f);
      if (!j || !TONES.includes(j.tone)) err(`judge tone "${j && j.tone}"`);
      else { toks(j.head, 'judge.head'); toks(j.body, 'judge.body'); }
      const ex = sc.ex || {};
      let shown = 0;
      for (const k of ['s', 'j', 'p', 'sfix']) {
        if (!(k in ex)) continue;
        const t = val(ex[k], f);
        if (t != null && typeof t !== 'string') err(`ex.${k}가 문자열·null이 아니에요`);
        if (t && k !== 'sfix') shown++;
        toks(t, `ex.${k}`);
      }
      if (!shown) err('보여 줄 설명 탭이 없어요');
    } catch (e) { err(`예외 ${e.message}`); }
  }
}

if (errors.length) {
  console.log(errors.slice(0, 50).join('\n'));
  if (errors.length > 50) console.log(`… 외 ${errors.length - 50}건`);
  console.log(`\n실패: ${total}개 조합 중 오류 ${errors.length}건`);
  process.exit(1);
}
console.log(`통과: ${UNITS.length}개 단원, ${ids.size}개 장면, ${total}개 조합`);
