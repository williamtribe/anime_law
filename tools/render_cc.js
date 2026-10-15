#!/usr/bin/env node
// 개념 영상 "채권자대위란?"을 1080×1920 MP4로 만든다(화면 녹화 대신). 아이폰 화면 녹화는 사파리 소리를 느리게·빠르게 망가뜨린다.
//
//   python3 -m http.server 8765 &   # 저장소 루트에서(config.js가 있어야 덴지·마키마·레제가 나온다)
//   node tools/render_cc.js [--concept dw|fr] [--add-cast 인물.json] [--out cc.mp4] [--ghost 사진] [--hook '덴지가 레제를|쫓아낼 수 있을까?'|--no-hook] [--lead 1] [--site 'coming soon'] [--url …]
//
// --concept: dw 채권자대위란?(기본) · fr 채권자취소란?(치이카와·모몽가·세이렌). 녹음은 assets/cc/<concept>-all.mp3, 시각은 <concept>.json.
// --add-cast: DB에 아직 없는 인물을 이 영상에서만 더한다([{id,name,tag,img,sort}] JSON, 저장소에 넣지 않는 파일).
// 애니메이션을 멈춰 두고 한 프레임(1/30초)씩 앞으로 돌려 찍은 뒤, assets/cc/dw-all.mp3와 합친다. 장면은 dw.json 시각에 맞춘다.
// 처음 --lead초(기본 1초)는 소리 없이 1장면을 보여 줘서 첫 낱말이 안 잘리게 한다. 아래 사이트 주소 자리는 --site 글(기본 coming soon)로 바꾼다.
// --hook: 처음에 폭발 효과(번쩍·충격파·불꽃·큰 글자 흔들림)와 함께 질문을 띄우고, assets/cc/boom.mp3(폭발음)와 hook.mp3(Adam)를 튼다.
//   글의 |는 줄바꿈이다. hook.mp3가 없거나 --no-hook이면 인트로 없이 --lead초를 쉰다. 두 녹음은 tools/tts_elevenlabs.py --hook로 만든다.
// 릴스는 위(약 280px)·아래(약 220px)와 오른쪽 아래 아이콘이 화면을 가려서, 기본으로 틀 안쪽 여백을 넓혀 내용을 가운데로 모은다
//   (좌우는 거의 그대로, 제목·자막을 조금 줄여 그림 크기를 지킨다). --no-safe면 예전처럼 꽉 채운다. --stills 1,3,5면 그 장면 사진만 찍는다.
// --ghost 사진은 6·7장면(GHOSTRIDING)에 띄운다. 저작권 있는 사진은 이 영상에만 쓰고 저장소·사이트에 넣지 않는다.
// ffmpeg가 없으면 `pip install imageio-ffmpeg`.
const fs=require('fs'),path=require('path'),os=require('os'),{execSync,execFileSync}=require('child_process');
const pw=(()=>{try{return require('playwright');}catch(e){return require(execSync('npm root -g').toString().trim()+'/playwright');}})();
const arg=(k,d)=>{const i=process.argv.indexOf(k);return i>0?process.argv[i+1]:d;};
const ROOT=path.join(__dirname,'..'),OUT=path.resolve(arg('--out','cc.mp4')),GHOST=arg('--ghost');
// 프록시를 쓰면 Playwright가 localhost까지 프록시로 보내서, localhost 대신 이 컴퓨터의 IP로 접속하고 그 IP는 프록시에서 뺀다.
const PROXY=process.env.HTTPS_PROXY,LAN=(Object.values(os.networkInterfaces()).flat().find(i=>i&&i.family==='IPv4'&&!i.internal)||{}).address;
const URL=arg('--url','http://localhost:8765/index.html').replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/])/,m=>PROXY&&LAN?'//'+LAN:m);
const SAFE=!process.argv.includes('--no-safe');
const FPS=30,HOLD=1.0,LEAD=Number(arg('--lead','1')),SITE=arg('--site','coming soon');   // 끝나고 1초 더 보여 준다
const ffmpeg=(()=>{try{return execSync('command -v ffmpeg').toString().trim();}catch(e){return execSync(`python3 -c "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"`).toString().trim();}})();
const CID=arg('--concept','dw'),ADD=arg('--add-cast');
const {starts,total}=JSON.parse(fs.readFileSync(path.join(ROOT,`assets/cc/${CID}.json`),'utf8'));
const CC=f=>path.join(ROOT,'assets/cc',f),dur=f=>{const m=/Duration: (\d+):(\d+):([\d.]+)/.exec(require('child_process').spawnSync(ffmpeg,['-i',f]).stderr.toString());return m?(+m[1])*3600+(+m[2])*60+(+m[3]):0;};
const HOOK=CID==='dw'&&!process.argv.includes('--no-hook')&&fs.existsSync(CC('hook.mp3'))&&fs.existsSync(CC('boom.mp3'))?arg('--hook','덴지가 레제를|쫓아낼 수 있을까?'):null;
const VOICE_AT=0.25,HOOK_DUR=HOOK?VOICE_AT+dur(CC('hook.mp3'))+0.5:0;   // 인트로 길이: 목소리가 끝나고 0.5초
const T0=HOOK?HOOK_DUR+0.2:LEAD;   // 본편 녹음이 시작하는 시각

(async()=>{
  const b=await pw.chromium.launch({proxy:PROXY?{server:PROXY,bypass:['localhost','127.0.0.1',LAN].filter(Boolean).join(',')}:undefined});
  const ctx=await b.newContext({viewport:{width:420,height:900},deviceScaleFactor:3});
  // 브라우저가 프록시 인증서를 못 믿는 환경을 위해 Supabase 요청은 Node가 대신 받아 온다.
  await ctx.route(/^https:\/\//,async r=>{try{
    const res=await r.fetch();
    if(ADD&&/\/rest\/v1\/cast_people/.test(r.request().url())){const rows=await res.json(),add=JSON.parse(fs.readFileSync(ADD,'utf8'));
      await r.fulfill({response:res,json:rows.filter(x=>!add.some(a=>a.id===x.id)).concat(add)});return;}
    await r.fulfill({response:res});}catch(e){await r.abort();}});
  const p=await ctx.newPage();
  await p.addInitScript(()=>localStorage.setItem('cc-intro-seen','1'));
  await p.goto(URL);
  await p.waitForFunction(cid=>cid==='fr'?typeof frPeople==='function'&&frPeople().c.name==='치이카와':typeof ccPeople==='function'&&ccPeople().d.name==='덴지',CID,{timeout:20000})
    .catch(()=>console.warn('기본 인물을 못 불러와서 가상 인물로 찍어요(config.js·--add-cast 확인).'));
  await p.evaluate(cid=>{window.__ghost=cid==='dw';setStory(true);state.story.mode=cid;$('stMode').value=cid;state.story.cc=1;renderStory();},CID);
  const ghost=GHOST?'data:image/'+(GHOST.endsWith('.png')?'png':GHOST.endsWith('.webp')?'webp':'jpeg')+';base64,'+fs.readFileSync(GHOST).toString('base64'):null;
  await p.evaluate(({ghost,site,safe})=>{
    const st=document.createElement('style');
    st.textContent=`.st-wrap{position:fixed!important;left:0;top:0;width:360px!important;max-width:none!important;z-index:99999;margin:0!important}
      .st-frame{border:0!important;border-radius:0!important;position:relative}
      ${safe?`.st-frame{padding:24cqw 6cqw 20cqw!important;gap:2.4cqw!important}.st-top h2{font-size:6.2cqw!important}.st-top p{font-size:3cqw!important}
        .cc{gap:2cqw!important}.cc-cap{font-size:4.1cqw!important;min-height:0!important;padding:2.6cqw 3.4cqw!important}`:''}
      #ccGhostImg{position:absolute;left:${safe?'5%':'4%'};bottom:${safe?'17%':'7%'};width:34%;border-radius:2cqw;box-shadow:0 2cqw 6cqw rgba(0,0,0,.45);transform:rotate(-7deg);opacity:0;transition:opacity .4s}
      #ccGhostImg.on{opacity:1;animation:ghostpop .6s ease-out}
      @keyframes ghostpop{0%{transform:rotate(-7deg) scale(.4)}70%{transform:rotate(-7deg) scale(1.1)}100%{transform:rotate(-7deg) scale(1)}}`;
    document.head.appendChild(st);
    if(ghost){const i=document.createElement('img');i.id='ccGhostImg';i.src=ghost;document.querySelector('.st-frame').appendChild(i);}
    document.querySelector('.st-foot span:last-child').textContent=site;
  },{ghost,site:SITE,safe:SAFE});
  if(HOOK)await p.evaluate(text=>{
    const st=document.createElement('style');
    st.textContent=`#ccHook{position:absolute;inset:0;z-index:50;overflow:hidden;background:#120303;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7cqw;transition:opacity .3s}
      #ccHook.out{opacity:0}
      #ccHook .bg{position:absolute;inset:-30%;background:radial-gradient(circle at 50% 46%,#fff3b0 0%,#ffb13b 12%,#ff5a1a 26%,#8c1a05 46%,#1c0503 70%);animation:hkbg .7s cubic-bezier(.2,.8,.2,1) both}
      #ccHook .flash{position:absolute;inset:0;background:#fff;animation:hkflash .35s ease-out both}
      #ccHook .ring{position:absolute;left:50%;top:46%;width:30cqw;height:30cqw;margin:-15cqw;border-radius:50%;border:3cqw solid #fff4c8;animation:hkring .75s ease-out both}
      #ccHook .ring.r2{animation-delay:.14s;border-color:#ffb13b}
      #ccHook .sp{position:absolute;left:50%;top:46%;width:2.2cqw;height:9cqw;margin:-4.5cqw -1.1cqw;border-radius:2cqw;background:#ffe27a;animation:hksp .65s ease-out both}
      #ccHook .t{position:relative;font:900 11.5cqw/1.18 "Pretendard","Noto Sans KR",sans-serif;color:#fff;text-align:center;letter-spacing:-.04em;
        -webkit-text-stroke:1.1cqw #000;paint-order:stroke fill;text-shadow:0 0 5cqw #ff7a1a,0 1.2cqw 0 #000;
        animation:hktext .5s cubic-bezier(.2,1.4,.4,1) both,hkshake .09s linear .5s 9}
      #ccHook .faces{position:relative;display:flex;gap:14cqw}
      #ccHook .f{width:27cqw;height:27cqw;border-radius:50%;border:1.4cqw solid #fff;background:#333 center/cover;box-shadow:0 0 6cqw #ff5a1a;animation:hkin .45s cubic-bezier(.2,1.5,.4,1) .3s both}
      #ccHook .f.l{--x:-80cqw;--r:-30deg}#ccHook .f.r{--x:80cqw;--r:30deg}
      @keyframes hkbg{0%{transform:scale(.1);opacity:0}40%{opacity:1}100%{transform:scale(1)}}
      @keyframes hkflash{0%{opacity:1}100%{opacity:0}}
      @keyframes hkring{0%{transform:scale(.1);opacity:1}100%{transform:scale(4.2);opacity:0}}
      @keyframes hksp{0%{transform:rotate(var(--a)) translateY(0) scaleY(.4);opacity:1}100%{transform:rotate(var(--a)) translateY(-62cqw) scaleY(1);opacity:0}}
      @keyframes hktext{0%{transform:scale(3.6) rotate(-6deg);opacity:0}60%{opacity:1}100%{transform:scale(1) rotate(-3deg)}}
      @keyframes hkshake{0%{translate:0 0}25%{translate:-1.4cqw .6cqw}50%{translate:1.2cqw -.8cqw}75%{translate:-.6cqw .4cqw}100%{translate:0 0}}
      @keyframes hkin{0%{transform:translateX(var(--x)) rotate(var(--r)) scale(.5);opacity:0}100%{transform:none;opacity:1}}`;
    document.head.appendChild(st);
    const n=ccPeople(),h=document.createElement('div');h.id='ccHook';
    const face=(p,c)=>`<div class="f ${c}" style="${p.img?`background-image:url('${p.img}')`:''}"></div>`;
    h.innerHTML='<div class="bg"></div>'+Array.from({length:16},(_,i)=>`<div class="sp" style="--a:${i*22.5+(i%2?8:0)}deg;animation-delay:${(i%3)*.04}s"></div>`).join('')
      +'<div class="ring"></div><div class="ring r2"></div>'
      +`<div class="t">${text.split('|').map(s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))).join('<br>')}</div>`
      +`<div class="faces">${face(n.d,'l')}${face(n.r,'r')}</div><div class="flash"></div>`;
    document.querySelector('.st-frame').appendChild(h);
  },HOOK);
  await p.evaluate(()=>document.fonts.ready);
  await p.waitForTimeout(500);
  const box=await p.locator('.st-frame').boundingBox();
  if(process.argv.includes('--stills')){   // 장면 사진만 찍어서 배치를 빨리 확인한다
    for(const n of arg('--stills','1').split(',').map(Number)){
      await p.evaluate(n=>{state.story.cc=n;renderConcept();const g=document.getElementById('ccGhostImg');if(g)g.classList.toggle('on',window.__ghost&&(n===6||n===7));},n);
      await p.waitForTimeout(1500);await p.screenshot({path:OUT.replace(/\.mp4$/,'')+`-${n}.png`,clip:box});}
    await b.close();return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cc-frames-'));
  const N=Math.ceil((Number(arg('--seconds',0))||T0+total+HOLD)*FPS);   // --seconds 4: 앞 4초만(미리 보기)
  let step=0;
  for(let f=0;f<N;f++){
    const t=f/FPS-T0;let n=1;
    const hk=!HOOK?'':f/FPS>=HOOK_DUR?'gone':f/FPS>=HOOK_DUR-0.3?'out':'';while(n<starts.length&&t>=starts[n])n++;
    await p.evaluate(({n,go,dt,hk})=>{
      const h=document.getElementById('ccHook');if(h){if(hk==='gone')h.remove();else h.classList.toggle('out',hk==='out');}
      if(go){state.story.cc=n;renderConcept();const g=document.getElementById('ccGhostImg');if(g)g.classList.toggle('on',window.__ghost&&(n===6||n===7));}
      window.__seen=window.__seen||new WeakSet();
      for(const a of document.getAnimations()){   // 애니메이션을 멈추고 한 프레임씩 직접 넘긴다
        // 스크립트로 멈춘 CSS 애니메이션은 클래스가 빠져도 크롬이 안 지운다(2장면 흔들림이 끝까지 남음). 더 안 걸려 있으면 지운다.
        if(a.animationName&&!getComputedStyle(a.effect.target).animationName.split(', ').includes(a.animationName)){a.cancel();continue;}
        if(!window.__seen.has(a)){window.__seen.add(a);a.pause();a.currentTime=0;}
        else{a.pause();a.currentTime=(a.currentTime||0)+dt;}}
    },{n,go:n!==step,dt:1000/FPS,hk});
    step=n;
    await p.screenshot({path:path.join(dir,String(f).padStart(5,'0')+'.jpg'),type:'jpeg',quality:92,clip:box});
    if(f%150===0)process.stdout.write(`${f}/${N} `);
  }
  await b.close();
  console.log('\n프레임 완료, 인코딩 중…');
  execFileSync(ffmpeg,['-y','-loglevel','error','-framerate',String(FPS),'-i',path.join(dir,'%05d.jpg'),
    '-i',CC(`${CID}-all.mp3`),...(HOOK?['-i',CC('boom.mp3'),'-i',CC('hook.mp3')]:[]),'-vf','scale=1080:1920:flags=lanczos,format=yuv420p',
    '-c:v','libx264','-preset','medium','-crf','18','-r',String(FPS),'-c:a','aac','-b:a','192k','-ar','48000',
    ...(HOOK?['-filter_complex',`[1]adelay=${Math.round(T0*1000)}:all=1[m];[2]volume=0.7[b];[3]adelay=${Math.round(VOICE_AT*1000)}:all=1[h];[m][b][h]amix=inputs=3:normalize=0:duration=longest,alimiter=limit=0.9:level=disabled,apad[a]`,'-map','0:v','-map','[a]']
            :['-af',`adelay=${Math.round(LEAD*1000)}:all=1,apad`]),'-t',String(N/FPS),'-movflags','+faststart',OUT],{stdio:'inherit'});
  fs.rmSync(dir,{recursive:true,force:true});
  console.log('완료:',OUT);
})().catch(e=>{console.error(e);process.exit(1);});
