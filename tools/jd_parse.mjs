#!/usr/bin/env node
// 판결문 PDF(법원·엘박스·빅케이스에서 받은 것)를 문단 단위로 나눠 "판결문 학습"의 사건 묶음 JSON을 만든다. 나누는 규칙은 jd-core.mjs(브라우저와 같은 코드).
// 사용: node tools/jd_parse.mjs <묶음id> "<제목>" 1심.pdf 2심.pdf 3심.pdf [--at=… --at-label=… --laws=… --context=… --roles=…] > private/jd/<묶음id>.json
//   pdftotext·pdfinfo(poppler)가 필요하다. 결과에는 판결문 원문이 들어 있으니 git에 올리지 않는다(private/는 .gitignore).
//   올리기: npx wrangler kv key put --remote --namespace-id=<ASK_SOURCES id> "jd:set:<묶음id>" --path private/jd/<묶음id>.json
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { parseText } from '../jd-core.mjs';

// 옵션: --at=20081211(범행일, 조문을 이날 기준으로 본다) --at-label="범행 당시(2008. 12. 11.)" --laws="형법 제301조, 제10조, …" --context=판결문밖자료.json
//       --roles="1심,2심,3심,관련 민사 1심,관련 민사 2심"(파일 순서대로 각 판결의 자리)
const opt = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => { const i = a.indexOf('='); return [a.slice(2, i), a.slice(i + 1)]; }));
const [id, title, ...files] = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!id || !title || !files.length) { console.error('사용: node tools/jd_parse.mjs <묶음id> "<제목>" 판결.pdf …'); process.exit(1); }

const roles = (opt.roles || '').split(',').map(x => x.trim());
const docs = files.map((file, n) => {
  const raw = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' });
  const pages = +(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' })) || [])[1] || 0;
  return Object.assign(parseText(raw, { id: 'd' + (n + 1), pages }), { file: path.basename(file), role: roles[n] || '' });
});
// --context=파일.json: 판결문 밖 자료(언론 보도 등, 출처 확인한 것만) [{id:'c1', text, src, url}]
const context = opt.context ? JSON.parse(fs.readFileSync(opt.context, 'utf8')) : [];
process.stdout.write(JSON.stringify({ id, title, at: opt.at || '', atLabel: opt['at-label'] || '', laws: opt.laws || '', context, made: new Date().toISOString().slice(0, 10), docs }, null, 1));
