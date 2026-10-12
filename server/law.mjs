// 법제처 국가법령정보 공동활용(Open API)에서 판결문을 가져온다.
// 사건번호로 검색(lawSearch.do, nb=)해 판례일련번호를 얻고, 본문(lawService.do)을 받는다.
const DRF = 'https://www.law.go.kr/DRF';
// 앱에서 쓰는 사건번호 꼴: 2016다1045 · 89다카35421 · 2012마712 · 2022스613
export const CASE_NO = /^\d{2,4}(다카|다|마|스|므|두|누|도|그|라|카)\d{1,7}$/;

const clean = s => String(s || '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// 20180628 → 2018. 6. 28.
const ymd = s => { const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s || '').replace(/\D/g, '')); return m ? `${m[1]}. ${+m[2]}. ${+m[3]}.` : clean(s); };

async function drf(path, params, origin) {
  // 법제처는 신청 때 등록한 도메인·IP로 사용자를 확인한다. 우리 사이트 주소를 Referer로 알려 준다.
  const headers = { Accept: 'application/json' };
  if (origin) { headers.Referer = origin + '/'; headers.Origin = origin; }
  const r = await fetch(`${DRF}/${path}?${new URLSearchParams(params)}`, { headers });
  if (!r.ok) throw new Error(`법제처 응답 ${r.status}`);
  const t = await r.text();
  let j;
  try { j = JSON.parse(t); } catch (e) { throw new Error('법제처가 JSON이 아닌 응답을 보냈어요. OC 값이나 등록된 도메인·IP를 확인해 주세요.'); }
  // 검증 실패는 200으로 {result, msg}만 온다. "못 찾음"과 구별해서 알린다.
  if (j && j.result && !j.PrecSearch && !j.PrecService) throw new Error(`법제처: ${j.result} ${j.msg || ''}`.trim());
  return j;
}

// 찾지 못하면 null. 하급심·미공개 판결은 법제처에 없을 수 있다.
export async function fetchCase(no, oc, origin) {
  const s = await drf('lawSearch.do', { OC: oc, target: 'prec', type: 'JSON', nb: no, display: '20' }, origin);
  let list = s && s.PrecSearch && s.PrecSearch.prec;
  if (!list) return null;
  if (!Array.isArray(list)) list = [list];
  const same = list.filter(p => String(p['사건번호'] || '').split(/[,\s]+/).includes(no));
  const hit = same.find(p => p['법원명'] === '대법원') || same[0];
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
const ROMAN = { '다카': 'daka', '다': 'da', '마': 'ma', '스': 'seu', '므': 'meu', '두': 'du', '누': 'nu', '도': 'do', '그': 'geu', '라': 'ra', '카': 'ka' };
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
export async function cachedCase(no, env, ctx) {
  const stored = await storedCase(no, env, ctx.origin);
  if (stored) return stored;
  if (!env.LAW_OC) throw new Error('이 판결문은 아직 받아 두지 않았고, 서버에 법제처 OC(LAW_OC)도 없어요.');
  const key = new Request(`https://case-cache.invalid/v1/${encodeURIComponent(no)}`);
  const cache = typeof caches !== 'undefined' && caches.default;
  if (cache) { const c = await cache.match(key); if (c) return c.json(); }
  const data = await fetchCase(no, env.LAW_OC, ctx.origin);
  if (data && cache) {
    const res = new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } });
    ctx.waitUntil(cache.put(key, res));
  }
  return data;
}

export const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }
});
