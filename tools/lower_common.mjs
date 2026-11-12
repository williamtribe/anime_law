// 하급심 직접 넣기 도구들이 함께 쓰는 것
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { caseFile } from '../server/law.mjs';
export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const dir = path.join(root, 'private', 'lower');
export const SITE = 'https://anime-law.pages.dev';
export const UA = 'anime-law-tools/1.0 (lower-court check)';   // 사이트 미들웨어가 기본 User-Agent를 막는다
export const scCase = no => { try { return JSON.parse(fs.readFileSync(path.join(root, 'assets', 'cases', caseFile(no)), 'utf8')); } catch (e) { return null; } };
export const dateKey = s => { const m = /(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})/.exec(String(s || '')); return m ? m[1] + m[2].padStart(2, '0') + m[3].padStart(2, '0') : ''; };
// 법제처(배포된 사이트의 /api/case)에 그 법원·선고일의 판결이 있나
export async function onLawGo(ref) {
  const r = await fetch(`${SITE}/api/case?no=${encodeURIComponent(ref.no)}&court=${encodeURIComponent(ref.court)}`, { headers: { 'User-Agent': UA } });
  const j = await r.json().catch(() => ({}));
  return !!(j.text && dateKey(j.date) === ref.date);
}
let nsId = null;
export function kvNamespace() {
  if (nsId) return nsId;
  const out = execFileSync('npx', ['wrangler', 'kv', 'namespace', 'list'], { cwd: root, encoding: 'utf8' });
  const list = JSON.parse(out.slice(out.indexOf('[')));
  nsId = (list.find(n => n.title === 'ASK_SOURCES') || {}).id;
  if (!nsId) throw new Error('KV 이름공간 ASK_SOURCES를 찾지 못했어요. npx wrangler login을 확인해 주세요.');
  return nsId;
}
export const wr = args => execFileSync('npx', ['wrangler', 'kv', 'key', ...args, '--remote', '--namespace-id', kvNamespace()], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
