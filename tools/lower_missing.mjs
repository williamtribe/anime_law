#!/usr/bin/env node
// 교재 판례 중 원심 판결이 법제처에 없는 것을 찾아 private/lower/missing.json에 적는다(판결문이 짧은 대법원 판결부터).
// 이미 직접 넣은 것(private/lower/<사건번호>.txt)은 뺀다. 확인 결과는 private/lower/check.json에 남겨 다시 돌릴 때 건너뛴다.
// 사용: node tools/lower_missing.mjs [--recheck]
import fs from 'node:fs';
import path from 'node:path';
import { lowerRef } from '../server/card.mjs';
import { root, dir, onLawGo } from './lower_common.mjs';

fs.mkdirSync(dir, { recursive: true });
const checkFile = path.join(dir, 'check.json');
let check = {};
try { if (!process.argv.includes('--recheck')) check = JSON.parse(fs.readFileSync(checkFile, 'utf8')); } catch (e) {}
const rows = [];
for (const f of fs.readdirSync(path.join(root, 'assets', 'cases'))) {
  const c = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'cases', f), 'utf8'));
  const ref = lowerRef(c.text, '원심판결');
  if (ref && ref.no) rows.push({ sc: c.no, scLen: String(c.text || '').length, level: '원심', ...ref });
}
let n = 0;
for (const r of rows) {
  const k = `${r.no}|${r.court}|${r.date}`;
  if (!(k in check)) {
    try { check[k] = await onLawGo(r); } catch (e) { console.error(r.no, e.message); continue; }
    if (++n % 20 === 0) { fs.writeFileSync(checkFile, JSON.stringify(check)); process.stdout.write(`${n} `); }
    await new Promise(t => setTimeout(t, 250));
  }
  r.lawgo = check[k];
}
fs.writeFileSync(checkFile, JSON.stringify(check));
const missing = rows.filter(r => r.lawgo === false && !fs.existsSync(path.join(dir, r.no + '.txt'))).sort((a, b) => a.scLen - b.scLen)
  .map(({ sc, scLen, level, courtName, court, date, no, line }) => ({ sc, scLen, level, courtName, court, date, no, line }));
fs.writeFileSync(path.join(dir, 'missing.json'), JSON.stringify(missing, null, 1));
console.log(`\n원심 ${rows.length}개 중 법제처에 있음 ${rows.filter(r => r.lawgo).length}개, 없음 ${rows.filter(r => r.lawgo === false).length}개. 직접 넣어야 할 것 ${missing.length}개 → private/lower/missing.json`);
