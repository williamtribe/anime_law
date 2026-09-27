#!/usr/bin/env node
// 공개 전 기본 인물(실존 인물 사진·로고·캐릭터 이미지)을 git 기록에서 꺼내 Supabase의 비공개 영역에 올린다.
// 사진은 저장소 파일이나 배포 빌드에 다시 넣지 않는다. private_members에 있는 사람만 앱에서 볼 수 있다.
//
// 사용:
//   node tools/private_cast.mjs --dry-run                 # 꺼낼 인물 목록만 보기
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node tools/private_cast.mjs
// service_role 키는 이 스크립트에만 쓰고 앱·저장소·Cloudflare에 넣지 않는다.
import { execFileSync } from 'node:child_process';

const COMMIT = 'edce8bf';   // 가상 인물로 바꾸기 직전의 main
const BUCKET = 'private-cast';
// 예전 autoAssign의 NEUTRAL 순서: 피해자 자리는 덴지부터
const ORDER = ['seed-dj','seed-yj','seed-sk','seed-sw','seed-cs','seed-kg','seed-rj','seed-mm','seed-jh','seed-mk','seed-wr','seed-rz','seed-ds'];

const html = execFileSync('git', ['show', `${COMMIT}:index.html`], { encoding: 'utf8', maxBuffer: 64 << 20 });
const people = [...html.matchAll(/\{id:"(seed-[a-z]+)", name:"([^"]+)", (?:tag:"([a-z]+)", )?img:"data:image\/jpeg;base64,([^"]+)"\}/g)]
  .map(([, id, name, tag, b64]) => ({ id, name, tag: tag || null, b64 }))
  .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
if (!people.length) { console.error(`${COMMIT}에서 인물을 찾지 못했어요.`); process.exit(1); }

if (process.argv.includes('--dry-run')) {
  for (const p of people) console.log(`${p.id}\t${p.name}\t${p.tag || '-'}\t${Math.round(p.b64.length * 0.75 / 1024)}KB`);
  process.exit(0);
}

const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('SUPABASE_URL과 SUPABASE_SERVICE_ROLE_KEY를 넣어 주세요.'); process.exit(1); }
const auth = { apikey: key, Authorization: `Bearer ${key}` };

for (const [i, p] of people.entries()) {
  const path = `${p.id}.jpg`;
  let r = await fetch(`${url}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: Buffer.from(p.b64, 'base64')
  });
  if (!r.ok) { console.error(`${p.name} 사진 업로드 실패: ${r.status} ${await r.text()}`); process.exit(1); }
  r = await fetch(`${url}/rest/v1/private_people`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ id: p.id, name: p.name, tag: p.tag, img_path: path, sort: i })
  });
  if (!r.ok) { console.error(`${p.name} 행 저장 실패: ${r.status} ${await r.text()}`); process.exit(1); }
  console.log(`올림: ${p.name}`);
}
console.log(`완료: ${people.length}명. private_members에 이메일을 넣은 사람만 볼 수 있어요.`);
