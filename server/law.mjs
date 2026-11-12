// 법제처 국가법령정보 공동활용(Open API)에서 판결문을 가져온다.
// 사건번호로 검색(lawSearch.do, nb=)해 판례일련번호를 얻고, 본문(lawService.do)을 받는다.
const DRF = 'https://www.law.go.kr/DRF';
// 사건번호 꼴: 2016다1045 · 89다카35421 · 2012마712 · 2022스613 · 2020후10087(특허) …
// 사건 부호 목록(CASE_KINDS)은 jd-core.mjs에 있고, index.html의 CASE_RE와 함께 고친다.
import { CASE_KINDS } from '../jd-core.mjs';   // 사건 부호는 판결문 엔진과 한 곳에서 관리한다
export { CASE_KINDS };
export const CASE_NO = new RegExp(`^\\d{2,4}(${CASE_KINDS})\\d{1,7}$`);

const clean = s => String(s || '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// 20180628 → 2018. 6. 28.
const ymd = s => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s || '').replace(/\D/g, '')); return m ? `${m[1]}. ${+m[2]}. ${+m[3]}.` : clean(s); };

export async function drf(path, params, origin) {
  // 법제처는 신청 때 등록한 도메인·IP로 사용자를 확인한다. 우리 사이트 주소를 Referer로 알려 준다.
  const headers = { Accept: 'application/json' };
  if (origin) { headers.Referer = origin + '/'; headers.Origin = origin; }
  const r = await fetch(`${DRF}/${path}?${new URLSearchParams(params)}`, { headers });
  if (!r.ok) throw new Error(`법제처 응답 ${r.status}`);
  const t = await r.text();
  let j;
  try { j = JSON.parse(t); } catch (e) { throw new Error('법제처가 JSON이 아닌 응답을 보냈어요. OC 값이나 등록된 도메인·IP를 확인해 주세요.'); }
  // 검증 실패는 200으로 {result, msg}만 온다. "못 찾음"과 구별해서 알린다.
  if (j && j.result && Object.keys(j).every(k => k === 'result' || k === 'msg')) throw new Error(`법제처: ${j.result} ${j.msg || ''}`.trim());
  return j;
}

// 하급심은 여러 법원이 같은 사건번호를 쓴다(2009고합6 등). 법원을 정하지 않았는데 여러 법원에 있으면 엉뚱한 판결을 주지 않고 목록을 알린다.
export class AmbiguousCase extends Error {
  constructor(no, courts) { super(`${no}는 여러 법원에 있어요(${courts.join(', ')}). court로 법원을 정해 주세요.`); this.courts = courts; }
}

// 찾지 못하면 null. 하급심·미공개 판결은 법제처에 없을 수 있다. court: 법원명의 일부(예: '안산', '서울고등')
export async function fetchCase(no, oc, origin, court = '') {
  const s = await drf('lawSearch.do', { OC: oc, target: 'prec', type: 'JSON', nb: no, display: '20' }, origin);
  let list = s && s.PrecSearch && s.PrecSearch.prec;
  if (!list) return null;
  if (!Array.isArray(list)) list = [list];
  let same = list.filter(p => String(p['사건번호'] || '').split(/[,\s]+/).includes(no));
  if (court) same = same.filter(p => String(p['법원명'] || '').replace(/\s/g, '').includes(court.replace(/\s/g, '')));
  const sup = same.find(p => p['법원명'] === '대법원');
  if (!sup && !court) {
    const courts = [...new Set(same.map(p => clean(p['법원명'])).filter(Boolean))];
    if (courts.length > 1) throw new AmbiguousCase(no, courts);
  }
  const hit = sup || same[0];
  if (!hit) return null;
  const d = await drf('lawService.do', { OC: oc, target: 'prec', type: 'JSON', ID: hit['판례일련번호'] }, origin);
  const p = d && d.PrecService;
  if (!p) return null;
  return {
    no, id: String(hit['판례일련번호']),
    name: clean(p['사건명']), court: clean(p['법원명']), date: ymd(p['선고일자']),
    kind: clean(p['판결유형']), holding: clean(p['판시사항']), summary: clean(p['판결요지']),
    refs: clean(p['참조조문']), text: clean(p['판례내용']),
    url: `https://www.law.go.kr/precInfoP.do?precSeq=${encodeURIComponent(hit['판례일련번호'])}`
  };
}

// 저장소에 미리 받아 둔 판결문 파일 이름: 2016다1045 → 2016da1045.json (tools/fetch_cases.mjs가 만든다)
const ROMAN = { '다카': 'daka', '다': 'da', '나': 'na', '가합': 'gahap', '가단': 'gadan', '가소': 'gaso', '재다': 'jaeda', '마': 'ma', '스': 'seu', '므': 'meu', '르': 'reu', '브': 'beu', '느': 'neu',
  '두': 'du', '누': 'nu', '구합': 'guhap', '구단': 'gudan', '도': 'do', '노': 'no', '고합': 'gohap', '고단': 'godan', '고정': 'gojeong', '고약': 'goyak', '그': 'geu', '라': 'ra', '카합': 'kahap', '카단': 'kadan', '카': 'ka', '후': 'hu', '허': 'heo' };
export const caseFile = no => no.replace(/[가-힣]+/, m => ROMAN[m] || 'x') + '.json';

// 미리 받아 둔 파일이 있으면 그것을 쓰고, 없을 때만 법제처를 부른다.
// 법제처는 등록된 IP·도메인만 받는데 Cloudflare는 나가는 IP가 고정돼 있지 않아 실시간 호출이 거부될 수 있다.
async function storedCase(no, env, origin) {
  if (!env.ASSETS || !origin) return null;
  try {
    const r = await env.ASSETS.fetch(new Request(`${origin}/assets/cases/${caseFile(no)}`));
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return null;
    return await r.json();
  } catch (e) { return null; }
}

// 같은 판결문을 하루 동안 엣지 캐시에 둔다(법제처 호출을 줄인다).
export async function cachedCase(no, env, ctx, court = '') {
  const stored = await storedCase(no, env, ctx.origin);
  if (stored && (!court || String(stored.court || '').replace(/\s/g, '').includes(court.replace(/\s/g, '')))) return stored;
  if (!env.LAW_OC) throw new Error('이 판결문은 아직 받아 두지 않았고, 서버에 법제처 OC(LAW_OC)도 없어요.');
  const key = new Request(`https://case-cache.invalid/v2/${encodeURIComponent(no)}/${encodeURIComponent(court)}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const c = await cache.match(key); if (c) return c.json(); }
  const data = await fetchCase(no, env.LAW_OC, ctx.origin, court);
  if (data && cache) {
    const res = new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } });
    ctx.waitUntil(cache.put(key, res));
  }
  return data;
}

const arr = x => x == null ? [] : Array.isArray(x) ? x : [x];
const firstNo = s => String(s || '').split(/[,\s]+/).find(x => CASE_NO.test(x)) || '';

// 판례 찾기: 사건번호면 그 번호로, 아니면 대법원 판례에서 사건명 → 본문 순으로 찾는다.
// opts.cite: 이 사건번호를 본문에 적은 판결(인용·언급한 판결)을 모든 법원에서 찾는다. 공개 판례끼리만 잡힌다.
export async function searchCases(q, oc, origin, opts = {}) {
  const base = { OC: oc, target: 'prec', type: 'JSON', display: '20' };
  const run = async extra => {
    const s = await drf('lawSearch.do', { ...base, ...extra }, origin);
    return arr(s && s.PrecSearch && s.PrecSearch.prec);
  };
  let list;
  if (opts.cite) {
    // 법제처 본문 검색은 사건번호를 낱말로 쪼개 찾아 엉뚱한 판결도 섞인다. 후보마다 본문을 받아 그 번호가 실제로 적혀 있는 것만 남긴다(검사).
    const cand = (await run({ query: q, search: '2', display: '30' })).filter(p => !String(p['사건번호'] || '').replace(/\s/g, '').split(',').includes(q));
    const has = await Promise.all(cand.slice(0, 20).map(async p => {
      try {
        const d = await drf('lawService.do', { OC: oc, target: 'prec', type: 'JSON', ID: p['판례일련번호'] }, origin);
        const v = d && d.PrecService;
        return !!v && [v['판례내용'], v['참조판례'], v['판결요지']].map(clean).join(' ').replace(/\s/g, '').includes(q);
      } catch (e) { return false; }
    }));
    list = cand.slice(0, 20).filter((p, i) => has[i]);
    opts.checked = { searched: cand.length, verified: list.length };
  } else if (CASE_NO.test(q)) list = await run({ nb: q });
  else {
    list = await run({ query: q, org: '400201' });
    if (!list.length) list = await run({ query: q, org: '400201', search: '2' });
  }
  const seen = new Set();
  return list.map(p => ({ no: firstNo(p['사건번호']), court: clean(p['법원명']), date: ymd(p['선고일자']), name: clean(p['사건명']) }))
    .filter(p => p.no && !seen.has(p.no) && seen.add(p.no));
}

// 참조조문 글에서 조문을 뽑는다. "[1] 민법 제404조 제1항, 제688조 / [2] 같은 법 제450조" → 민법 404, 민법 688, 민법 450
// 법 이름이 없는 조문은 바로 앞의 법을 따른다. 옛 법(구 ○○법)도 현행 조문을 가져오니 화면에서 그렇게 알린다.
export function parseRefs(refs, max = 8) {
  const t = String(refs || '').replace(/\([^)]*\)|\[[^\]]*\]/g, m => /^\[\d+\]$/.test(m) ? ' / ' : ' ').replace(/(^|\s)[가-하]\.(?=[가-하.\s])/g, ' ');
  const re = /((?:구\s*)?[가-힣][가-힣·\s]*?(?:법률|법|령|규칙))?\s*제(\d+)조(?:의(\d+))?/g;
  const out = [], seen = new Set();
  let law = '', m;
  while ((m = re.exec(t)) && out.length < max) {
    if (m[1]) { const n = m[1].replace(/\s+/g, ' ').trim(); law = /^같은\s?법$/.test(n) ? law : n; }
    if (!law) continue;
    const old = /^구\s*/.test(law), name = law.replace(/^구\s*/, ''), jo = +m[2], sub = +(m[3] || 0);
    const key = `${name}|${jo}|${sub}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ law: name, jo, sub, old, label: `${old ? '구 ' : ''}${name} 제${jo}조${sub ? '의' + sub : ''}` });
  }
  return out;
}

const lawIds = new Map();   // 법 이름 → 법령ID (같은 isolate 안에서만 기억한다)
// 조문 여러 개를 한꺼번에 가져올 때 같은 법을 여러 번 찾지 않도록 약속(Promise)을 기억한다.
// Cloudflare 무료 요금제는 요청 한 번에 바깥 요청을 50번까지만 보낼 수 있다.
function lawId(name, oc, origin) {
  if (lawIds.has(name)) return lawIds.get(name);
  const p = lawIdNow(name, oc, origin).catch(e => { lawIds.delete(name); throw e; });
  lawIds.set(name, p);
  return p;
}
async function lawIdNow(name, oc, origin) {
  const s = await drf('lawSearch.do', { OC: oc, target: 'law', type: 'JSON', query: name, display: '50' }, origin);
  const list = arr(s && s.LawSearch && s.LawSearch.law);
  const hit = list.find(l => l['법령명한글'] === name) || list.find(l => l['법령약칭명'] === name);
  let id = hit ? String(hit['법령ID']) : null;
  // 현행 법 이름에 없으면 연혁에서 찾는다: 판결문은 그때의 법 이름을 쓰는데, 법 이름이 바뀌기도 한다
  // (예: 특정 성폭력범죄자에 대한 위치추적 전자장치 부착에 관한 법률 → 전자장치 부착 등에 관한 법률). 법령ID는 이름이 바뀌어도 같다.
  if (!id) {
    const h = await drf('lawSearch.do', { OC: oc, target: 'eflaw', type: 'JSON', query: name, nw: '1,2,3', sort: 'efasc', display: '100' }, origin).catch(() => null);
    const old = arr(Object.values(h || {}).map(x => x && typeof x === 'object' && x.law).find(Boolean)).find(l => String(l['법령명한글']).replace(/\s/g, '') === name.replace(/\s/g, ''));
    if (old) { id = String(old['법령ID']); renamed.add(name); }
  }
  return id;
}
const renamed = new Set();   // 지금은 이름이 바뀐 법(연혁에서 찾은 이름)

// 조문 응답(lawjosub·eflawjosub 공통)에서 조문 하나의 글을 뽑는다.
function articleOf(d) {
  const u = arr(d && d['법령'] && d['법령']['조문'] && d['법령']['조문']['조문단위']).find(x => x['조문여부'] === '조문');
  if (!u) return null;
  const lines = [clean(u['조문내용'])];
  for (const h of arr(u['항'])) {
    if (h['항내용']) lines.push(clean(h['항내용']));
    for (const ho of arr(h['호'])) {
      if (ho['호내용']) lines.push(clean(ho['호내용']));
      for (const mo of arr(ho['목'])) if (mo['목내용']) lines.push(clean(mo['목내용']));
    }
  }
  return { title: clean(u['조문제목']), text: lines.filter(Boolean).join('\n') };
}
const joOf = ref => String(ref.jo).padStart(4, '0') + String(ref.sub).padStart(2, '0');

// 현행 조문 한 개: {label, title, text}. 없으면 null.
export async function fetchArticle(ref, oc, origin) {
  const id = await lawId(ref.law, oc, origin);
  if (!id) return null;
  const a = articleOf(await drf('lawService.do', { OC: oc, target: 'lawjosub', type: 'JSON', ID: id, JO: joOf(ref) }, origin));
  return a && { label: ref.label, law: ref.law, title: a.title, old: ref.old, text: a.text, renamed: renamed.has(ref.law) };
}

// 어떤 날(yyyymmdd)에 시행 중이던 법령 버전: 시행일이 그날까지인 버전(연혁+현행) 중 가장 늦은 것 → {mst, efYd}
const versions = new Map();
function lawVersionAt(name, at, oc, origin) {
  const key = name + '@' + at;
  if (versions.has(key)) return versions.get(key);
  const p = lawVersionNow(name, at, oc, origin).catch(e => { versions.delete(key); throw e; });
  versions.set(key, p);
  return p;
}
async function lawVersionNow(name, at, oc, origin) {
  const id = await lawId(name, oc, origin);
  let v = null;
  if (id) {
    const s = await drf('lawSearch.do', { OC: oc, target: 'eflaw', type: 'JSON', LID: id, nw: '1,3', efYd: `19480101~${at}`, sort: 'efdes', display: '5' }, origin);
    const list = arr(Object.values(s || {}).map(x => x && typeof x === 'object' && x.law).find(Boolean))
      .filter(l => String(l['법령ID']) === id && +l['시행일자'] <= +at)
      .sort((a, b) => +b['시행일자'] - +a['시행일자']);
    if (list[0]) v = { mst: String(list[0]['법령일련번호']), efYd: String(list[0]['시행일자']) };
  }
  return v;
}

// 그날 시행 중이던 조문: {label, title, text, efYd}. 없으면 null.
export async function fetchArticleAt(ref, at, oc, origin) {
  const v = await lawVersionAt(ref.law, at, oc, origin);
  if (!v) return { label: ref.label, law: ref.law, missing: true };   // 그날에는 이 법이 없었다(또는 법 이름을 찾지 못했다)
  const a = articleOf(await drf('lawService.do', { OC: oc, target: 'eflawjosub', type: 'JSON', MST: v.mst, efYd: v.efYd, JO: joOf(ref) }, origin));
  return a && { label: ref.label, law: ref.law, title: a.title, text: a.text, efYd: ymd(v.efYd) };
}

// 조문 글(예: "형법 제301조, 제297조")의 조문마다 그날 조문과 현행 조문을 나란히 가져온다. 하나가 실패해도 나머지는 돌려준다.
export async function statutesThenNow(refsText, at, env, ctx, max = 12) {
  const refs = parseRefs(refsText, max);
  if (!refs.length || !env.LAW_OC) return refs.map(r => ({ label: r.label, law: r.law }));
  const key = new Request(`https://law-cache.invalid/at-v3/${at}/${encodeURIComponent(refs.map(r => r.label).join(','))}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const hit = await cache.match(key); if (hit) return hit.json(); }
  // 법제처가 Cloudflare의 요청을 가끔 거부하니 한 번 더 시도한다. 그래도 실패하면 그 조문은 비워 두고 lastError를 남긴다.
  let lastError = '';
  const retry = async f => { for (let i = 0; i < 2; i++) { try { return await f(); } catch (e) { lastError = e.message || String(e); if (!i) await new Promise(r => setTimeout(r, 400)); } } return null; };
  const out = await Promise.all(refs.map(async r => {
    const [then, now] = await Promise.all([retry(() => fetchArticleAt(r, at, env.LAW_OC, ctx.origin)), retry(() => fetchArticle(r, env.LAW_OC, ctx.origin))]);
    const t = then && !then.missing ? then : null;
    return { label: r.label, law: r.law, title: (now || t || {}).title || '', renamed: !!(now && now.renamed), then: t && t.text, thenFrom: t && t.efYd, thenMissing: !!(then && then.missing && now), now: now && now.text, changed: !!(t && now && t.text.replace(/\s/g, '') !== now.text.replace(/\s/g, '')) };
  }));
  const complete = out.every(x => x.now && (x.then || x.thenMissing));
  if (cache && complete) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } })));
  if (!out.some(x => x.then || x.now)) throw new Error(lastError ? `법제처에서 조문을 가져오지 못했어요(${lastError}). 잠시 뒤 다시 시도해 주세요.` : '법제처에서 조문을 찾지 못했어요.');
  Object.defineProperty(out, 'complete', { value: complete });
  return out;
}

// 판결문의 참조조문을 모두 가져온다. 하나가 실패해도 나머지는 돌려준다.
export async function caseStatutes(c, env, ctx) {
  const refs = parseRefs(c && c.refs);
  if (!refs.length || !env.LAW_OC) return refs.map(r => ({ label: r.label, law: r.law, title: '', old: r.old, text: '' }));
  const key = new Request(`https://law-cache.invalid/v1/${encodeURIComponent(refs.map(r => r.label).join(','))}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const hit = await cache.match(key); if (hit) return hit.json(); }
  const got = await Promise.all(refs.map(r => fetchArticle(r, env.LAW_OC, ctx.origin).catch(() => null)));
  const out = refs.map((r, i) => got[i] || { label: r.label, law: r.law, title: '', old: r.old, text: '' });
  if (cache && got.some(Boolean)) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } })));
  return out;
}

// 헌법재판소 결정(법제처 target=detc). 사건번호 꼴: 2024헌나8 · 2019헌마1234 · 2020헌바5(가·나·다·라·마·바·사·아)
export const DETC_NO = /^\d{4}헌[가나다라마바사아]\d{1,6}$/;
const nospace = s => String(s || '').replace(/\s+/g, '');
// 목록 응답의 맨 위 키 이름(DetcSearch 등)이 문서에 없어서, 목록 배열을 모양으로 찾는다.
const detcList = j => {
  for (const v of Object.values(j || {})) if (v && typeof v === 'object') {
    const l = v.detc || v.Detc; if (l) return arr(l);
  }
  return [];
};
// 헌재 결정 본문은 JSON으로 받으면 줄바꿈이 모두 빠진다. XML(CDATA)에는 \r\n이 살아 있어서 본문만 XML로 받는다.
async function drfXml(path, params, origin) {
  const headers = { Accept: 'application/xml' };
  if (origin) { headers.Referer = origin + '/'; headers.Origin = origin; }
  const r = await fetch(`${DRF}/${path}?${new URLSearchParams({ ...params, type: 'XML' })}`, { headers });
  if (!r.ok) throw new Error(`법제처 응답 ${r.status}`);
  const t = await r.text();
  if (/사용자 정보 검증에 실패/.test(t)) throw new Error('법제처: 사용자 정보 검증에 실패하였습니다.');
  return t;
}
const xmlField = (t, name) => {
  const m = new RegExp(`<${name}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))</${name}>`).exec(t);
  return m ? (m[1] != null ? m[1] : m[2]) : '';
};
const cleanBlock = s => clean(String(s || '').replace(/\r\n?/g, '\n'));
const detcItem = d => ({ id: String(d['헌재결정례일련번호'] || ''), no: nospace(d['사건번호']), date: ymd(d['종국일자']), name: clean(d['사건명']) });

// 헌재 결정 찾기: 사건번호면 그 번호로(nb, 안 되면 본문 검색), 아니면 결정명 → 본문 순. 최근 결정부터.
export async function searchDetc(q, oc, origin) {
  const base = { OC: oc, target: 'detc', type: 'JSON', display: '20', sort: 'efdes' };
  const run = async extra => detcList(await drf('lawSearch.do', { ...base, ...extra }, origin)).map(detcItem).filter(x => x.id && x.no);
  if (DETC_NO.test(q)) {
    let l = (await run({ nb: q })).filter(x => x.no === q);
    if (!l.length) l = (await run({ query: q, search: '2' })).filter(x => x.no === q);
    return l;
  }
  const l = await run({ query: q });
  return l.length ? l : run({ query: q, search: '2' });
}

// 찾지 못하면 null. /api/case의 판결문과 같은 꼴로 돌려준다(court는 헌법재판소, summary는 결정요지).
export async function fetchDetc(no, oc, origin) {
  const hit = (await searchDetc(no, oc, origin))[0];
  if (!hit) return null;
  const x = await drfXml('lawService.do', { OC: oc, target: 'detc', ID: hit.id }, origin);
  if (!/<사건번호>/.test(x)) return null;
  const d = Object.fromEntries(['사건명', '종국일자', '사건종류명', '재판부구분코드', '판시사항', '결정요지', '참조조문', '참조판례', '심판대상조문', '전문'].map(k => [k, xmlField(x, k)]));
  return {
    no, id: hit.id, name: clean(d['사건명']), court: '헌법재판소', date: ymd(d['종국일자']),
    kind: clean(d['사건종류명']), bench: String(d['재판부구분코드']) === '430202' ? '지정재판부' : '전원재판부',
    holding: cleanBlock(d['판시사항']), summary: cleanBlock(d['결정요지']), refs: cleanBlock(d['참조조문']),
    refCases: cleanBlock(d['참조판례']), target: cleanBlock(d['심판대상조문']), text: cleanBlock(d['전문']),
    url: `https://www.law.go.kr/detcInfoP.do?detcSeq=${encodeURIComponent(hit.id)}`
  };
}

// 같은 결정문을 하루 동안 엣지 캐시에 둔다.
export async function cachedDetc(no, env, ctx) {
  if (!env.LAW_OC) throw new Error('서버에 법제처 OC(LAW_OC)가 없어요.');
  const key = new Request(`https://detc-cache.invalid/v3/${encodeURIComponent(no)}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const c = await cache.match(key); if (c) return c.json(); }
  const data = await fetchDetc(no, env.LAW_OC, ctx.origin);
  if (data && cache) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } })));
  return data;
}

export const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }
});
