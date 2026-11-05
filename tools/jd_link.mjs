#!/usr/bin/env node
// 엔진 ② 사건 묶기: 묶음 JSON 안의 판결문끼리 서로 가리키는 곳을 찾는다(법제처 없이 판결문 글만으로). 규칙은 jd-core.mjs의 linkDocs.
// 사용: node tools/jd_link.mjs private/jd/<묶음id>.json
import fs from 'node:fs';
import { linkDocs } from '../jd-core.mjs';

const set = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const r = linkDocs(set.docs);
const label = id => { const d = set.docs.find(x => x.id === id); return `${id} ${d.court} ${d.no}`; };
console.log(JSON.stringify({ ...r, chains: r.chains.map(c => c.map(label)) }, null, 1));
