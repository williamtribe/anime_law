#!/usr/bin/env node
// 질문 기능(/api/ask)에 붙일 학습 자료를 장면별로 골라 sources/ask/<장면id>.txt로 만든다.
// 교재 쪽·강의 녹취·스터디 녹취에서 장면의 설명(ex)과 글자가 많이 겹치는 부분을 고른다.
// 원천 자료와 결과물은 모두 git에 올리지 않는다(sources/). 올리는 방법은 docs/LAUNCH.md.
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

// 영역별 원천 자료. 녹취는 [파일, 시작 글자, 끝 글자]로 잘라 쓴다(CLAUDE.md "원천 자료" 참고).
const DOMAINS = {
  dw: {
    book: { pdf: path.join(ROOT, 'sources/변리사-채권자대위.pdf'), first: 56 },
    lecture: [[path.join(ROOT, 'sources/정연석 변리사 민법의 정석 채권자대위.txt'), 0, 57500]],
    study: [[path.join(ROOT, 'sources/9.26.md'), 0, 12500]],
  },
  fr: {
    book: { pdf: path.join(UP, '변리사 민법의 정석-채권자취소권.pdf'), first: 71 },
    lecture: [[path.join(ROOT, 'sources/정연석 변리사 민법의 정석 채권자대위.txt'), 57000], [path.join(UP, '정연석 채권자취소.md'), 0]],
    study: [[path.join(ROOT, 'sources/9.21.md'), 0], [path.join(ROOT, 'sources/9.24.md'), 0], [path.join(ROOT, 'sources/9.25.md'), 0], [path.join(ROOT, 'sources/9.26.md'), 11500]],
  },
};
const CHUNK = 1600, STEP = 1300, TOP_CHUNKS = 5, TOP_PAGES = 3;
const CASE_RE = /\d{2,4}(?:다카|다|마|스|므|두|누|도|그|라|카)\d{1,7}/g;

const grams = s => { const t = s.replace(/[^가-힣]/g, ''); const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
const chunksOf = parts => parts.flatMap(([file, from, to]) => {
  const s = read(file).slice(from, to).replace(/\s+/g, ' '), out = [];
  for (let i = 0; i < s.length; i += STEP) out.push({ file, at: i, text: s.slice(i, i + CHUNK) });
  return out;
});
function pagesOf({ pdf, first }) {
  const n = +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }))[1];
  return Array.from({ length: n }, (_, i) => ({
    page: first + i,
    text: execFileSync('pdftotext', ['-layout', '-f', String(i + 1), '-l', String(i + 1), pdf, '-'], { encoding: 'utf8' }).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
  }));
}
// 흔한 글자 쌍은 덜, 드문 글자 쌍은 더 쳐 준다.
function ranker(items) {
  const gs = items.map(it => grams(it.text)), df = new Map();
  for (const g of gs) for (const k of g) df.set(k, (df.get(k) || 0) + 1);
  return (query, bonus = () => 0) => {
    const q = grams(query);
    return items.map((it, i) => {
      let s = 0;
      for (const k of q) if (gs[i].has(k)) s += Math.log(1 + items.length / df.get(k));
      return { it, s: s + bonus(it) };
    }).sort((a, b) => b.s - a.s);
  };
}

const html = read(path.join(ROOT, 'index.html')), ctx = {};
vm.createContext(ctx);
vm.runInContext(html.slice(html.indexOf('<script>') + 8, html.indexOf('/* ---------- 상태')) + ';this.UNITS=UNITS;', ctx);
const val = (x, f) => typeof x === 'function' ? x(f) : x;
const combos = facts => facts.reduce((r, ft) => r.flatMap(c => (ft.radio ? ft.radio.map(o => o.v) : [true, false]).map(v => ({ ...c, [ft.k]: v }))), [{}]);
// 사실 조합마다 설명이 달라지니 모든 조합의 글을 모은다.
function texts(sc) {
  const t = { s: new Set(), j: new Set(), p: new Set(), etc: new Set() };
  for (const f of combos(sc.facts)) {
    for (const k of ['s', 'j', 'p']) { const x = sc.ex && val(sc.ex[k], f); if (x) t[k].add(x); }
    const jd = sc.judge(f); t.etc.add(jd.head + ' ' + jd.body);
    for (const e of sc.edges(f)) if (e.label) t.etc.add(e.label);
  }
  for (const ft of sc.facts) for (const o of ft.radio || [ft]) t.etc.add(o.label || '');
  const join = k => [...t[k]].join('\n').replace(/\{[A-Z]\}/g, '');
  return { s: join('s'), j: join('j'), p: join('p'), etc: join('etc') };
}

const show = new Set(process.argv.slice(2));
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const data = {};
for (const [k, d] of Object.entries(DOMAINS)) {
  const pages = pagesOf(d.book), lecture = chunksOf(d.lecture), study = chunksOf(d.study);
  data[k] = { book: ranker(pages), lecture: ranker(lecture), study: ranker(study) };
}
const pickChunks = ranked => ranked.slice(0, TOP_CHUNKS).map(r => r.it).sort((a, b) => a.file.localeCompare(b.file) || a.at - b.at).map(c => c.text);
let total = 0, n = 0;
const bulk = [];
for (const u of ctx.UNITS) for (const sc of u.scenes) {
  const d = data[u.id.startsWith('fr') ? 'fr' : 'dw'], t = texts(sc);
  const head = `${u.title} ${sc.title} ${sc.cases}`, nos = sc.cases.match(CASE_RE) || [];
  const pages = d.book(`${head}\n${t.p}\n${t.j}\n${t.etc}`, pg => 40 * nos.filter(no => pg.text.replace(/\s/g, '').includes(no)).length)
    .slice(0, TOP_PAGES).map(r => r.it).sort((a, b) => a.page - b.page);
  const out = [
    `<교재 범위="${u.title} > ${sc.title}">`, ...pages.map(pg => `[교재 ${pg.page}쪽]\n${pg.text}`), '</교재>', '',
    '<강의녹취 주의="음성 인식이라 오자가 많아요">', ...pickChunks(d.lecture(`${head}\n${t.j || t.p}\n${t.etc}`)).map(c => `[발췌]\n${c}`), '</강의녹취>', '',
    '<스터디녹취 주의="음성 인식이라 오자가 많고 말투가 거칠어요">', ...pickChunks(d.study(`${head}\n${t.s || t.j}\n${t.etc}`)).map(c => `[발췌]\n${c}`), '</스터디녹취>',
  ].join('\n');
  fs.writeFileSync(path.join(OUT, sc.id + '.txt'), out);
  bulk.push({ key: 'scene:' + sc.id, value: out });
  total += out.length; n++;
  if (show.has(sc.id)) console.log(`\n===== ${u.id}/${sc.id} (${out.length}자, 교재 ${pages.map(p => p.page).join('·')}쪽) =====\n${out}`);
}
// wrangler kv bulk put에 그대로 넘기는 파일
fs.writeFileSync(path.join(OUT, '_bulk.json'), JSON.stringify(bulk));
console.log(`sources/ask/: 장면 ${n}개, 모두 ${total.toLocaleString()}자(장면당 평균 ${Math.round(total / n).toLocaleString()}자)`);
