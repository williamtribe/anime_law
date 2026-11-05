// 판결문 학습: 한 사건의 여러 심급 판결문 묶음. 원문은 KV(ASK_SOURCES)의 jd:set:<id>에만 둔다(저장소에 올리지 않는다).
// 묶음 JSON은 tools/jd_parse.mjs가 만든다: {id, title, at, atLabel, laws, docs:[{id, court, date, no, crimes, meta, blocks:[{id, kind, text, sens?}]}]}
export const JD_ID = /^[a-z0-9-]{2,40}$/;
export const setKey = id => `jd:set:${id}`;
export async function loadSet(env, id) {
  if (!env.ASK_SOURCES || !JD_ID.test(id || '')) return null;
  return env.ASK_SOURCES.get(setKey(id), 'json');
}
// Claude에게 줄 판결문: 문단마다 [d1-21] 같은 번호를 붙여 답에서 근거로 가리키게 한다.
export function setBlock(set) {
  return set.docs.map((d, i) => `<판결 id="${d.id}" 자리="${d.role || ['1심', '2심(항소심)', '3심(상고심)'][i] || ''}" 법원="${d.court}" 선고일="${d.date}" 사건번호="${d.no}" 사건명="${d.crimes}">
[당사자 칸] ${d.meta.join(' / ')}
${d.blocks.map(b => `[${b.id}] ${b.text}`).join('\n')}
</판결>`).join('\n\n') + (set.context && set.context.length ? `\n\n<판결문_밖_자료 주의="판결문이 아니에요. 언론 보도 등에서 출처를 확인한 것만 넣었어요">
${set.context.map(c => `[${c.id}] ${c.text} (출처: ${c.src})`).join('\n')}
</판결문_밖_자료>` : '');
}
