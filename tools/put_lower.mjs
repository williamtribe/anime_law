#!/usr/bin/env node
// 법제처에 없는 하급심 판결문을 직접 넣는다: 붙여 넣은 글을 확인하고 KV lower:<하급심 사건번호>에 올린 뒤, 그 대법원 판례의 저장된 카드를 지운다(다시 만들면 반영).
// 사용: node tools/put_lower.mjs <대법원 사건번호> <판결문.txt> [--level=제1심] [--src=슈퍼로이어]
//   원심: 대법원 판결의 【원심판결】 줄과 사건번호·선고일이 같아야 한다.
//   제1심: 먼저 넣은 원심 글(private/lower/<원심번호>.txt)의 제1심판결 줄과 같아야 한다.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { lowerRef } from '../server/card.mjs';
import { dir, scCase, dateKey, onLawGo, wr } from './lower_common.mjs';

const [sc, file] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const opt = k => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1];
const level = opt('level') || '원심', src = opt('src') || '슈퍼로이어';
const fail = m => { console.error('✗ ' + m); process.exit(1); };
if (!sc || !file) fail('사용: node tools/put_lower.mjs <대법원 사건번호> <판결문.txt> [--level=제1심]');
const top = scCase(sc); if (!top) fail(`${sc}의 대법원 판결문이 assets/cases에 없어요.`);
let ref;
if (level === '원심') ref = lowerRef(top.text, '원심판결');
else {
  const o = lowerRef(top.text, '원심판결');
  const otxt = o && path.join(dir, o.no + '.txt');
  if (!otxt || !fs.existsSync(otxt)) fail(`제1심을 넣으려면 원심(${o && o.no}) 판결문을 먼저 넣어야 해요. 법제처에 원심이 있으면 제1심도 법제처에서 찾아요.`);
  ref = lowerRef(fs.readFileSync(otxt, 'utf8'), '제1심판결');
}
if (!ref || !ref.no) fail(`${level} 줄을 찾지 못했어요.`);
const raw = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
// 확인: 사건번호와 선고일이 글에 있어야 한다(다른 판결을 붙여 넣는 실수를 막는다)
if (!raw.replace(/\s/g, '').includes(ref.no)) fail(`붙여 넣은 글에 사건번호 ${ref.no}가 없어요. 다른 판결이 아닌지 확인해 주세요.`);
const dates = [...raw.matchAll(/(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\./g)].map(m => dateKey(m[0]));
if (!dates.includes(ref.date)) fail(`붙여 넣은 글에 선고일 ${ref.date}이 없어요(${ref.courtName}). 같은 번호의 다른 법원 판결일 수 있어요.`);
if (raw.length < 300) fail(`글이 너무 짧아요(${raw.length}자). 판결문 전체(주문·이유)를 복사했는지 확인해 주세요.`);
if (!/주\s*문/.test(raw) || !/이\s*유/.test(raw)) fail('글에 "주문"이나 "이유"가 없어요. 판결문 전체를 복사했는지 확인해 주세요.');

fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, ref.no + '.txt'), raw);
const d = ref.date;
const entry = { court: ref.courtName, date: `${d.slice(0, 4)}. ${+d.slice(4, 6)}. ${+d.slice(6)}.`, no: ref.no, raw, src, sc, level };
let list = [];
try { list = JSON.parse(wr(['get', 'lower:' + ref.no])); } catch (e) {}
list = (Array.isArray(list) ? list : []).filter(e => dateKey(e.date) !== d).concat(entry);
const tmp = path.join(os.tmpdir(), `lower-${Date.now()}.json`);
fs.writeFileSync(tmp, JSON.stringify(list));
wr(['put', 'lower:' + ref.no, '--path', tmp]); fs.unlinkSync(tmp);
try { wr(['delete', 'card:v1:' + sc]); } catch (e) {}
console.log(`✓ ${level} ${ref.courtName} ${entry.date} 선고 ${ref.no} (${raw.length}자)를 올렸어요. ${sc}의 저장된 카드를 지웠으니 카드 화면에서 다시 만들면 반영돼요.`);
if (level === '원심') {
  const f = lowerRef(raw, '제1심판결');
  if (!f || !f.no) console.log('제1심: 원심 글에서 제1심판결 줄을 찾지 못했어요.');
  else console.log(`제1심: ${f.courtName} ${f.date} 선고 ${f.no} → 법제처에 ${(await onLawGo(f).catch(() => false)) ? '있어요(따로 넣지 않아도 돼요)' : '없어요. 넣으려면 --level=제1심'}`);
}
