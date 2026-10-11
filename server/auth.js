// 질문 기능은 Claude API 비용이 드니 로그인한 사용자만 쓰게 한다.
// SUPABASE_URL·SUPABASE_ANON_KEY가 없으면(로컬 시험) 확인하지 않는다.
export async function requireUser(request, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return { ok: true, user: null };
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') || '');
  if (!m) return { ok: false };
  const r = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${m[1]}` }
  });
  if (!r.ok) return { ok: false };
  const u = await r.json();
  return u && u.id ? { ok: true, user: u } : { ok: false };
}
