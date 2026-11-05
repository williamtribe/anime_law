// POST /api/nb-news {docs} → 이 사건에 관한 기사·자료를 웹 검색으로 찾는다. 검색 결과에 실제로 있던 주소만 남긴다(로그인 필요).
import { json } from '../../server/law.mjs';
import { requireUser } from '../../server/auth.mjs';
import { cleanNote, MODEL, client, slowJson } from '../../server/nb.mjs';

const SYSTEM = `판결문 노트의 "판결문 밖 자료" 단계예요. 노트의 판결들(법원·선고일·사건번호·사건명)에 관한 기사, 국회 기록, 공식 발표 같은 자료를 웹 검색으로 찾아요.
- 반드시 웹 검색 결과에서 본 페이지만 내요. 주소(url)는 검색 결과의 주소를 그대로 써요.
- 자료마다 그 자료가 말하는 사실(fact)을 한두 문장으로, 판결문에 없는 내용을 중심으로 써요(예: 검찰의 구형, 국정감사 지적, 이후 법 개정).
- 자료마다 그 페이지 본문에서 fact를 뒷받침하는 문장 하나를 글자 그대로 옮겨 quote에 넣어요. 바꾸거나 줄이지 말아요. 서버가 페이지를 직접 열어 그 문장이 정말 있는지 확인해요.
- 피해자의 신상이나 피해 내용은 쓰지 않아요. 사람은 역할로 불러요.
- 정치적으로 한쪽에 치우친 표현은 쓰지 말고 자료가 말한 사실만 써요.
마지막에 아래 모양의 JSON 하나만 \`\`\`json 블록으로 써요.
{"items":[{"title":"…","outlet":"언론사·기관","date":"YYYY. M. D.","url":"https://…","fact":"…","quote":"본문에서 그대로 옮긴 문장"}],"note":"…"}`;

const squash = t => String(t).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;|&#160;/g, ' ').replace(/&quot;|&#34;/g, '"').replace(/&amp;/g, '&').replace(/&[a-z]+;|&#\d+;/gi, ' ')
  .replace(/[\s"'“”‘’`.,·…\-–—()\[\]「」『』<>]/g, '');
async function quoteCheck(url, quote) {
  if (squash(quote).length < 10) return { quoteOk: false, quoteNote: '인용문이 없어요' };
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; anime-law-notebook/1.0)', Accept: 'text/html,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { quoteOk: false, quoteNote: `원문을 열지 못했어요(${r.status})` };
    const ok = squash(await r.text()).includes(squash(quote));
    return { quoteOk: ok, quoteNote: ok ? '원문에서 확인' : '원문에서 못 찾음' };
  } catch (e) { return { quoteOk: false, quoteNote: '원문을 열지 못했어요' }; }
}

export async function onRequestPost({ request, env }) {
  if (!env.ANTHROPIC_API_KEY) return json({ error: '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요.' }, 503);
  if (!(await requireUser(request, env)).ok) return json({ error: '로그인한 뒤에 쓸 수 있어요.' }, 401);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: '요청 형식이 잘못됐어요.' }, 400); }
  const note = cleanNote(body);
  if (!note.docs.length) return json({ error: '노트에 판결문이 없어요.' }, 400);
  const list = note.docs.map(d => `- ${d.court} ${d.date} 선고 ${d.no} (${d.crimes})`).join('\n');
  return slowJson(async () => {
    const c = client(env);
    const messages = [{ role: 'user', content: `[노트의 판결]\n${list}\n\n이 사건에 관한 판결문 밖 자료를 찾아 주세요.` }];
    let msg, seen = new Set();
    for (let i = 0; i < 4; i++) {   // 검색이 길어지면 pause_turn으로 멈추니 이어 가게 한다
      msg = await c.beta.messages.stream({
        model: MODEL, max_tokens: 16000, output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        system: SYSTEM, tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 6 }], messages
      }).finalMessage();
      for (const b of msg.content) if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const x of b.content) if (x.url) seen.add(x.url);
      if (msg.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: msg.content });
    }
    if (msg.stop_reason === 'refusal') return { error: '이 사건의 자료는 찾을 수 없어요.' };
    const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    const m = [...text.matchAll(/```json\s*([\s\S]*?)```/g)].pop();
    let r;
    try { r = JSON.parse(m ? m[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch (e) { return { error: '찾은 결과를 읽지 못했어요. 다시 해 주세요.' }; }
    const items = (Array.isArray(r.items) ? r.items : []).slice(0, 10).map(x => ({
      title: String(x.title || '').slice(0, 120), outlet: String(x.outlet || '').slice(0, 40), date: String(x.date || '').slice(0, 20),
      url: /^https?:\/\//.test(x.url || '') ? String(x.url).slice(0, 400) : '', fact: String(x.fact || '').slice(0, 400), quote: String(x.quote || '').slice(0, 600)
    })).filter(x => x.url && x.fact);
    // 검사: 검색 결과에 실제로 있던 주소인가
    // 검사 ② 서버가 그 페이지를 직접 열어 인용문이 글자 그대로 있는지(빈칸·문장부호·태그는 무시)
    await Promise.all(items.map(async x => {
      x.fromSearch = seen.has(x.url);
      Object.assign(x, await quoteCheck(x.url, x.quote));
    }));
    return { items, note: String(r.note || '').slice(0, 300), stats: { total: items.length, fromSearch: items.filter(x => x.fromSearch).length, quoteOk: items.filter(x => x.quoteOk).length } };
  });
}
