// 브라우저에서 실행: 모든 조합을 그려 보고 관계도 글자끼리 겹치거나, 노드를 덮거나, 화면 밖으로 나가는 경우를 찾는다.
// 사용(개발자 도구 콘솔, 420px 폭 권장):
//   eval(await (await fetch('tools/label_overlap.js')).text()); labelOverlap(u => u.id.startsWith('fr'))
function labelOverlap(pred = () => true) {
  const combos = facts => facts.reduce((r, ft) => {
    const vs = ft.radio ? ft.radio.map(o => o.v) : [true, false];
    return r.flatMap(c => vs.map(v => ({ ...c, [ft.k]: v })));
  }, [{}]);
  const out = [], saved = JSON.stringify(state);
  for (const u of UNITS.filter(pred)) for (const sc of u.scenes) {
    state.unit = u.id; state.scene[u.id] = sc.id;
    for (const c of combos(sc.facts)) {
      state.facts[sc.id] = { ...c }; renderAll();
      const svg = document.getElementById('graph'), vb = svg.viewBox.baseVal;
      const texts = [...svg.querySelectorAll(':scope > text')].map(t => ({ t: t.textContent, b: t.getBBox() }));
      const nodes = [...svg.querySelectorAll(':scope > circle')].filter(c => +c.getAttribute('r') >= 40)
        .map(c => ({ x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), r: 40 }));
      const hits = [];
      texts.forEach(({ t, b: a }, i) => {
        if (a.x < vb.x - 1 || a.y < vb.y - 1 || a.x + a.width > vb.x + vb.width + 1 || a.y + a.height > vb.y + vb.height + 1) hits.push('화면 밖: ' + t);
        texts.slice(i + 1).forEach(({ t: t2, b }) => {
          const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const dy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          if (dx > 2 && dy > 5) hits.push(t + ' × ' + t2);
        });
        for (const n of nodes) {
          const cx = Math.max(a.x, Math.min(n.x, a.x + a.width)), cy = Math.max(a.y + 4, Math.min(n.y, a.y + a.height - 4));
          if (t.length > 1 && Math.hypot(cx - n.x, cy - n.y) < n.r - 2) hits.push('노드 가림: ' + t);
        }
      });
      if (hits.length) out.push(`${u.id}/${sc.id} ${JSON.stringify(c)} → ${[...new Set(hits)].join(' | ')}`);
    }
  }
  state = JSON.parse(saved); renderAll();
  return out.length ? out : ['겹침 없음'];
}
