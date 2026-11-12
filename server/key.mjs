import Anthropic from '@anthropic-ai/sdk';

// Cloudflare 대시보드·wrangler에 키를 붙여 넣을 때 따라온 공백·줄바꿈·따옴표를 지운다.
// 이런 글자가 남으면 HTTP 헤더가 잘못돼 SDK가 "Connection error"만 낸다.
export const claudeKey = env => String(env.ANTHROPIC_API_KEY || '').replace(/[\s"'​﻿]/g, '');
// 연결 오류는 SDK가 원인을 cause에 담는다.
export const causeOf = e => (e && e.cause && (e.cause.message || String(e.cause))) || '';

// OpenRouter 키(sk-or-…)면 OpenRouter의 Anthropic 호환 주소로 보낸다.
// 호출하는 쪽 코드는 그대로 두고, 보내기 직전에 모델 이름(claude-opus-5-5 → anthropic/claude-opus-5.5)을 바꾸고
// OpenRouter가 모르는 것(fallbacks, anthropic-beta 헤더: OpenRouter가 알아서 붙인다)을 뺀다.
export const isOpenRouter = env => claudeKey(env).startsWith('sk-or-');
export const routerModel = m => String(m).replace(/^claude-([a-z]+)-(\d+)-(\d+)$/, 'anthropic/claude-$1-$2.$3');

function routerFetch(url, init = {}) {
  let body = init.body;
  if (typeof body === 'string' && body.startsWith('{')) {
    try {
      const j = JSON.parse(body);
      if (j.model) j.model = routerModel(j.model);
      delete j.fallbacks;
      body = JSON.stringify(j);
    } catch (e) {}
  }
  const headers = new Headers(init.headers || {});
  headers.delete('anthropic-beta');
  const u = String(url).replace(/\?beta=true$/, '');   // SDK의 beta 경로 표시는 Anthropic 전용
  return fetch(u, { ...init, body, headers });
}

export function claudeClient(env) {
  const key = claudeKey(env);
  if (key.startsWith('sk-or-')) return new Anthropic({ apiKey: null, authToken: key, baseURL: 'https://openrouter.ai/api', fetch: routerFetch });
  return new Anthropic({ apiKey: key });
}
