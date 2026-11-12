// 관리자가 추가한 법률 용어(KV ASK_SOURCES의 terms:custom, JSON 배열). 코드의 용어(legal-terms.mjs)에 더해 쓴다.
import { useCustom } from '../legal-terms.mjs';

export const TERMS_KEY = 'terms:custom';
let cached = null, cachedAt = 0;
// 같은 isolate 안에서는 1분 동안 다시 읽지 않는다(KV 읽기를 아끼고, 고친 뒤 1분 안에 반영된다)
export async function loadCustomTerms(env, fresh = false) {
  if (!env.ASK_SOURCES) return [];
  if (fresh || !cached || Date.now() - cachedAt > 60000) {
    try { cached = (await env.ASK_SOURCES.get(TERMS_KEY, 'json')) || []; } catch (e) { cached = cached || []; }
    cachedAt = Date.now();
  }
  useCustom(cached);
  return cached;
}
export function setCustomCache(list) { cached = list; cachedAt = Date.now(); useCustom(list); }
