#!/usr/bin/env node
// 개념 영상 "채권자대위란?"을 1080×1920 MP4로 만든다(화면 녹화 대신). 아이폰 화면 녹화는 사파리 소리를 느리게·빠르게 망가뜨린다.
//
//   python3 -m http.server 8765 &   # 저장소 루트에서(config.js가 있어야 덴지·마키마·레제가 나온다)
//   node tools/render_cc.js [--out cc.mp4] [--ghost 사진] [--lead 1] [--site 'coming soon'] [--url http://localhost:8765/index.html]
//
// 애니메이션을 멈춰 두고 한 프레임(1/30초)씩 앞으로 돌려 찍은 뒤, assets/cc/dw-all.mp3와 합친다. 장면은 dw.json 시각에 맞춘다.
// 처음 --lead초(기본 1초)는 소리 없이 1장면을 보여 줘서 첫 낱말이 안 잘리게 한다. 아래 사이트 주소 자리는 --site 글(기본 coming soon)로 바꾼다.
// --ghost 사진은 6·7장면(GHOSTRIDING)에 띄운다. 저작권 있는 사진은 이 영상에만 쓰고 저장소·사이트에 넣지 않는다.
// ffmpeg가 없으면 `pip install imageio-ffmpeg`.
const fs=require('fs'),path=require('path'),os=require('os'),{execSync,execFileSync}=require('child_process');
const pw=(()=>{try{return require('playwright');}catch(e){return require(execSync('npm root -g').toString().trim()+'/playwright');}})();
const arg=(k,d)=>{const i=process.argv.indexOf(k);return i>0?process.argv[i+1]:d;};
const ROOT=path.join(__dirname,'..'),OUT=path.resolve(arg('--out','cc.mp4')),GHOST=arg('--ghost');
// 프록시를 쓰면 Playwright가 localhost까지 프록시로 보내서, localhost 대신 이 컴퓨터의 IP로 접속하고 그 IP는 프록시에서 뺀다.
const PROXY=process.env.HTTPS_PROXY,LAN=(Object.values(os.networkInterfaces()).flat().find(i=>i&&i.family==='IPv4'&&!i.internal)||{}).address;
const URL=arg('--url','http://localhost:8765/index.html').replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/])/,m=>PROXY&&LAN?'//'+LAN:m);
const FPS=30,HOLD=1.0,LEAD=Number(arg('--lead','1')),SITE=arg('--site','coming soon');   // 끝나고 1초 더 보여 준다
const ffmpeg=(()=>{try{return execSync('command -v ffmpeg').toString().trim();}catch(e){return execSync(`python3 -c "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"`).toString().trim();}})();
const {starts,total}=JSON.parse(fs.readFileSync(path.join(ROOT,'assets/cc/dw.json'),'utf8'));

(async()=>{
  const b=await pw.chromium.launch({proxy:PROXY?{server:PROXY,bypass:['localhost','127.0.0.1',LAN].filter(Boolean).join(',')}:undefined});
  const ctx=await b.newContext({viewport:{width:420,height:900},deviceScaleFactor:3});
  // 브라우저가 프록시 인증서를 못 믿는 환경을 위해 Supabase 요청은 Node가 대신 받아 온다.
  await ctx.route(/^https:\/\//,async r=>{try{await r.fulfill({response:await r.fetch()});}catch(e){await r.abort();}});
  const p=await ctx.newPage();
  await p.addInitScript(()=>localStorage.setItem('cc-intro-seen','1'));
  await p.goto(URL);
  await p.waitForFunction(()=>typeof ccPeople==='function'&&ccPeople().d.name==='덴지',null,{timeout:20000})
    .catch(()=>console.warn('덴지·마키마·레제를 못 불러와서 가상 인물로 찍어요(config.js 확인).'));
  await p.evaluate(()=>{setStory(true);state.story.mode='dw';$('stMode').value='dw';state.story.cc=1;renderStory();});
  const ghost=GHOST?'data:image/'+(GHOST.endsWith('.png')?'png':GHOST.endsWith('.webp')?'webp':'jpeg')+';base64,'+fs.readFileSync(GHOST).toString('base64'):null;
  await p.evaluate(({ghost,site})=>{
    const st=document.createElement('style');
    st.textContent=`.st-wrap{position:fixed!important;left:0;top:0;width:360px!important;max-width:none!important;z-index:99999;margin:0!important}
      .st-frame{border:0!important;border-radius:0!important;position:relative}
      #ccGhostImg{position:absolute;left:4%;bottom:7%;width:34%;border-radius:2cqw;box-shadow:0 2cqw 6cqw rgba(0,0,0,.45);transform:rotate(-7deg);opacity:0;transition:opacity .4s}
      #ccGhostImg.on{opacity:1;animation:ghostpop .6s ease-out}
      @keyframes ghostpop{0%{transform:rotate(-7deg) scale(.4)}70%{transform:rotate(-7deg) scale(1.1)}100%{transform:rotate(-7deg) scale(1)}}`;
    document.head.appendChild(st);
    if(ghost){const i=document.createElement('img');i.id='ccGhostImg';i.src=ghost;document.querySelector('.st-frame').appendChild(i);}
    document.querySelector('.st-foot span:last-child').textContent=site;
  },{ghost,site:SITE});
  await p.evaluate(()=>document.fonts.ready);
  await p.waitForTimeout(500);
  const box=await p.locator('.st-frame').boundingBox();
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cc-frames-'));
  const N=Math.ceil((LEAD+total+HOLD)*FPS);
  let step=0;
  for(let f=0;f<N;f++){
    const t=f/FPS-LEAD;let n=1;while(n<starts.length&&t>=starts[n])n++;
    await p.evaluate(({n,go,dt})=>{
      if(go){state.story.cc=n;renderConcept();const g=document.getElementById('ccGhostImg');if(g)g.classList.toggle('on',n===6||n===7);}
      window.__seen=window.__seen||new WeakSet();
      for(const a of document.getAnimations()){   // 애니메이션을 멈추고 한 프레임씩 직접 넘긴다
        // 스크립트로 멈춘 CSS 애니메이션은 클래스가 빠져도 크롬이 안 지운다(2장면 흔들림이 끝까지 남음). 더 안 걸려 있으면 지운다.
        if(a.animationName&&!getComputedStyle(a.effect.target).animationName.split(', ').includes(a.animationName)){a.cancel();continue;}
        if(!window.__seen.has(a)){window.__seen.add(a);a.pause();a.currentTime=0;}
        else{a.pause();a.currentTime=(a.currentTime||0)+dt;}}
    },{n,go:n!==step,dt:1000/FPS});
    step=n;
    await p.screenshot({path:path.join(dir,String(f).padStart(5,'0')+'.jpg'),type:'jpeg',quality:92,clip:box});
    if(f%150===0)process.stdout.write(`${f}/${N} `);
  }
  await b.close();
  console.log('\n프레임 완료, 인코딩 중…');
  execFileSync(ffmpeg,['-y','-loglevel','error','-framerate',String(FPS),'-i',path.join(dir,'%05d.jpg'),
    '-i',path.join(ROOT,'assets/cc/dw-all.mp3'),'-vf','scale=1080:1920:flags=lanczos,format=yuv420p',
    '-c:v','libx264','-preset','medium','-crf','18','-r',String(FPS),'-c:a','aac','-b:a','192k','-ar','48000',
    '-af',`adelay=${Math.round(LEAD*1000)}:all=1,apad`,'-t',String(N/FPS),'-movflags','+faststart',OUT],{stdio:'inherit'});
  fs.rmSync(dir,{recursive:true,force:true});
  console.log('완료:',OUT);
})().catch(e=>{console.error(e);process.exit(1);});
