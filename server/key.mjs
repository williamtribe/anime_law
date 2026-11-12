// Cloudflare 대시보드·wrangler에 키를 붙여 넣을 때 따라온 공백·줄바꿈·따옴표를 지운다.
// 이런 글자가 남으면 HTTP 헤더가 잘못돼 SDK가 "Connection error"만 낸다.
export const claudeKey = env => String(env.ANTHROPIC_API_KEY || '').replace(/[\s"'​﻿]/g, '');
// 연결 오류는 SDK가 원인을 cause에 담는다.
export const causeOf = e => (e && e.cause && (e.cause.message || String(e.cause))) || '';
