#!/usr/bin/env node
// index.html의 장면에서 사건번호 → [{장면 id, 장면 제목, 단원, 소단원, 교재 쪽}] 목록을 만든다(판례 카드가 교재와 앱 장면으로 잇는 데 쓴다).
// 사용: node tools/case_index.js   → assets/case-index.json
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const start = html.indexOf('<script>'), end = html.indexOf('/* ---------- 상태');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(html.slice(start + 8, end) + ';this.UNITS=UNITS;', ctx);
// index.html의 BOOKS(상태 주석 아래)와 같은 갈래: 소단원 id 앞글자 → 단원
const CH = [['fr', '채권자취소권'], ['as', '채권양도'], ['du', '채무인수'], ['pm', '변제'], ['sg', '상계'], ['ot', '기타 소멸사유'], ['mu', '수인의 채권관계'],
  ['cs', '계약의 성립'], ['dh', '동시이행항변권'], ['wb', '위험부담'], ['tp', '제3자를 위한 계약'], ['hj', '계약의 해제'], ['gf', '증여'], ['mm', '매매']];
const chapter = id => (CH.find(([p]) => new RegExp(`^${p}\\d`).test(id)) || [0, '채권자대위권'])[1];
const KINDS = fs.readFileSync(path.join(root, 'jd-core.mjs'), 'utf8').match(/export const CASE_KINDS = '([^']+)'/);
const NO = new RegExp(`\\d{2,4}(?:${KINDS ? KINDS[1] : '다|다카|마|스|그'})\\d{1,7}`, 'g');
const out = {};
for (const u of ctx.UNITS) for (const sc of u.scenes) {
  const cases = String(sc.cases || '');
  const pages = (cases.match(/\d{2,3}(?:[–-]\d{2,3})?쪽/g) || []).join(' · ');
  for (const no of new Set(cases.match(NO) || [])) (out[no] = out[no] || []).push({ scene: sc.id, title: sc.title, chapter: chapter(u.id), unit: u.title, pages });
}
fs.writeFileSync(path.join(root, 'assets', 'case-index.json'), JSON.stringify(out));
console.log(`사건번호 ${Object.keys(out).length}개 → assets/case-index.json`);
