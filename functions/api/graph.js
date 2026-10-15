// POST /api/graph {no} → 판결문과 참조조문을 Claude가 읽고 만든 관계도 장면 {no, case, statutes, spec}
// 같은 판례는 KV(ASK_SOURCES)의 graph:v1:<사건번호>에 두고 다시 쓴다(사용자와 상관없는 공개 판결문의 정리라서).
// Claude가 생각하는 동안 연결이 끊기지 않게 공백을 조금씩 보내고, 마지막에 JSON을 보낸다(앞의 공백은 JSON으로 읽을 때 무시된다).
import Anthropic from '@anthropic-ai/sdk';
import { CASE_NO, cachedCase, caseStatutes, json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';

const MODEL = 'claude-opus-5-5';
const KEY = no => `graph:v1:${no}`;
const KS = ['A', 'B', 'C', 'D'], KINDS = ['claim', 'real', 'act', 'direct', 'dead'], TONES = ['ok', 'kak', 'gi', 'note'], SIDES = ['v', 'x', 'bank', 'build', ''];

const SYSTEM = `판례 학습 앱 "판례 캐스팅"이에요. 사용자가 고른 대법원 판결을, 아는 사람 얼굴을 당사자 자리에 앉혀 보는 관계도 장면으로 바꿔 주세요. 아래에 법제처에서 가져온 판결문과 참조조문(현행)이 붙어 있어요.

판결문에 적힌 내용만 근거로 써 주세요. 사용자가 이 장면을 그대로 외울 수 있으니, 판결문에 없는 사실이나 결론은 짐작해서 채우지 말아 주세요.

자리와 배역(roles)
- 당사자 2–4명을 A·B·C·D 자리에 앉혀요. 화면에서 A는 왼쪽 위, B는 오른쪽 위, C는 오른쪽 아래, D는 왼쪽 아래예요. 대각선(A–C, B–D)은 라벨이 겹치기 쉬우니 꼭 필요할 때만 써요.
- 소를 제기한 쪽(원고)을 보통 A에 앉혀요. label은 "채권자(원고)", "임차인", "수익자(피고)"처럼 짧게 써요. 소외인은 "소외 회사"처럼 써요.
- side는 그 자리에 어떤 사람을 먼저 앉힐지 정해요. v 보호받는 쪽, x 판결이 사기·불법행위·배임처럼 잘못을 인정한 사람(그런 판단이 없으면 쓰지 않아요), bank 은행·보험사·캐피탈 같은 금융기관, build 건설회사, 그 밖은 빈 글자예요.

관계선(edges)
- a에서 b로 가는 화살표예요. label은 판결문에 나온 낱말로 한 줄 8자 안팎, 길면 \\n으로 두 줄까지 나눠요.
- kind: claim 채권·계약상 청구권, real 소유권·담보·등기 같은 물권, act 남의 권리를 대신 행사하거나 재산을 처분한 행위(대위 행사·사해행위·양도 등), direct 이 소송에서 원고가 실제로 구한 청구, dead 판결이 인정하지 않은 권리나 청구예요.
- 한 장면에 선은 2–6개가 좋아요.

사실 선택지(variants)
- 첫째는 실제 사건이에요(real: true, label은 "실제 사건: …"처럼 사실을 한 줄로).
- 판결문이 "~라면 달리 볼 수 있다", "원심은 ~라고 보았다"처럼 결론이 갈리는 사정을 직접 말하면, 그 사정을 바꾼 선택지를 1–2개 더 넣어요(real: false). 원심과 대법원의 판단이 다르면 "원심의 판단"을 선택지로 넣어도 좋아요. 판결문이 말하지 않은 가정은 넣지 말고, 넣은 선택지의 결론이 판결문이 직접 한 말이 아니면 tone을 note로 둬요.
- 선택지마다 관계선과 결론이 따로 있어요. tone: ok 청구 인용·원고 승, gi 청구 기각, kak 소 각하, note 그 밖(형사 유무죄, 파기환송만 말한 경우 등). head는 한 줄 결론(30자 안팎), body는 이유 한두 문장이에요.

설명
- easy: 법을 처음 배우는 사람도 알도록 해요체로 2–3문단(문단은 빈 줄로 나눠요). 무슨 일이 있었고, 누가 무엇을 원했고, 법원이 왜 그렇게 봤는지.
- holding: 판결요지나 판시사항에서 이 사건의 핵심 법리 문장을 1–3개 그대로 옮겨요(고치지 말고, 문장마다 줄을 바꿔요).
- apply: 그 법리를 이 사건에 적용해요. "채권자({A})는 …"처럼 괄호에 자리 표시를 넣어요.
- principles: 이 판결의 법리 1–4개. name은 짧은 이름, rule은 한두 문장, articles는 아래 참조조문 목록의 label 중 관련된 것(없으면 빈 목록).

글 쓰는 법
- 모두 한국어 해요체로, 마크다운 기호 없이 써요.
- {A}·{B}·{C}·{D}는 화면에서 그 자리에 앉은 사람 이름으로 바뀌어요. 바로 뒤에는 조사 이/가, 은/는, 을/를, 과/와, 으로/로만 붙이고("{A}에게"처럼 다른 말을 붙이는 것은 괜찮아요), "{A}예요"처럼 쓰지 말아요. 장면에 없는 자리는 쓰지 말아요.
- 판결문의 실명 표기(소외 1, 피고 2 등)를 그대로 옮기지 말고 배역 이름이나 자리 표시를 써요.`;

const str = d => ({ type: 'string', description: d });
const obj = (props, d) => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props, ...(d ? { description: d } : {}) });
const SCHEMA = obj({
  title: str('장면 제목, 20자 안팎'),
  summary: str('사건 한 줄 요약'),
  roles: { type: 'array', items: obj({ k: { type: 'string', enum: KS }, label: str('배역 이름'), side: { type: 'string', enum: SIDES } }) },
  variants: {
    type: 'array', items: obj({
      label: str('선택지 문구'), real: { type: 'boolean' },
      edges: { type: 'array', items: obj({ a: { type: 'string', enum: KS }, b: { type: 'string', enum: KS }, label: str('선 라벨'), kind: { type: 'string', enum: KINDS } }) },
      tone: { type: 'string', enum: TONES }, head: str('한 줄 결론'), body: str('이유')
    })
  },
  easy: str('쉬운 설명'), holding: str('판결문 핵심 문장'), apply: str('포섭'),
  principles: { type: 'array', items: obj({ name: str('법리 이름'), rule: str('법리'), articles: { type: 'array', items: { type: 'string' } } }) }
});

const caseBlock = (c, st) => `<판결문 사건번호="${c.no}" 법원="${c.court}" 선고일="${c.date}" 사건명="${c.name}">
[판시사항]
${c.holding || '(없음)'}

[판결요지]
${c.summary || '(없음)'}

[참조조문]
${c.refs || '(없음)'}

[전문]
${c.text || '(전문이 제공되지 않았어요)'}
</판결문>

<참조조문_현행>
${st.length ? st.map(s => `[${s.label}]${s.old ? ' (판결은 옛 법을 적용했어요. 아래는 현행 조문이에요)' : ''}\n${s.text || '(조문을 가져오지 못했어요)'}`).join('\n\n') : '(없음)'}
</참조조문_현행>`;

// Claude의 답을 앱이 그릴 수 있는 꼴로 다듬는다. 없는 자리를 가리키는 선·토큰은 지운다.
const cut = (s, n) => String(s || '').trim().slice(0, n);
function tidy(raw) {
  const roles = [], seen = new Set();
  for (const r of raw.roles || []) if (KS.includes(r.k) && !seen.has(r.k) && r.label) { seen.add(r.k); roles.push({ k: r.k, label: cut(r.label, 20), side: SIDES.includes(r.side) ? r.side : '' }); }
  if (roles.length < 2) throw new Error('당사자를 둘 이상 찾지 못했어요.');
  const has = k => seen.has(k);
  const tok = s => String(s || '').replace(/\{([A-Z])\}/g, (m, k) => has(k) ? m : (roles.find(r => r.k === k) || {}).label || '다른 당사자');
  const variants = (raw.variants || []).slice(0, 3).map(v => ({
    label: cut(tok(v.label), 80), real: !!v.real,
    edges: (v.edges || []).filter(e => has(e.a) && has(e.b) && e.a !== e.b && KINDS.includes(e.kind)).slice(0, 8)
      .map(e => ({ a: e.a, b: e.b, kind: e.kind, label: cut(tok(e.label), 24).split('\n').slice(0, 2).join('\n') })),
    tone: TONES.includes(v.tone) ? v.tone : 'note', head: cut(tok(v.head), 60), body: cut(tok(v.body), 300)
  })).filter(v => v.label && v.head);
  if (!variants.length) throw new Error('결론을 정리하지 못했어요.');
  if (!variants.some(v => v.real)) variants[0].real = true;
  return {
    title: cut(raw.title, 40), summary: cut(raw.summary, 160), roles, variants,
    easy: cut(tok(raw.easy), 2000), holding: cut(raw.holding, 1500), apply: cut(tok(raw.apply), 1500),
    principles: (raw.principles || []).slice(0, 4).map(p => ({ name: cut(p.name, 30), rule: cut(tok(p.rule), 300), articles: (p.articles || []).slice(0, 4).map(a => cut(a, 40)) })).filter(p => p.name && p.rule)
  };
}

const meta = c => ({ name: c.name, court: c.court, date: c.date, kind: c.kind, url: c.url });

export async function onRequestPost({ request, env, waitUntil }) {
  const auth = await requireUser(request, env);
  if (!auth.ok) return json({ error: '로그인한 뒤에 관계도를 만들 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const no = String(body.no || '').trim();
  if (!CASE_NO.test(no)) return json({ error: '사건번호 형식이 아니에요.' }, 400);

  const ctx = { waitUntil, origin: new URL(request.url).origin };
  let c;
  try { c = await cachedCase(no, env, ctx); }
  catch (e) { return json({ error: e.message || '법제처에서 판결문을 가져오지 못했어요.' }, 502); }
  if (!c) return json({ error: '법제처에서 이 판결문을 찾지 못했어요.' }, 404);
  const statutes = await caseStatutes(c, env, ctx).catch(() => []);

  const kv = env.ASK_SOURCES;
  if (kv) { const hit = await kv.get(KEY(no), 'json').catch(() => null); if (hit && hit.spec) return json({ no, case: meta(c), statutes, spec: hit.spec, cached: true }); }
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    // 안전 분류기가 요청을 거절하면 Anthropic이 권장하는 모델로 서버에서 다시 시도한다.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: caseBlock(c, statutes) + '\n\n이 판결을 관계도 장면으로 정리해 주세요.' }]
  });

  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(ctrl) {
      const beat = setInterval(() => { try { ctrl.enqueue(enc.encode(' ')); } catch (e) {} }, 8000);
      let res;
      try {
        const msg = await stream.finalMessage();
        if (msg.stop_reason === 'refusal') res = { error: '이 판결은 정리할 수 없어요. 다른 판결을 골라 주세요.' };
        else if (msg.stop_reason === 'max_tokens') res = { error: '정리가 길어져 끊겼어요. 다시 해 주세요.' };
        else {
          const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
          const spec = tidy(JSON.parse(text));
          res = { no, case: meta(c), statutes, spec };
          if (kv) try { await kv.put(KEY(no), JSON.stringify({ spec, at: new Date().toISOString() })); } catch (e) {}   // 한도를 넘어도 이번 답은 그대로 보낸다
        }
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) res = { error: '서버의 Claude API 키가 올바르지 않아요.' };
        else if (e instanceof Anthropic.RateLimitError) res = { error: '지금 요청이 많아요. 잠시 뒤에 다시 해 주세요.' };
        else if (e instanceof Anthropic.APIError) res = { error: `Claude API 오류(${e.status || '연결'})가 났어요.` };
        else res = { error: e instanceof SyntaxError ? '정리 결과를 읽지 못했어요. 다시 해 주세요.' : (e.message || '관계도를 만드는 중에 문제가 생겼어요.') };
      } finally {
        clearInterval(beat);
        ctrl.enqueue(enc.encode(JSON.stringify(res)));
        ctrl.close();
      }
    },
    cancel() { stream.abort(); }
  });
  return new Response(out, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
