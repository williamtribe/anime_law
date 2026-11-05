#!/usr/bin/env node
// 판결문 PDF(법원·엘박스·빅케이스에서 받은 것)를 문단 단위로 나눠 "판결문 학습"의 사건 묶음 JSON을 만든다.
// 사용: node tools/jd_parse.mjs <묶음id> "<제목>" 1심.pdf 2심.pdf 3심.pdf [--at=… --at-label=… --laws=…] > private/jd/<묶음id>.json
//   pdftotext(poppler)가 필요하다. 결과에는 판결문 원문이 들어 있으니 git에 올리지 않는다(private/는 .gitignore).
//   올리기: npx wrangler kv key put --remote --namespace-id=<ASK_SOURCES id> "jd:set:<묶음id>" --path private/jd/<묶음id>.json
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

// 옵션: --at=20081211(범행일, 조문을 이날 기준으로 본다) --at-label="범행 당시(2008. 12. 11.)" --laws="형법 제301조, 제10조, …" --context=판결문밖자료.json
//       --roles="1심,2심,3심,관련 민사 1심,관련 민사 2심"(파일 순서대로 각 판결의 자리)
const opt = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => { const i = a.indexOf('='); return [a.slice(2, i), a.slice(i + 1)]; }));
const [id, title, ...files] = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!id || !title || !files.length) { console.error('사용: node tools/jd_parse.mjs <묶음id> "<제목>" 판결.pdf …'); process.exit(1); }

// 줄 끝이 조사·어미·문장부호면 원래 띄어쓰기 자리에서 줄이 바뀐 것으로 보고, 아니면 단어 중간에서 끊긴 것으로 본다.
const SPACE_AFTER = /[.,;:?!’”'")\]}>]$|[은는이가을를에의로와과도서고며면게만다및등요]$/;
const HEAD = /^(\d{1,2}\.\s(?!\d)|\d{1,2}\)\s|[가-하]\)\s|[가-하]\.\s|\(\d{1,2}\)\s?|\([가-하]\)\s?|\([ivx]+\)\s?|[①-⑳]\s?)/;
const SECTION = /^(주\s*문|이\s*유|청구취지(?: 및 항소취지)?|미주|범죄사실|증거의 요지|범죄의 성부에 대한 판단|법령의 적용|양형의 이유|항소이유의 요지|판단|결론)$/;
const SENS = /음부|항문|성기|생식기|강간하|강간 하|기절|목을 졸|바지와 팬티|장기가|외상성 절단|빨도록|배변|장루|절제술|성폭행 내용/;   // 피해 내용이 자세한 문단(화면에서 접어 둔다)

function parse(file, n) {
  let raw = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' });
  const pages = +(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' })) || [])[1] || 0;
  // 빅케이스 쪽 꼬리말: "2026-04-14" / "판례 검색은 빅케이스" / "https://bigcase.ai/… 3 / 10"(다음 줄 글이 붙어 나온다)
  const foot = pages ? new RegExp(`https://bigcase\\.ai/\\S+\\s+\\d{1,3}\\s*/\\s*${pages}`) : null;
  const lines = raw.split('\n').map(l => l.replace(/^-\s*\d+\s*-\s*/, '').replace(/\f/g, '').replace(foot || /$^/, '').trimEnd())
    .filter(l => l.trim() && !/^-\s*\d+\s*-$/.test(l.trim()) && !/^\d{4}-\d{2}-\d{2}$/.test(l.trim()) && !/^판례 검색은 빅케이스$/.test(l.trim()) && !/^\[\d{1,2}\]$/.test(l.trim()));
  // 첫 줄들: "법원 날짜 선고 번호 판결" + "[죄명]"(엘박스) 또는 "… 판결" + "죄명·사건명"(빅케이스)
  const head = [];
  let crimes = '';
  if (lines.slice(0, 4).some(l => /^\[.*\]$/.test(l.trim()))) {
    while (lines.length && !/^\[.*\]$/.test(lines[0].trim())) head.push(lines.shift().trim());
    crimes = (lines.shift() || '').trim().replace(/^\[|\]$/g, '');
  } else {
    while (lines.length && head.length < 3) {
      const t = lines.shift().trim(); head.push(t);
      const m2 = /판결\s*(.*)$/.exec(t);
      if (m2) { crimes = m2[1] || (lines.shift() || '').trim(); head[head.length - 1] = t.replace(/(판결)\s*.*$/, '$1'); break; }
    }
  }
  const cite = head.join(' ').replace(/\s+/g, ' ');
  const m = /^(.+?)\s(\d{4}\.\s?\d{1,2}\.\s?\d{1,2}\.)\s선고\s(\S+?)[,\s]/.exec(cite) || [];
  const doc = { id: 'd' + n, court: m[1] || '', date: m[2] || '', no: m[3] || '', cite, crimes, meta: [], blocks: [] };
  // 주문 전까지는 당사자 칸(사건·피고인·검사·변호인·원심판결·판결선고)
  let i = 0;
  while (i < lines.length && !/^주\s*문$/.test(lines[i].trim())) {
    const t = lines[i].trim();
    const spaced = /^(\S\s){2,}\S$/.test(t);   // "수 원 지 방 법 원"·"제 8 형 사 부"처럼 글자 사이를 띈 머리글
    if (!spaced && !/^판\s*결$/.test(t)) doc.meta.push(t);
    i++;
  }
  let cur = null, k = 0;
  const push = (kind, text, extra = {}) => { cur = { id: `${doc.id}-${++k}`, kind, text, ...extra }; doc.blocks.push(cur); };
  for (; i < lines.length; i++) {
    const t = lines[i].trim();
    if (SECTION.test(t)) { push('h', t.replace(/\s+/g, ' ')); cur = null; continue; }
    if (/^[【\[](인정근거|인정증거)[】\]]/.test(t)) { push('src', t); continue; }   // 증거 목록은 작게
    if (/^판사|^대법관/.test(t)) { push('sign', t); cur = null; continue; }
    const hm = HEAD.exec(t);
    // "2008. 12.⏎22. 검찰" 처럼 날짜가 줄을 넘어간 것은 소제목이 아니다
    if (hm && cur && cur.kind === 'p' && /\d\.$/.test(cur.text) && /^\d/.test(hm[1])) { cur.text += ' ' + t; continue; }
    if (hm && hm[1].trim() === '1.' && /^1\.\s/.test(t) && doc.blocks.some(b => b.kind === 'h' && /증거의 요지|법령의 적용/.test(b.text))
        && !doc.blocks.slice().reverse().find(b => b.kind === 'h' && !/^1\./.test(b.text) && b.kind !== 'li')?.text.match(/범죄의 성부|양형의 이유/)) {
      push('li', t);   // 증거의 요지·법령의 적용의 "1. …" 목록
      continue;
    }
    if (hm) {
      const short = t.length <= 40 && !/[다음]\.$/.test(t);
      push(short ? 'h' : 'p', t, { mark: hm[1].trim() });
      if (short) cur = null;
      continue;
    }
    if (cur && cur.kind === 'li' && /^[가-힣·\s]+?(법률|법)\s*제\d+조/.test(t)) { cur.text += ' — ' + t; continue; }   // "1. 심신미약감경" 다음 줄의 적용 법조
    if (cur && (cur.kind === 'p' || cur.kind === 'li' || cur.kind === 'src')) { cur.text += (SPACE_AFTER.test(cur.text) ? ' ' : '') + t; continue; }
    push('p', t);
  }
  for (const b of doc.blocks) if (SENS.test(b.text)) b.sens = true;
  doc.file = path.basename(file);
  return doc;
}

const roles = (opt.roles || '').split(',').map(x => x.trim());
const docs = files.map((f, n) => Object.assign(parse(f, n + 1), { role: roles[n] || '' }));
// --context=파일.json: 판결문 밖 자료(언론 보도 등, 출처 확인한 것만) [{id:'c1', text, src, url}]
const context = opt.context ? JSON.parse(fs.readFileSync(opt.context, 'utf8')) : [];
process.stdout.write(JSON.stringify({ id, title, at: opt.at || '', atLabel: opt['at-label'] || '', laws: opt.laws || '', context, made: new Date().toISOString().slice(0, 10), docs }, null, 1));
