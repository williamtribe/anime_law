// POST /api/nb-issues {docs, context} → 판결마다 쟁점(누가 무엇을 주장 → 이 판결의 판단 → 근거)과 결과, 사건 전체의 최종 결과.
// 쟁점의 판단 문장은 검증 에이전트가 근거와 맞는지 검사한다(로그인 필요).
import { json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { loadCustomTerms } from '../../server/terms.mjs';
import { cleanNote, noteText, noteLaws, RULES, client, structured, verify, slowJson } from '../../server/nb.mjs';

const S = (p, r = Object.keys(p)) => ({ type: 'object', additionalProperties: false, required: r, properties: p });
const str = { type: 'string' }, ids = { type: 'array', items: { type: 'string' } };
const SCHEMA = S({
  docs: { type: 'array', items: S({ id: str, outcome: str, winner: str, outcomeCites: ids,
    issues: { type: 'array', items: S({ issue: str, who: str, claim: str, result: { type: 'string', enum: ['받아들임', '일부 받아들임', '받아들이지 않음', '판단 안 함'] }, reason: str, cites: ids }) } }) },
  final: S({ summary: str, cites: ids })
});

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  if (!(await requireUser(request, env)).ok) return json({ error: '로그인한 뒤에 쓸 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const note = cleanNote(body);
  if (!note.docs.length) return json({ error: '노트에 판결문이 없어요.' }, 400);
  return slowJson(async () => {
    await noteLaws(note, env, { waitUntil, origin: new URL(request.url).origin });
    await loadCustomTerms(env);   // 관리자가 추가한 용어도 민감어 검사에 쓴다
    const c = client(env), tries = [];
    const r = await structured(c, { tries,
      system: `판결문 노트의 쟁점 정리 단계예요. 판결마다 다음을 정리해요.
- outcome: 주문에 따른 결과 한 줄(예: "피고인의 항소 기각", "원고 일부 승소: 위자료 1,000만 원").
- winner: 이 판결에서 이긴 쪽을 역할로(예: "검사(원심 유지)", "원고 일부", "피고"). 형사는 불복한 쪽이 받아들여졌는지로 정해요.
- issues: 쟁점마다 누가(who) 무엇을 주장했고(claim), 이 판결이 어떻게 판단했으며(result), 왜 그랬는지(reason), 근거 문단(cites). 주장은 당사자 칸과 항소·상고이유에서, 판단은 그 판결의 판단 부분에서 찾아요.
- final: 연결된 판결들을 통틀어 사건이 최종적으로 어떻게 끝났는지 한두 문장과 근거.
${RULES}`,
      note: noteText(note), user: '노트의 모든 판결을 정리해 주세요.', schema: SCHEMA, effort: 'medium', max_tokens: 24000
    });
    const docs = (r.docs || []).filter(d => note.docs.some(x => x.id === d.id));
    // 검증할 문장: 쟁점마다 "판단 + 이유", 판결마다 결과, 사건 전체 결과
    const claims = [];
    docs.forEach((d, di) => {
      claims.push({ text: `${d.outcome} (이긴 쪽: ${d.winner})`, cites: d.outcomeCites, at: [di, -1] });
      d.issues.forEach((x, ii) => claims.push({ text: `${x.who}의 주장 "${x.claim}"에 대해 ${x.result}: ${x.reason}`, cites: x.cites, at: [di, ii] }));
    });
    claims.push({ text: r.final.summary, cites: r.final.cites, at: [-1, -1] });
    const checked = await verify(c, note, claims);
    for (const cl of checked) {
      const v = { ok: cl.ok, verdict: cl.verdict, note: cl.note };
      const [di, ii] = cl.at;
      if (di < 0) r.final.check = v; else if (ii < 0) docs[di].check = v; else docs[di].issues[ii].check = v;
    }
    return { docs, final: r.final, stats: { total: checked.length, ok: checked.filter(x => x.ok).length, terms: checked.filter(x => x.terms).length, termHard: checked.filter(x => x.verdict === 'term-mismatch').length }, tries, laws: note.laws.map(l => ({ id: l.id, label: l.label })) };
  });
}
