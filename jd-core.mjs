// 판결문 학습 엔진의 코드 부품(LLM 없음). 브라우저(notebook.html)와 node 도구(tools/jd_parse.mjs·jd_link.mjs), 서버(server/law.mjs)가 함께 쓴다.
//   parseText  ① 구조 파싱: 판결문 글(pdftotext -raw·pdf.js·법제처 전문) → 문단 트리
//   lawGoText  법제처 /api/case 응답 → parseText가 읽는 글
//   linkDocs   ② 사건 묶기: 심급 사슬, 관련 사건 언급, 없는 판결, 같은 날짜를 적은 문단 후보
//   eventsOf   ③ 연대기: 판결문 문단에 적힌 날짜마다 사건 하나(근거 문단과 함께)

// 사건 부호. index.html의 CASE_RE도 함께 고친다.
export const CASE_KINDS = '다카|다|나|가합|가단|가소|재다|마|스|므|르|브|느|두|누|구합|구단|도|노|고합|고단|고정|고약|그|라|카합|카단|카|후|허';
// 판결문 글 속의 사건번호(부착명령·배상명령 같은 딸린 사건 번호까지)
export const NO_IN_TEXT = new RegExp(`\\d{4}(?:헌[가나다라마바사아]|${CASE_KINDS}|전고|전노|전도|초기)\\s?\\d{1,7}`, 'g');
const norm = s => String(s || '').replace(/\s/g, '');

// 줄 끝이 조사·어미·문장부호면 원래 띄어쓰기 자리에서 줄이 바뀐 것으로 보고, 아니면 단어 중간에서 끊긴 것으로 본다.
const SPACE_AFTER = /[.,;:?!’”'")\]}>]$|[은는이가을를에의로와과도서고며면게만다및등요]$/;
const HEAD = /^(\d{1,2}\.\s(?!\d)|\d{1,2}\)\s|[가-하]\)\s|[가-하]\.\s|\(\d{1,2}\)\s?|\([가-하]\)\s?|\([ivx]+\)\s?|[①-⑳]\s?)/;
const SECTION = /^(주\s*문|이\s*유|청구취지(?: 및 항소취지)?|미주|범죄사실|증거의 요지|범죄의 성부에 대한 판단|법령의 적용|양형의 이유|항소이유의 요지|판단|결론)$/;
// 범행·피해 내용이 자세한 문단(화면에서 접어 두고, 이야기와 답에 옮기지 않는다)
// 낱말 속에 우연히 든 글자(말소등"기절"차, 녹"음부"분)에 걸리지 않게 앞뒤를 좁힌다
export const SENS = /(?<!녹)음부|항문|성기(?=[를의가에])|생식기|강간하|강간 하|(?<!등)기절(?=[시하했한케])|목을 졸|바지와 팬티|장기가|외상성 절단|빨도록|배변|장루|절제술|성폭행 내용/;
const DATE = /(19|20)\d{2}\.\s?\d{1,2}\.\s?\d{1,2}\./g;
export const ymd = s => { const m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(String(s || '')); return m ? `${m[1]}. ${+m[2]}. ${+m[3]}.` : ''; };
export const dateKey = s => { const m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(String(s || '')); return m ? m[1] + m[2].padStart(2, '0') + m[3].padStart(2, '0') : ''; };

// ① 구조 파싱. raw: 줄마다 끊긴 판결문 글. opts.pages: 쪽수(빅케이스 꼬리말 지우기), opts.paragraphLines: 한 줄이 한 문단인 글(법제처 전문)
export function parseText(raw, { id = 'd1', pages = 0, paragraphLines = false } = {}) {
  // 빅케이스 쪽 꼬리말: "2026-04-14" / "판례 검색은 빅케이스" / "https://bigcase.ai/… 3 / 10"(다음 줄 글이 붙어 나온다)
  const foot = pages ? new RegExp(`https://bigcase\\.ai/\\S+\\s+\\d{1,3}\\s*/\\s*${pages}`) : null;
  // pdf.js는 꼬리말을 본문 줄 사이에 섞어 읽으니, 줄로 자르기 전에 글 전체에서 먼저 지운다
  raw = String(raw).replace(/\d{4}-\d{2}-\d{2}\s*판례 검색은 빅케이스\s*/g, '')
    .replace(pages ? new RegExp(`https://bigcase\\.ai/\\S+\\s+\\d{1,3}\\s*/\\s*${pages}`, 'g') : /$^/, '');
  const lines = String(raw).split('\n').map(l => l.replace(/^-\s*\d+\s*-\s*/, '').replace(/\f/g, '').replace(foot || /$^/, '').trimEnd())
    .filter(l => l.trim() && !/^-\s*\d+\s*-$/.test(l.trim()) && !/^\d{4}-\d{2}-\d{2}$/.test(l.trim()) && !/^판례 검색은 빅케이스$/.test(l.trim()) && !/^\[\d{1,2}\]$/.test(l.trim()));
  // 첫 줄들: "법원 날짜 선고 번호 판결" + "[죄명]"(엘박스) 또는 "… 판결" + "죄명·사건명"(빅케이스·법제처)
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
  const doc = { id, court: m[1] || '', date: m[2] || '', no: m[3] || '', cite, crimes, meta: [], blocks: [] };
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
    if (!paragraphLines && cur && (cur.kind === 'p' || cur.kind === 'li' || cur.kind === 'src')) { cur.text += (SPACE_AFTER.test(cur.text) ? ' ' : '') + t; continue; }
    push('p', t);
  }
  for (const b of doc.blocks) if (SENS.test(b.text)) b.sens = true;
  return doc;
}

// 법제처 /api/case 응답({court, date, no, name, text}) → parseText가 읽는 글. 전문은 "【주    문】"처럼 칸 이름을 괄호로 적고 한 줄이 한 문단이다.
export function lawGoText(c) {
  const out = [`${c.court} ${c.date} 선고 ${c.no} 판결`, c.name || ''];
  for (const raw of String(c.text || '').split('\n')) {
    const m = /^\s*【\s*([^】]+?)\s*】\s*(.*)$/.exec(raw);
    if (!m) { out.push(raw); continue; }
    const label = m[1].replace(/\s+/g, '');
    if (label === '주문' || label === '이유') { out.push(label === '주문' ? '주 문' : '이 유'); if (m[2].trim()) out.push(m[2]); }
    else out.push(`${label} ${m[2]}`.trim());   // 당사자 칸: "원심판결 대전지법 …"
  }
  return out.join('\n');
}

// 사건 종류(연대기의 줄). 부호로 정한다.
export function laneOf(no) {
  const k = (/\d{2,4}\s?([가-힣]+)\d/.exec(norm(no)) || [])[1] || '';
  if (/^헌/.test(k)) return '헌재';
  if (/^(도|노|고합|고단|고정|고약|감도|전고|전노|전도|초기)$/.test(k)) return '형사';
  if (/^(두|누|구합|구단)$/.test(k)) return '행정';
  if (/^(므|르|브|느|스|드)$/.test(k)) return '가사';
  if (/^(후|허)$/.test(k)) return '특허';
  return '민사';
}

// ② 사건 묶기: 판결문 글만으로 서로 가리키는 곳을 찾는다(법제처 없이).
export function linkDocs(docs) {
  const byNo = new Map(docs.map(d => [norm(d.no), d]));
  // 판결 하나가 여러 번호를 함께 쓴다(2009고합6, 2009전고1 …). 그 번호들도 같은 판결로 본다.
  for (const d of docs) for (const n of (d.cite || '').match(NO_IN_TEXT) || []) if (!byNo.has(norm(n))) byNo.set(norm(n), d);
  const edges = [], missing = [];
  for (const d of docs) {
    // 심급: 당사자 칸에서 "원심판결"·"제1심판결" 뒤의 첫 사건번호와, 그 앞의 법원 이름(빠진 판결을 찾을 때 쓴다)
    const meta = d.meta.join(' ');
    const m = /(원심판결|제1심판결)\s*(.+)/.exec(meta);
    if (m) {
      const n = (m[2].match(NO_IN_TEXT) || [])[0];
      const to = n && byNo.get(norm(n));
      if (to) edges.push({ kind: '심급', from: to.id, to: d.id, why: `${d.id} 당사자 칸 "${m[1]}" → ${n}`, at: [] });
      else if (n) missing.push({ from: d.id, no: norm(n), court: (/^(.+?)\s*\d{4}\./.exec(m[2]) || [])[1] || '', why: `${m[1]} ${m[2].slice(0, 50)}` });
    }
    // 관련 사건: 본문 문단에 나온 다른 판결의 사건번호
    for (const b of d.blocks) for (const n of new Set(b.text.match(NO_IN_TEXT) || [])) {
      const to = byNo.get(norm(n));
      if (!to || to.id === d.id) continue;
      let e = edges.find(x => x.kind === '언급' && x.from === d.id && x.to === to.id);
      if (!e) edges.push(e = { kind: '언급', from: d.id, to: to.id, why: `${b.id}에 ${n}`, at: [] });
      if (!e.at.includes(b.id)) e.at.push(b.id);
    }
  }
  // 심급 사슬: 원심이 없는 판결부터 따라간다
  const up = new Map(edges.filter(e => e.kind === '심급').map(e => [e.from, e.to]));
  const roots = docs.filter(d => !edges.some(e => e.kind === '심급' && e.to === d.id));
  const chains = roots.map(r => { const c = [r.id]; while (up.has(c[c.length - 1])) c.push(up.get(c[c.length - 1])); return c; });
  // 같은 일을 적은 문단 후보: 서로 다른 판결의 두 문단이 같은 날짜를 함께 적은 곳(판결 선고일은 뺀다). 날짜만으로는 틀린 짝도 나온다.
  const judged = new Set(docs.map(d => dateKey(d.date)));
  const dated = docs.flatMap(d => d.blocks.filter(b => b.kind === 'p' || b.kind === 'li').map(b => ({ doc: d.id, id: b.id, dates: [...new Set((b.text.match(DATE) || []).map(dateKey))].filter(x => !judged.has(x)) })).filter(x => x.dates.length));
  const sameEvent = [];
  for (let i = 0; i < dated.length; i++) for (let j = i + 1; j < dated.length; j++) {
    const a = dated[i], b = dated[j];
    if (a.doc === b.doc) continue;
    const common = a.dates.filter(x => b.dates.includes(x));
    if (common.length) sameEvent.push({ a: a.id, b: b.id, dates: common });
  }
  return { chains, edges, missing, sameEvent };
}

// ③ 연대기: 문단에 적힌 날짜마다 사건 하나. 그 날짜 앞뒤의 글을 그대로 잘라 근거와 함께 둔다(지어내지 않는다).
export function eventsOf(docs) {
  const out = [];
  for (const d of docs) {
    out.push({ key: dateKey(d.date), date: ymd(d.date), doc: d.id, block: (d.blocks.find(b => b.kind === 'p') || {}).id || '', text: `${d.court} ${d.no} 선고`, judgment: true });
    for (const b of d.blocks) {
      if (b.kind !== 'p' && b.kind !== 'li') continue;
      const seen = new Set();
      for (const m of b.text.matchAll(DATE)) {
        const key = dateKey(m[0]);
        if (key === dateKey(d.date) || seen.has(key)) continue;
        seen.add(key);
        if (/^\s*(법률|대통령령|법무부훈령)\s*제\d+호/.test(b.text.slice(m.index + m[0].length, m.index + m[0].length + 20))) continue;   // 법령 이름 속 날짜(… 법률 제9765호로 개정되기 전의 것)
        // 날짜가 든 문장: "~다."로 끝나는 문장 경계로 자르되 앞뒤가 길면 줄인다
        const before = b.text.slice(0, m.index), after = b.text.slice(m.index + m[0].length);
        const lastEnd = [...before.matchAll(/[다음함됨]\.\s/g)].pop();
        let st = lastEnd ? lastEnd.index + lastEnd[0].length : 0;
        const nextEnd = /[다음함됨]\.(\s|$)/.exec(after);
        let en = nextEnd ? m.index + m[0].length + nextEnd.index + 2 : b.text.length;
        const cutL = m.index - st > 60, cutR = en - m.index > 140;
        if (cutL) st = m.index - 60;
        if (cutR) en = m.index + 140;
        const text = (cutL ? '…' : '') + b.text.slice(st, en).trim() + (cutR ? '…' : '');
        out.push({ key, date: ymd(m[0]), doc: d.id, block: b.id, text, sens: !!b.sens });
      }
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key) || (a.judgment ? 1 : 0) - (b.judgment ? 1 : 0));
}
