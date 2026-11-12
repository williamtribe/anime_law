// POST /api/ask {no, question, history?, context?, scene?} → 판결문(과 장면의 학습 자료)을 근거로 한 Claude의 답(글자 스트림)
import { claudeKey, causeOf } from '../../server/key.mjs';
import Anthropic from '@anthropic-ai/sdk';
import { CASE_NO, cachedCase, json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { sceneSources, SOURCES_RULES } from '../../server/sources.mjs';
import { saveTurn, uidOf } from '../../server/history.mjs';

const MODEL = 'claude-opus-5-5';
const MAX_Q = 500, MAX_TURNS = 6, MAX_CTX = 800;

const SYSTEM = `변리사 민법을 공부하는 수험생이 판례 학습 앱에서 대법원 판결을 보고 있어요. 아래에 법제처에서 가져온 판결문이 붙어 있고, 수험생은 주로 이 사건의 사실관계를 물어요. 누가 누구에게 무엇을 했는지, 원고가 무엇을 청구했는지, 원심과 대법원이 각각 어떻게 판단했는지 같은 것들이에요.

판결문에 적힌 내용만 근거로 답해 주세요. 대법원 판결문은 사실관계를 일부만 적는 경우가 많아요. 판결문에 나오지 않는 사실은 짐작해서 채우지 말고, 판결문에는 나오지 않는다고 알려 주세요. 수험생이 이 답을 그대로 외울 수 있기 때문에, 틀린 사실을 말하는 것보다 모른다고 하는 편이 훨씬 나아요.

답은 한국어 해요체로, 짧은 문단으로 써 주세요. 화면이 좁고 마크다운을 그리지 않으니 제목·표·굵은 글씨 기호는 쓰지 말고, 순서가 중요하면 ①②③을 쓰세요. 당사자는 원고·피고·소외인처럼 판결문의 표기를 쓰되, 질문에 앱 장면의 배역(채권자·채무자·수익자 등)이 함께 오고 누가 누구인지 분명하면 괄호로 함께 적어 주세요. 법리 설명을 물으면 판결문의 판시를 바탕으로 간단히 답하면 돼요.`;

const caseBlock = c => `<판결문 사건번호="${c.no}" 법원="${c.court}" 선고일="${c.date}" 사건명="${c.name}">
[판시사항]
${c.holding || '(없음)'}

[판결요지]
${c.summary || '(없음)'}

[참조조문]
${c.refs || '(없음)'}

[전문]
${c.text || '(전문이 제공되지 않았어요)'}
</판결문>`;

function cleanHistory(h) {
  if (!Array.isArray(h)) return [];
  const out = [];
  for (const m of h.slice(-MAX_TURNS * 2)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !m.content.trim()) continue;
    if (out.length && out[out.length - 1].role === m.role) continue;      // 역할이 번갈아 나오게
    out.push({ role: m.role, content: m.content.slice(0, 4000) });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  while (out.length && out[out.length - 1].role !== 'assistant') out.pop();
  return out;
}

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  const auth = await requireUser(request, env);
  if (!auth.ok) return json({ error: '로그인한 뒤에 질문할 수 있어요.' }, 401);

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const no = String(body.no || '').trim(), question = String(body.question || '').trim();
  if (!CASE_NO.test(no)) return json({ error: '사건번호 형식이 아니에요.' }, 400);
  if (!question) return json({ error: '질문을 적어 주세요.' }, 400);
  if (question.length > MAX_Q) return json({ error: `질문은 ${MAX_Q}자까지 쓸 수 있어요.` }, 400);
  const context = typeof body.context === 'string' ? body.context.slice(0, MAX_CTX).trim() : '';

  let c;
  try { c = await cachedCase(no, env, { waitUntil, origin: new URL(request.url).origin }); }
  catch (e) { return json({ error: e.message || '법제처에서 판결문을 가져오지 못했어요.' }, 502); }
  if (!c) return json({ error: '법제처에서 이 판결문을 찾지 못했어요.' }, 404);

  const sources = await sceneSources(env, body.scene);

  const client = new Anthropic({ apiKey: claudeKey(env) });
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'medium' },
    // 안전 분류기가 요청을 거절하면 Anthropic이 권장하는 모델로 서버에서 다시 시도한다.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [
      { type: 'text', text: sources ? SYSTEM + '\n\n' + SOURCES_RULES : SYSTEM },
      // 판결문과 학습 자료는 사건·장면마다 고정이라 여기까지 캐시한다. 이어지는 질문이 싸고 빨라진다.
      { type: 'text', text: caseBlock(c) + (sources ? `\n\n<학습자료>\n${sources}\n</학습자료>` : ''), cache_control: { type: 'ephemeral' } }
    ],
    messages: [
      ...cleanHistory(body.history),
      { role: 'user', content: (context ? `[앱 장면 정보]\n${context}\n\n` : '') + `[질문]\n${question}` }
    ]
  });

  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(ctrl) {
      let full = '';
      const say = t => ctrl.enqueue(enc.encode(t));
      try {
        for await (const ev of stream) {
          if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') { full += ev.delta.text; say(ev.delta.text); }
        }
        const msg = await stream.finalMessage();
        if (msg.stop_reason === 'refusal') say('\n\n[안내] 이 질문에는 답할 수 없어요. 질문을 바꿔서 다시 물어봐 주세요.');
        else if (msg.stop_reason === 'max_tokens') say('\n\n[안내] 답이 길어져 여기서 끊겼어요.');
        // 다 만든 답만 질문 기록에 남긴다(본인만 본다). 저장이 실패해도 답은 그대로 보낸다.
        if (msg.stop_reason !== 'refusal') try { await saveTurn(env, uidOf(auth), no, body.scene, question, full); } catch (e) {}
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) say('\n\n[오류] 서버의 Claude API 키가 올바르지 않아요.');
        else if (e instanceof Anthropic.RateLimitError) say('\n\n[오류] 지금 요청이 많아요. 잠시 뒤에 다시 물어봐 주세요.');
        else if (e instanceof Anthropic.APIError) say(`\n\n[오류] Claude API 오류(${e.status || '연결'})가 났어요.${causeOf(e) ? ` (원인: ${causeOf(e).slice(0, 200)})` : ''}`);
        else say('\n\n[오류] 답을 만드는 중에 문제가 생겼어요.');
      } finally { ctrl.close(); }
    },
    cancel() { stream.abort(); }
  });
  return new Response(out, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
