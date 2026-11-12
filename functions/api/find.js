// POST /api/find {description} → 사용자가 설명한 사건의 판결 후보 {candidates:[{no, court, date, title, role, why, sources, check}]}
// ① Claude가 웹 검색으로 사건번호 후보를 찾는다(근거 URL 필수, 지어내지 않기).
// ② 서버(코드)가 후보마다 사건번호 형식을 검사하고 법제처에 공개된 판례인지 확인한다. 확인되지 않은 후보도 지우지 않고 그대로 알린다.
// Claude가 검색하는 동안 연결이 끊기지 않게 공백을 조금씩 보내고, 마지막에 JSON을 보낸다.
import { claudeKey, causeOf } from '../../server/key.mjs';
import Anthropic from '@anthropic-ai/sdk';
import { CASE_NO, DETC_NO, AmbiguousCase, cachedCase, cachedDetc, json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';

const MODEL = 'claude-opus-5-5';
const MAX_D = 400;

const SYSTEM = `판결문 학습 앱의 "사건 찾기" 단계예요. 사용자가 궁금한 사건을 말로 설명하면, 그 사건의 판결(1심·2심·3심, 헌법재판소 결정, 같은 사건에서 이어진 민사 판결 등)의 사건번호를 웹 검색으로 찾아 주세요.

- 반드시 웹 검색으로 확인한 것만 답해요. 기억만으로 사건번호를 쓰지 말아요. 사건번호가 틀리면 사용자가 엉뚱한 판결을 읽게 돼요.
- 후보마다 그 사건번호가 적힌 웹 페이지 주소(sources)를 붙여요. 주소가 없는 후보는 넣지 않아요.
- 사건번호는 "2009도7948", "2009고합6", "2024헌나8"처럼 공백 없이 써요. 법원과 선고일을 알면 함께 써요.
- 사건에 실명이 나와도 판결을 찾는 데만 쓰고, 설명(why)에는 역할(피고인, 피해자 등)로 써요. 범행이나 피해를 자세히 묘사하지 않아요.
- 찾지 못했으면 빈 목록을 내고 이유를 note에 써요.

마지막에 아래 모양의 JSON 하나만 \`\`\`json 블록으로 써요.
{"candidates":[{"no":"2009도7948","court":"대법원","date":"2009. 9. 24.","title":"사건 이름","role":"3심","why":"이 사건과 이어지는 이유 한 줄","sources":["https://…"]}],"note":"…"}`;

// 답 끝의 ```json 블록(없으면 마지막 { … })을 읽는다
function lastJson(text) {
  const m = [...text.matchAll(/```json\s*([\s\S]*?)```/g)].pop();
  const raw = m ? m[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(raw);
}
// 웹 검색 결과로 실제로 돌아온 주소들(답이 이 밖의 주소를 근거로 대면 표시한다)
function searchedUrls(content) {
  const out = new Set();
  for (const b of content) if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const r of b.content) if (r.url) out.add(r.url);
  return out;
}

// ② 코드 검사: 형식 → 법제처 공개 여부(같은 번호가 여러 법원에 있으면 법원 이름으로 고른다)
async function check(c, env, ctx, seen) {
  const no = String(c.no || '').replace(/\s/g, '');
  if (!CASE_NO.test(no) && !DETC_NO.test(no)) return { status: 'bad-format', note: '사건번호 형식이 아니에요.' };
  const sources = (Array.isArray(c.sources) ? c.sources : []).filter(u => /^https?:\/\//.test(u));
  if (!sources.length) return { status: 'no-source', note: '근거 주소가 없어요.' };
  const fromSearch = sources.some(u => seen.has(u));
  try {
    const d = DETC_NO.test(no) ? await cachedDetc(no, env, ctx) : await cachedCase(no, env, ctx, String(c.court || '').replace(/\s/g, '').slice(0, 2));
    if (!d) return { status: 'not-public', fromSearch, note: '법제처에 공개되지 않은 판결이에요. 판결문을 올려 주세요.' };
    const sameCourt = !c.court || String(d.court || '').replace(/\s/g, '').slice(0, 2) === String(c.court).replace(/\s/g, '').slice(0, 2);
    return { status: 'public', fromSearch, court: d.court, date: d.date, name: d.name, note: sameCourt ? '법제처에서 확인했어요.' : `법제처에는 ${d.court} 판결로 있어요. 법원이 맞는지 확인해 주세요.` };
  } catch (e) {
    if (e instanceof AmbiguousCase) return { status: 'ambiguous', fromSearch, courts: e.courts, note: e.message };
    return { status: 'error', fromSearch, note: e.message || '법제처 확인에 실패했어요.' };
  }
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  const auth = await requireUser(request, env);
  if (!auth.ok) return json({ error: '로그인하면 사건 설명으로 판결을 찾을 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const description = String(body.description || '').trim();
  if (description.length < 2) return json({ error: '두 글자 이상 적어 주세요.' }, 400);
  if (description.length > MAX_D) return json({ error: `설명은 ${MAX_D}자까지 쓸 수 있어요.` }, 400);
  const ctx = { waitUntil, origin: new URL(request.url).origin };

  const client = new Anthropic({ apiKey: claudeKey(env) });
  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(ctrl) {
      const beat = setInterval(() => { try { ctrl.enqueue(enc.encode(' ')); } catch (e) {} }, 8000);
      let res;
      try {
        const messages = [{ role: 'user', content: `[사건 설명]\n${description}` }];
        let msg, searched = new Set();
        // 검색이 길어지면 pause_turn으로 멈추니, 그 턴을 그대로 돌려보내 이어 가게 한다(최대 4번)
        for (let i = 0; i < 4; i++) {
          msg = await client.beta.messages.stream({
            model: MODEL,
            max_tokens: 16000,
            output_config: { effort: 'medium' },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            system: SYSTEM,
            tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 6 }],
            messages
          }).finalMessage();
          for (const u of searchedUrls(msg.content)) searched.add(u);
          if (msg.stop_reason !== 'pause_turn') break;
          messages.push({ role: 'assistant', content: msg.content });
        }
        if (msg.stop_reason === 'refusal') res = { error: '이 설명으로는 찾을 수 없어요. 설명을 바꿔 다시 해 주세요.' };
        else {
          const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
          let found;
          try { found = lastJson(text); } catch (e) { found = { candidates: [], note: '찾은 결과를 읽지 못했어요. 다시 해 주세요.' }; }
          const cands = (Array.isArray(found.candidates) ? found.candidates : []).slice(0, 8);
          const checks = await Promise.all(cands.map(c => check(c, env, ctx, searched)));
          res = {
            note: String(found.note || '').slice(0, 300),
            candidates: cands.map((c, i) => ({
              no: String(c.no || '').replace(/\s/g, ''), court: String(c.court || '').slice(0, 40), date: String(c.date || '').slice(0, 20),
              title: String(c.title || '').slice(0, 80), role: String(c.role || '').slice(0, 30), why: String(c.why || '').slice(0, 200),
              sources: (Array.isArray(c.sources) ? c.sources : []).filter(u => /^https?:\/\//.test(u)).slice(0, 3), check: checks[i]
            }))
          };
        }
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) res = { error: '서버의 Claude API 키가 올바르지 않아요.' };
        else if (e instanceof Anthropic.RateLimitError) res = { error: '지금 요청이 많아요. 잠시 뒤에 다시 해 주세요.' };
        else if (e instanceof Anthropic.APIError) res = { error: `Claude API 오류(${e.status || '연결'})가 났어요: ${((e.error && e.error.error && e.error.error.message) || e.message || '').slice(0, 300)}${causeOf(e) ? ` (원인: ${causeOf(e).slice(0, 200)})` : ''}` };
        else res = { error: e.message || '판결을 찾는 중에 문제가 생겼어요.' };
      } finally {
        clearInterval(beat);
        ctrl.enqueue(enc.encode(JSON.stringify(res)));
        ctrl.close();
      }
    }
  });
  return new Response(out, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
