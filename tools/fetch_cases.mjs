#!/usr/bin/env node
// index.html에 나오는 모든 사건번호의 판결문을 법제처에서 받아 assets/cases/에 저장한다.
// 법제처는 등록된 IP에서 온 요청만 받으므로, open.law.go.kr 신청 정보에 이 컴퓨터의 공인 IP를 넣고 돌린다.
// 사용: LAW_OC=내아이디 node tools/fetch_cases.mjs   (.dev.vars에 LAW_OC가 있으면 그것을 쓴다)
//       이미 받은 파일은 건너뛴다. 다시 받으려면 --force
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCase, caseFile, CASE_KINDS } from '../server/law.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'assets', 'cases');
let oc = process.env.LAW_OC;
if (!oc) try { oc = (/^LAW_OC=(.+)$/m.exec(fs.readFileSync(path.join(root, '.dev.vars'), 'utf8')) || [])[1]; } catch (e) {}
if (!oc) { console.error('LAW_OC가 없어요. LAW_OC=… node tools/fetch_cases.mjs 로 실행해 주세요.'); process.exit(1); }

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const nos = [...new Set([...html.matchAll(/cases:'([^']*)'/g)].flatMap(m => m[1].match(new RegExp(`\\d{2,4}(?:${CASE_KINDS})\\d{1,7}`, 'g')) || []))].sort();
const only = process.argv.slice(2).filter(a => !a.startsWith('--')), force = process.argv.includes('--force');
const todo = only.length ? only : nos;
fs.mkdirSync(dir, { recursive: true });

let got = 0, skip = 0; const miss = [];
for (const no of todo) {
  const file = path.join(dir, caseFile(no));
  if (!force && fs.existsSync(file)) { skip++; continue; }
  try {
    const d = await fetchCase(no, oc.trim());
    if (!d) { miss.push(no + ' (법제처에 없음)'); continue; }
    fs.writeFileSync(file, JSON.stringify(d));
    got++; process.stdout.write(`${no} `);
  } catch (e) {
    miss.push(`${no} (${e.message})`);
    if (/검증에 실패/.test(e.message)) { console.error('\n' + e.message + '\n→ open.law.go.kr 신청 정보의 "서버장비의 IP주소"에 이 컴퓨터의 공인 IP를 추가해 주세요.'); break; }
  }
  await new Promise(r => setTimeout(r, 300));
}
console.log(`\n받음 ${got} · 이미 있음 ${skip} · 실패 ${miss.length} (전체 ${todo.length})`);
if (miss.length) console.log(miss.join('\n'));
