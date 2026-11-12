// POST /api/nb-ask {docs, context, question, history?, level?} → 질문 에이전트가 노트 전체를 근거로 답하고, 검증 에이전트가 문장마다 검사한다
// → {sentences:[{text, cites, ok, verdict, note}], stats:{total, ok}} (로그인 필요)
import { json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { loadCustomTerms } from '../../server/terms.mjs';
import { cleanNote, noteText, noteLaws, RULES, client, structured, verify, slowJson } from '../../server/nb.mjs';

// 수준별 프롬프트: 말투와 깊이만 바꾸고 사실은 바꾸지 못한다
const LEVELS = {
  easy: '사용자는 법을 공부한 적 없는 일반인이에요. 법률 용어는 쉬운 말로 풀고, 짧은 문장으로 답해요.',
  exam: '사용자는 변호사·변리사 시험 수험생이에요. 법리 용어(요건, 법정형, 처단형, 불이익변경금지 등)를 그대로 쓰고, 판결문의 판시 문장을 정확히 짚어요.'
};
const SCHEMA = { type: 'object', additionalProperties: false, required: ['sentences'], properties: { sentences: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'cites'], properties: { text: { type: 'string' }, cites: { type: 'array', items: { type: 'string' } } } } } } };

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  if (!(await requireUser(request, env)).ok) return json({ error: '로그인한 뒤에 물어볼 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const note = cleanNote(body), q = String(body.question || '').trim().slice(0, 500);
  if (!note.docs.length) return json({ error: '노트에 판결문이 없어요.' }, 400);
  if (!q) return json({ error: '질문을 적어 주세요.' }, 400);
  const level = LEVELS[body.level] ? body.level : 'easy';
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6).filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').map(m => ({ role: m.role, content: m.content.slice(0, 3000) }));
  while (history.length && history[0].role !== 'user') history.shift();
  while (history.length && history[history.length - 1].role !== 'assistant') history.pop();
  return slowJson(async () => {
    await noteLaws(note, env, { waitUntil, origin: new URL(request.url).origin });
    await loadCustomTerms(env);   // 관리자가 추가한 용어도 민감어 검사에 쓴다
    const c = client(env), tries = [];
    const r = await structured(c, { tries,
      system: `판결문 노트의 질문 에이전트예요. 노트에 모인 판결문들과 판결문 밖 자료를 근거로 질문에 답해요.\n${LEVELS[level]}\n답은 문장 단위로 나눠 sentences에 담고, 문장마다 근거 번호를 cites에 넣어요. 근거가 필요 없는 연결 문장은 만들지 말고, 모든 문장이 근거를 갖게 써요.\n${RULES}`,
      note: noteText(note),
      messages: [...history, { role: 'user', content: `[질문]\n${q}` }],
      schema: SCHEMA
    });
    const sentences = await verify(c, note, (r.sentences || []).slice(0, 30).map(s => ({ text: String(s.text || '').slice(0, 600), cites: s.cites || [] })));
    return { sentences, stats: { total: sentences.length, ok: sentences.filter(s => s.ok).length, terms: sentences.filter(s => s.terms).length, termHard: sentences.filter(s => s.verdict === 'term-mismatch').length }, level, tries, laws: note.laws.map(l => ({ id: l.id, label: l.label })) };
  });
}
