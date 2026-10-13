#!/usr/bin/env node
// 질문용 학습 자료의 첫 묶음을 내 컴퓨터의 원천 자료로 만든다 → sources/ask/_bulk.json (git 제외).
// 자료 원문(doc:), 장면별 묶음(scene:), 엮은 기록(meta)을 한 파일에 담아 `wrangler kv bulk put`으로 올린다(docs/LAUNCH.md).
// 묶음은 index.html의 ragBundles()로 만들어 화면의 "질문 자료 관리"와 결과가 같다.
// 주의: 올리면 KV의 장면 묶음을 덮어쓴다. 화면에서 자료를 더 올린 뒤에는 이 스크립트 대신 화면의 "장면에 다시 엮기"를 쓴다.
// 사용: node tools/build_ask_sources.mjs [장면id …]   (장면id를 주면 고른 결과를 화면에도 보여 준다)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const UP = path.join(ROOT, '..');
const OUT = path.join(ROOT, 'sources', 'ask');
const read = p => fs.readFileSync(p, 'utf8');
function pdfPages(pdf, first) {
  const n = +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }))[1];
  return Array.from({ length: n }, (_, i) => ({
    page: first + i,
    text: execFileSync('pdftotext', ['-layout', '-f', String(i + 1), '-l', String(i + 1), pdf, '-'], { encoding: 'utf8' }).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
  }));
}

// 교재는 '자료 읽기'에서 원본을 넘겨 볼 수 있게 PDF도 10MB 조각(sources/ask/pdf/<id>.<n>)으로 잘라 둔다(화면에서 올릴 때와 같은 방식).
const PART = 10 * 1024 * 1024, PARTS = [];
function book(id, title, pdf, first) {
  const buf = fs.readFileSync(pdf), parts = Math.ceil(buf.length / PART);
  for (let n = 0; n < parts; n++) PARTS.push({ key: `pdf:${id}:${n}`, file: `${id}.${n}`, buf: buf.subarray(n * PART, (n + 1) * PART) });
  return { id, kind: 'book', title, pages: pdfPages(pdf, first), pdf: { parts, size: buf.length } };
}

// 제목은 화면에 보이니 실명을 쓰지 않는다.
const DOCS = [
  { id: 'study-0921', kind: 'study', title: '9월 21일 채권자취소', text: read(path.join(ROOT, 'sources/9.21.md')) },
  { id: 'study-0924', kind: 'study', title: '9월 24일 채권자취소', text: read(path.join(ROOT, 'sources/9.24.md')) },
  { id: 'study-0925', kind: 'study', title: '9월 25일 채권자취소', text: read(path.join(ROOT, 'sources/9.25.md')) },
  { id: 'study-0926', kind: 'study', title: '9월 26일 대위 복습·채권자취소', text: read(path.join(ROOT, 'sources/9.26.md')) },
  { id: 'lecture-dw', kind: 'lecture', title: '채권자대위', text: read(path.join(ROOT, 'sources/정연석 변리사 민법의 정석 채권자대위.txt')) },
  { id: 'lecture-fr', kind: 'lecture', title: '채권자취소', text: read(path.join(UP, '정연석 채권자취소.md')) },
  book('book-dw', '채권자대위 56–71쪽', path.join(ROOT, 'sources/변리사-채권자대위.pdf'), 56),
  book('book-fr', '채권자취소 71–109쪽', path.join(UP, '변리사 민법의 정석-채권자취소권.pdf'), 71),
];

const html = read(path.join(ROOT, 'index.html')), ctx = {};
vm.createContext(ctx);
vm.runInContext(html.slice(html.indexOf('<script>') + 8, html.indexOf('/* ---------- 상태')) + ';this.ragBundles=ragBundles;', ctx);
const b = ctx.ragBundles(DOCS), ids = Object.keys(b.scenes), now = new Date().toISOString();

const bulk = DOCS.map(({ id, ...doc }) => {
  const chars = doc.pages ? doc.pages.reduce((n, p) => n + p.text.length, 0) : doc.text.length;
  return { key: 'doc:' + id, value: JSON.stringify(doc), metadata: { kind: doc.kind, title: doc.title, chars, added: now, ...(doc.pages ? { pages: doc.pages.length } : {}), ...(doc.pdf ? { pdf: doc.pdf.parts } : {}) } };
});
for (const id of ids) bulk.push({ key: 'scene:' + id, value: b.scenes[id] });
bulk.push({ key: 'meta', value: JSON.stringify({ built: now, hash: b.hash, docs: DOCS.map(d => d.id), scenes: ids.length }) });

fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, '_bulk.json'), JSON.stringify(bulk));
fs.mkdirSync(path.join(OUT, 'pdf'));
for (const p of PARTS) fs.writeFileSync(path.join(OUT, 'pdf', p.file), p.buf);
// PDF 조각은 값이 커서 하나씩 올린다.
fs.writeFileSync(path.join(OUT, 'put_pdf.sh'), '#!/usr/bin/env bash\n# 사용: bash sources/ask/put_pdf.sh <namespace-id>\nset -euo pipefail\ncd "$(dirname "$0")"\n'
  + PARTS.map(p => `npx wrangler kv key put '${p.key}' --path 'pdf/${p.file}' --namespace-id "$1" --remote`).join('\n') + '\n');
for (const id of process.argv.slice(2)) console.log(`\n===== ${id} (${(b.scenes[id] || '').length}자) =====\n${b.scenes[id]}`);
const total = ids.reduce((n, id) => n + b.scenes[id].length, 0);
console.log(`sources/ask/_bulk.json: 자료 ${DOCS.length}건, 장면 ${ids.length}개(장면당 평균 ${Math.round(total / ids.length).toLocaleString()}자), PDF 조각 ${PARTS.length}개`);
