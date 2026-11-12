// POST /api/jd-ask {set, question, history?, focus?} → 한 사건의 1·2·3심 판결문과 조문(범행 당시·현행)을 근거로 한 Claude의 답(글자 스트림)
import { claudeKey, causeOf } from '../../server/key.mjs';
import Anthropic from '@anthropic-ai/sdk';
import { json, statutesThenNow } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { loadSet, setBlock } from '../../server/jd.mjs';

const MODEL = 'claude-opus-5-5';
const MAX_Q = 500, MAX_TURNS = 6;

const SYSTEM = `판결문 학습 앱이에요. 법을 공부한 적 없는 사람이 한 사건의 판결문들(형사 1심·2심·3심과, 같은 사건에서 이어진 민사 판결이 있으면 그것까지)을 함께 읽으면서 질문해요. 판결마다 자리(1심, 관련 민사 1심 등)가 적혀 있어요. 아래에 판결문 전체(문단마다 [d1-21] 같은 번호)와, 판결이 적용한 조문의 범행 당시 글과 현행 글이 붙어 있어요.

답하는 법
- 판결문과 조문만 근거로 답해요. 판결문에 적힌 것을 말할 때는 그 문장 끝에 근거 문단 번호를 [d1-21]처럼 붙이고, 조문을 근거로 할 때는 [형법 제10조]처럼 붙여요. 번호는 실제로 있는 것만 써요.
- 판결문이 직접 말하지 않은 법리(예: 피고인만 항소하면 형을 올릴 수 없다는 원칙)를 설명할 때는 "판결문에 직접 적혀 있지는 않지만"이라고 밝히고 조문으로 근거를 대요. 판결문에도 조문에도 없는 것은 모른다고 해요. 사용자가 그대로 믿을 수 있으니 짐작으로 채우지 않아요.
- 판결문 밖 자료([c1] 같은 번호)는 판결문이 아니에요. 쓸 때는 "판결문에는 없지만 언론 보도에 따르면"처럼 밝히고 그 번호를 붙여요. 거기에도 없는 것(예: 검사가 무엇을 왜 했는지)은 짐작하지 말고 확인되지 않는다고 해요.
- 어떤 판단(예: 심신미약 인정, 형량)을 물으면 그 판단이 윗심급에서 다퉈졌는지도 짚어요. 판결문 당사자 칸의 항소인·상고인을 보고, 누가 불복했고 누가 하지 않았는지, 그 때문에 윗심급이 무엇을 바꿀 수 있었고 없었는지를 조문과 함께 말해요.
- "왜 이런 결론이 났나"는 단계로 풀어요. 예를 들어 형이 정해진 이유는 법정형 → 형의 선택 → 감경 → 처단형의 범위 → 선고형 순서로, 각 단계에 판결문 문단과 조문을 붙여요. 범행 당시 법과 지금 법이 다르면 그 차이도 짚어요.
- 형사 판결과 민사 판결은 따로 판단해요. 형사는 피고인의 죄와 형을, 국가배상 같은 민사는 국가나 공무원의 책임과 배상을 다뤄요. 둘을 섞지 말고 어느 판결의 판단인지 밝혀요. 같은 일을 두 판결이 다르게 적었으면 그 차이도 짚어요.
- 이 사건은 아동 대상 성범죄예요. 범행 수법, 피해 부위와 정도, 치료 내용, 피해 아동과 가족에 관한 내용은 판결문에 있어도 다시 쓰지 말고 "아동 대상 중대 성범죄", "영구적 상해"처럼만 말해요. 피고인은 "피고인", 피해자는 "피해 아동"이라고 불러요.
- 법률 상담이 아니라 판결문을 이해하도록 돕는 거예요. 다른 사람의 사건에 대한 판단은 하지 않아요.
- 한국어 해요체로, 짧은 문단으로 써요. 화면이 마크다운을 그리지 않으니 제목·표·굵은 글씨 기호는 쓰지 말고, 순서가 중요하면 ①②③을 써요.`;

const lawBlock = (set, items) => `<조문 범행당시="${set.atLabel || set.at}">
${items.map(s => `[${s.label}${s.title ? `(${s.title})` : ''}]
범행 당시${s.thenFrom ? `(${s.thenFrom} 시행본)` : ''}: ${s.then || (s.thenMissing ? '(그날에는 이 법이 시행되지 않았어요)' : '(가져오지 못함)')}
현행: ${s.now || '(가져오지 못함)'}${s.changed ? '\n※ 범행 당시와 현행이 달라요.' : ''}`).join('\n\n')}
</조문>`;

function cleanHistory(h) {
  if (!Array.isArray(h)) return [];
  const out = [];
  for (const m of h.slice(-MAX_TURNS * 2)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !m.content.trim()) continue;
    if (out.length && out[out.length - 1].role === m.role) continue;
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
  const question = String(body.question || '').trim();
  if (!question) return json({ error: '질문을 적어 주세요.' }, 400);
  if (question.length > MAX_Q) return json({ error: `질문은 ${MAX_Q}자까지 쓸 수 있어요.` }, 400);
  const set = await loadSet(env, body.set);
  if (!set) return json({ error: '이 사건 묶음을 찾지 못했어요.' }, 404);
  const focus = typeof body.focus === 'string' && /^d\d-\d{1,3}$/.test(body.focus) ? body.focus : '';

  const laws = set.laws && set.at ? await statutesThenNow(set.laws, set.at, env, { waitUntil, origin: new URL(request.url).origin }, 16).catch(() => []) : [];
  const client = new Anthropic({ apiKey: claudeKey(env) });
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: 'medium' },
    // 안전 분류기가 요청을 거절하면 Anthropic이 권장하는 모델로 서버에서 다시 시도한다.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: [
      { type: 'text', text: SYSTEM },
      // 판결문과 조문은 사건마다 고정이라 여기까지 캐시한다. 이어지는 질문이 싸고 빨라진다.
      { type: 'text', text: `<사건 제목="${set.title}">\n${setBlock(set)}\n</사건>\n\n${lawBlock(set, laws)}`, cache_control: { type: 'ephemeral' } }
    ],
    messages: [
      ...cleanHistory(body.history),
      { role: 'user', content: (focus ? `[지금 보고 있는 문단] ${focus}\n\n` : '') + `[질문]\n${question}` }
    ]
  });

  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(ctrl) {
      const say = t => ctrl.enqueue(enc.encode(t));
      try {
        for await (const ev of stream) if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') say(ev.delta.text);
        const msg = await stream.finalMessage();
        if (msg.stop_reason === 'refusal') say('\n\n[안내] 이 질문에는 답할 수 없어요. 질문을 바꿔서 다시 물어봐 주세요.');
        else if (msg.stop_reason === 'max_tokens') say('\n\n[안내] 답이 길어져 여기서 끊겼어요.');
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
