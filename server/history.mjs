// 질문 기록. 사용자·판례마다 한 덩어리로 KV(바인딩 ASK_SOURCES)에 둔다: chat:<사용자 id>:<사건번호>.
// 본인 것만 읽고 지운다(/api/history). 저장은 /api/ask가 답을 다 만든 뒤에 한다.
const MAX_TURNS = 40, MAX_A = 12000;
export const chatKey = (uid, no) => `chat:${uid}:${no}`;
export const uidOf = auth => (auth.user && auth.user.id) || 'local';   // local: Supabase 설정이 없는 localhost 시험

export async function saveTurn(env, uid, no, scene, q, a) {
  if (!env.ASK_SOURCES || !a) return;
  const kv = env.ASK_SOURCES, key = chatKey(uid, no);
  const old = (await kv.get(key, 'json')) || { no, turns: [] };
  const now = new Date().toISOString();
  old.turns.push({ q, a: a.slice(0, MAX_A), t: now });
  old.turns = old.turns.slice(-MAX_TURNS);
  if (typeof scene === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(scene)) old.scene = scene;
  await kv.put(key, JSON.stringify(old), { metadata: { no, scene: old.scene || '', n: old.turns.length, last: now, q: q.slice(0, 80) } });
}
