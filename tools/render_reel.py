#!/usr/bin/env python3
"""짤 + 내레이션 릴스(1080×1920 MP4)를 만든다. 앱 화면이 아니라 글·사진 슬라이드용이다.

    ELEVENLABS_API_KEY=... python3 tools/render_reel.py reels/khala [--draft] [--stills] [--out reel.mp4]

<폴더>/script.json의 장면마다 그림(<폴더>/img/…)·제목(head)·자막(cap, |는 줄바꿈)·녹음 글(say, 없으면 cap)을 둔다.
- 녹음: ELEVENLABS_API_KEY가 있으면 Adam(eleven_multilingual_v2, stability 0.45·similarity 0.8), 없거나 --draft면 macOS say(Yuna)로
  타이밍만 맞춘 초안을 만든다. <폴더>/audio/<id>.mp3에 두고, 글이 바뀐 장면만 다시 만든다.
- 그림이 없으면 "짤 자리" 칸에 hint와 파일 이름을 보여 준다. img가 목록이면 나란히 놓고(seq:true면 장면 동안 한 장씩 넘기고(seq_at:[0, 초, …]면 그 시각마다), stack:true면 위아래로 쌓는다), bar:[x,y,w,h](그림 비율, 그림마다 다르면 목록의 목록)면 눈 작대기를 그린다.
- diag:[초, 초]면 그림 둘을 왼쪽 아래·오른쪽 위에 그 시각마다 띄운다(cap 없이 say만 읽는 첫 장면용, 진행 점·자막 없음).
- audio:'파일.mp3'면 새로 녹음하지 않고 <폴더>/audio/의 그 파일을 쓴다.
- seq_on:[낱말, …]이면 녹음의 글자별 시각(ElevenLabs with-timestamps)에서 그 낱말이 시작될 때 다음 그림으로 넘긴다.
- 자막의 *낱말*은 노란색으로 강조한다. punch_on:[낱말]이면 그 낱말에서 화면을 순간 확대·번쩍한다.
- 효과음: 대본의 sfx {이름: [ElevenLabs 효과음 설명, 초]}로 audio/sfx_<이름>.mp3를 만든다. trans_sfx는 장면이 바뀔 때마다,
  장면의 sfx [[이름, 낱말|null, 크기]]는 그 낱말을 말할 때 섞는다.
- 대본·장면의 tempo(예: 1.12)는 녹음을 음높이 그대로 빨리 감는다(ElevenLabs speed 1.2 위로).
- 대본의 vs(예: {"speed": 1.15})는 모든 장면에, 장면의 vs·gain(dB)은 그 장면에만 쓴다.
- hook:true면 boom 소리와 번쩍·흔들림으로 시작한다. cover:'heart'면 눈 가리개를 하트로, vs:{stability…}면 그 장면만 목소리 설정을 바꾼다. shake:true면 그림이 나올 때마다 흔든다. note는 그림 밑 작은 글(녹음 안 함). card는 그림 대신 큰 글자 칸이다.
- 릴스는 위(약 280px)·아래(약 220px)와 오른쪽 아래 아이콘이 가려서 내용을 가운데로 모은다. --stills면 장면마다 PNG만 찍는다.
--fetch면 <폴더>/images.json({파일: {url, crop?:[좌,위,우,아래](비율)}})에서 없는 짤을 받아 자른다(다른 컴퓨터·클라우드에서 같은 짤을 쓰려고).
저작권 있는 짤·실존 인물 사진은 <폴더>/img에만 두고(git 제외) 앱·사이트에 넣지 않는다.
"""
import base64, hashlib, json, math, os, shutil, subprocess, sys, urllib.request
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H, FPS, RATE = 1080, 1920, 30, 48000
FONT = '/System/Library/Fonts/AppleSDGothicNeo.ttc'
# 맥이 아니면 REEL_FONT_DIR의 Pretendard-{Medium,Bold,ExtraBold,Black}.otf를 쓴다
FONT_DIR = os.environ.get('REEL_FONT_DIR')
def F(size, w='Bold'):
    if FONT_DIR or not os.path.exists(FONT):
        return ImageFont.truetype(os.path.join(FONT_DIR or '.', f'Pretendard-{"Black" if w == "Heavy" else w}.otf'), size)
    return ImageFont.truetype(FONT, size, index={'Medium': 2, 'Bold': 6, 'ExtraBold': 14, 'Heavy': 16}[w])
ARGS = sys.argv[1:]
DIR = os.path.abspath(next((a for a in ARGS if not a.startswith('--')), 'reels/khala'))
arg = lambda k, d=None: ARGS[ARGS.index(k) + 1] if k in ARGS else d
SPEC = json.load(open(os.path.join(DIR, 'script.json'), encoding='utf-8'))
SC = SPEC['scenes']
GAP, LEAD, HOLD = SPEC.get('gap', 0.35), 0.6, 1.2
FF = shutil.which('ffmpeg') or sys.exit('ffmpeg가 없어요.')

def say_text(s):   # 자막의 |는 줄바꿈, *낱말*은 노란 강조(읽을 때는 뺀다)
    return s.get('say') or s['cap'].replace('|', ' ').replace('*', '')

# ---------- 녹음
def pcm_of(path, tempo=1):
    af = ['-af', f'atempo={tempo}'] if tempo != 1 else []
    return subprocess.run([FF, '-loglevel', 'error', '-i', path, *af, '-f', 's16le', '-ac', '2', '-ar', str(RATE), '-'],
                          capture_output=True, check=True).stdout

# 녹음 뒤에 음높이 그대로 빨리 감기(ElevenLabs speed는 1.2까지라서). seq_at·diag는 원래 녹음 기준 초로 적는다
tempo_of = lambda s: s.get('tempo', SPEC.get('tempo', 1))

def make_audio():
    key = None if '--draft' in ARGS else os.environ.get('ELEVENLABS_API_KEY')
    kind = 'adam' if key else 'draft'
    if not key:
        print('ELEVENLABS_API_KEY가 없거나 --draft라서 macOS 목소리로 초안을 만들어요.')
    adir = os.path.join(DIR, 'audio'); os.makedirs(adir, exist_ok=True)
    for s in SC:
        text = say_text(s)
        # 목소리 설정: 기본값 ← 대본 전체 vs ← 장면 vs(speed는 0.7~1.2). gain은 장면 소리 크기(dB)
        vs = {'stability': 0.45, 'similarity_boost': 0.8, **SPEC.get('vs', {}), **s.get('vs', {})}; gain = s.get('gain', 0)
        extra = json.dumps({**SPEC.get('vs', {}), **s.get('vs', {})}, sort_keys=True) if (SPEC.get('vs') or s.get('vs')) else ''
        sig = hashlib.sha1(f'{kind}:{SPEC.get("voice")}:{text}{":" + extra if extra else ""}{f":g{gain}" if gain else ""}'.encode()).hexdigest()[:12]
        mp3, sigf = os.path.join(adir, s['id'] + '.mp3'), os.path.join(adir, s['id'] + '.sig')
        if s.get('audio'):   # 고른 녹음 파일을 그대로 쓴다(<폴더>/audio/ 기준, 예: ElevenLabs 기록에서 받은 것)
            shutil.copyfile(os.path.join(adir, s['audio']), mp3); open(sigf, 'w').write('keep'); continue
        if os.path.exists(mp3) and os.path.exists(sigf) and open(sigf).read() == sig:
            continue
        if key:
            body = {'text': text, 'model_id': 'eleven_multilingual_v2', 'voice_settings': vs}
            # with-timestamps: 글자마다 시작 시각도 받아 seq_on에 쓴다(<id>.align.json)
            req = urllib.request.Request(f'https://api.elevenlabs.io/v1/text-to-speech/{SPEC["voice"]}/with-timestamps?output_format=pcm_48000',
                data=json.dumps(body).encode(), headers={'xi-api-key': key, 'Content-Type': 'application/json'})
            with urllib.request.urlopen(req) as r:
                res = json.load(r)
            raw = base64.b64decode(res['audio_base64'])
            json.dump(res.get('alignment'), open(os.path.join(adir, s['id'] + '.align.json'), 'w'), ensure_ascii=False)
            subprocess.run([FF, '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-',
                            '-af', f'volume={gain}dB,alimiter=limit=0.9', '-ac', '2', '-ar', str(RATE), '-b:a', '192k', mp3], input=raw, check=True)
        else:
            aiff = mp3[:-4] + '.aiff'
            subprocess.run(['say', '-v', 'Yuna', '-r', '200', '-o', aiff, text], check=True)
            subprocess.run([FF, '-y', '-loglevel', 'error', '-i', aiff, '-ac', '2', '-ar', str(RATE), '-b:a', '192k', mp3], check=True)
            os.remove(aiff)
        open(sigf, 'w').write(sig)
        print(f'{s["id"]}.mp3', text)
    # 이어 붙이기: 처음 LEAD초 쉼(hook이면 boom이 여기서 터진다), 장면 사이 GAP초
    pcm, starts = b'\0' * (int(RATE * LEAD) * 4), []
    for s in SC:
        starts.append(len(pcm) / (RATE * 4))
        pcm += pcm_of(os.path.join(adir, s['id'] + '.mp3'), tempo_of(s)) + b'\0' * (int(RATE * GAP) * 4)
    pcm += b'\0' * (int(RATE * HOLD) * 4)
    total = len(pcm) / (RATE * 4)
    boom = os.path.join(DIR, SPEC['boom']) if SPEC.get('boom') and SC[0].get('hook') else None
    allmp3 = os.path.join(adir, 'all.wav')
    if boom and os.path.exists(boom):
        b = bytearray(pcm_of(boom)); import array
        a, bb = array.array('h', pcm), array.array('h', bytes(b))
        for i in range(min(len(a), len(bb))):
            a[i] = max(-32768, min(32767, a[i] + int(bb[i] * 0.6)))
        pcm = a.tobytes()
    return starts, total, pcm, allmp3

# ---------- 효과음(ElevenLabs sound-generation, <폴더>/audio/sfx_<이름>.mp3)
def sfx_file(name):
    f = os.path.join(DIR, 'audio', f'sfx_{name}.mp3')
    if not os.path.exists(f):
        prompt, dur = SPEC['sfx'][name]
        req = urllib.request.Request('https://api.elevenlabs.io/v1/sound-generation',
            data=json.dumps({'text': prompt, 'duration_seconds': dur, 'prompt_influence': 0.5}).encode(),
            headers={'xi-api-key': os.environ['ELEVENLABS_API_KEY'], 'Content-Type': 'application/json'})
        with urllib.request.urlopen(req) as r:
            open(f, 'wb').write(r.read())
        print('효과음', name, prompt)
    return f

def mix(pcm, path, at, vol):
    import array
    a, b = array.array('h', pcm), array.array('h', pcm_of(path))
    o = max(0, int(at * RATE)) * 2
    for i in range(min(len(b), len(a) - o)):
        a[o + i] = max(-32768, min(32767, a[o + i] + int(b[i] * vol)))
    return a.tobytes()

def word_times(s, words):
    """녹음의 글자별 시각(원래 녹음 기준 초)에서 낱말마다 시작 시각을 찾는다. 정렬 정보가 없으면 None."""
    al = os.path.join(DIR, 'audio', s['id'] + '.align.json')
    if not os.path.exists(al):
        return None
    a = json.load(open(al)); chars = ''.join(a['characters']); out, i = [], 0
    for w in words:
        i = chars.find(w, i)
        if i < 0:
            sys.exit(f'{s["id"]}: "{w}"를 녹음 글에서 못 찾았어요.')
        out.append(a['character_start_times_seconds'][i])
    return out

# ---------- 그림
BG_TOP, BG_BOT = (12, 14, 30), (38, 22, 64)   # 칼라 같은 남보라
TXT, SUB, ACC = (255, 255, 255), (190, 196, 230), (120, 200, 255)
# 인스타 릴스는 좌우를 약 48px씩 잘라 보여 주고, 오른쪽 아래(x>905, y 1220~1850)에 버튼, y>1700에 아이디·글이 덮인다
IMG_BOX = (100, 470, 980, 1200)   # 그림 칸(좌,위,우,아래)
CAP_Y, CAP_X0, CAP_X1 = 1250, 80, 880   # 자막(오른쪽 버튼을 피해 왼쪽으로)
HEAD_Y = 330

def background():
    g = Image.new('RGB', (1, H))
    for y in range(H):
        t = y / (H - 1); g.putpixel((0, y), tuple(int(BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * t) for i in range(3)))
    bg = g.resize((W, H))
    glow = Image.new('L', (W, H), 0); ImageDraw.Draw(glow).ellipse((90, 520, 990, 1300), fill=70)
    return Image.composite(Image.new('RGB', (W, H), (90, 150, 255)), bg, glow.filter(ImageFilter.GaussianBlur(160)))

def wrap(draw, text, font, width):
    out = []
    for para in text.split('|'):
        line = ''
        for word in para.split(' '):
            t = (line + ' ' + word).strip()
            if draw.textlength(t, font=font) <= width or not line:
                line = t
            else:
                out.append(line); line = word
        out.append(line)
    return out

def rounded(im, r):
    m = Image.new('L', im.size, 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, *im.size), r, fill=255)
    im = im.convert('RGBA'); im.putalpha(Image.composite(im.getchannel('A'), m, m)); return im

def placeholder(w, h, s, name):
    im = Image.new('RGBA', (w, h), (255, 255, 255, 18)); d = ImageDraw.Draw(im)
    d.rounded_rectangle((2, 2, w - 3, h - 3), 36, outline=(255, 255, 255, 110), width=4)
    f1, f2 = F(44, 'ExtraBold'), F(34, 'Medium')
    lines = ['짤 자리'] + wrap(d, s.get('hint', ''), f2, w - 80) + [f'img/{name}']
    y = h / 2 - len(lines) * 30
    for i, t in enumerate(lines):
        f = f1 if i == 0 else f2
        d.text((w / 2, y), t, font=f, anchor='mm', fill=(255, 255, 255, 230 if i == 0 else 170)); y += 66 if i == 0 else 54
    return rounded(im, 36)

def load_img(s, name, w, h, k=0):
    p = os.path.join(DIR, 'img', name)
    if not os.path.exists(p):
        return placeholder(w, h, s, name)
    im = Image.open(p).convert('RGB')
    r = min(w / im.width, h / im.height); im = im.resize((max(1, int(im.width * r)), max(1, int(im.height * r))), Image.LANCZOS)
    bar = s.get('bar')
    if bar and isinstance(bar[0], list):   # 그림마다 다른 작대기
        bar = bar[k] if k < len(bar) else None
    if bar:   # 가리개: 검은 작대기, cover:'heart'면 눈마다 하트, 'face'면 얼굴에 큰 하트 하나
        x, y, bw, bh = bar; d = ImageDraw.Draw(im)
        if s.get('cover') == 'face':
            heart(d, im.width * (x + bw / 2), im.height * (y + bh / 2), im.width * bw / 2)
        elif s.get('cover') == 'heart':
            r = im.width * bw * 0.2
            for cx in (x + bw * 0.25, x + bw * 0.75):
                heart(d, im.width * cx, im.height * (y + bh / 2), r)
        else:
            d.rectangle((im.width * x, im.height * y, im.width * (x + bw), im.height * (y + bh)), fill=(0, 0, 0))
    return rounded(im, 28)

def heart(d, cx, cy, r):
    pts = [(cx + r * 16 * math.sin(a) ** 3 / 16, cy - r * (13 * math.cos(a) - 5 * math.cos(2 * a) - 2 * math.cos(3 * a) - math.cos(4 * a)) / 16)
           for a in (i * math.pi / 60 for i in range(120))]
    d.polygon(pts, fill=(255, 92, 150), outline=(255, 255, 255), width=max(2, int(r / 8)))

def card(s, w, h):
    im = Image.new('RGBA', (w, h), (255, 255, 255, 22)); d = ImageDraw.Draw(im)
    lines = s['card'].split('\n'); f = F(78 if len(lines) <= 2 else 60, 'ExtraBold')
    step = f.size * 1.6; y = h / 2 - step * (len(lines) - 1) / 2
    for t in lines:
        d.text((w / 2, y), t, font=f, anchor='mm', fill=ACC if len(lines) <= 2 else TXT); y += step
    return rounded(im, 36)

def visual(s):
    x0, y0, x1, y1 = IMG_BOX; w, h = x1 - x0, y1 - y0 - (NOTE_H if s.get('note') else 0)
    if s.get('card'):
        return card(s, w, h)
    names = s['img'] if isinstance(s['img'], list) else [s['img']]
    if s.get('diag'):   # 왼쪽 아래·오른쪽 위에 하나씩(가운데는 비워 둔다)
        return [load_img(s, nm, DIAG_SIZE, DIAG_SIZE, k) for k, nm in enumerate(names)]
    if s.get('seq'):   # 한 장씩 넘길 그림들
        return [tiles_of(s, nm if isinstance(nm, list) else [nm], w, h, k) for k, nm in enumerate(names)]   # 목록이면 한 번에(stack)
    return tiles_of(s, names, w, h)

def tiles_of(s, names, w, h, k0=0):
    n = len(names); gap = 30; out = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    if s.get('stack'):   # 위아래로 쌓기
        tiles = [load_img(s, nm, w, (h - gap * (n - 1)) // n, k0 + k) for k, nm in enumerate(names)]
        y = (h - sum(t.height for t in tiles) - gap * (n - 1)) // 2
        for t in tiles:
            out.alpha_composite(t, ((w - t.width) // 2, y)); y += t.height + gap
        return out
    cw = (w - gap * (n - 1)) // n
    tiles = [load_img(s, nm, cw, h, k0 + k) for k, nm in enumerate(names)]
    for i, t in enumerate(tiles):
        out.alpha_composite(t, (i * (cw + gap) + (cw - t.width) // 2, (h - t.height) // 2))
    return out

# 한자는 Pretendard에 없어서 따로 그린다(맥 글꼴에는 있다)
HANJA = os.environ.get('REEL_HANJA_FONT', '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc')
is_hanja = lambda c: '\u4e00' <= c <= '\u9fff'

HL = (255, 214, 102)   # *강조* 색

def text_mixed(d, xy, t, font, fill, hl=False):
    """가운데 맞춰 한 줄을 그린다. *로 강조를 켜고 끄며, 줄이 끝날 때의 강조 상태를 돌려준다(다음 줄로 이어짐)."""
    use_hanja = os.path.exists(HANJA) and (FONT_DIR or not os.path.exists(FONT))
    hf = ImageFont.truetype(HANJA, font.size) if use_hanja and any(map(is_hanja, t)) else None
    runs, cur, curk = [], '', None   # (글, 한자?, 강조?)
    for c in t:
        if c == '*':
            hl = not hl; continue
        k = (bool(hf) and is_hanja(c), hl)
        if cur and k != curk:
            runs.append((cur, *curk)); cur = ''
        cur, curk = cur + c, k
    if cur:
        runs.append((cur, *curk))
    fnt = lambda r: hf if r[1] else font
    x = xy[0] - sum(d.textlength(r[0], font=fnt(r)) for r in runs) / 2
    for r in runs:
        d.text((x, xy[1]), r[0], font=fnt(r), anchor='lm', fill=HL if r[2] else fill); x += d.textlength(r[0], font=fnt(r))
    return hl

NOTE_H = 90   # note: 그림 밑 작은 글 자리

def text_layer(s, hook):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    if s.get('note'):   # 녹음하지 않는 작은 글(그림 바로 밑)
        d.text((W / 2, IMG_BOX[3] - NOTE_H / 2 + 6), s['note'], font=F(38, 'Bold'), anchor='mm', fill=(255, 236, 170),
               stroke_width=4, stroke_fill=(0, 0, 0))
    if s.get('head'):
        hf = F(96 if hook else 64, 'Heavy' if hook else 'ExtraBold')
        d.text((W / 2, HEAD_Y), s['head'], font=hf, anchor='mm', fill=TXT, stroke_width=8 if hook else 0, stroke_fill=(0, 0, 0))
    if not s.get('cap'):   # 자막 없는 장면(녹음은 say)
        return im
    cf = F(43, 'Bold'); lines = wrap(d, s['cap'], cf, CAP_X1 - CAP_X0 - 50)
    lh = 62; bh = lh * len(lines) + 56
    d.rounded_rectangle((CAP_X0, CAP_Y, CAP_X1, CAP_Y + bh), 28, fill=(0, 0, 0, 150))
    hl = False
    for i, t in enumerate(lines):
        hl = text_mixed(d, ((CAP_X0 + CAP_X1) / 2, CAP_Y + 28 + lh * i + lh / 2), t, cf, TXT, hl)
    return im

def ease(t):
    t = max(0.0, min(1.0, t)); return 1 - (1 - t) ** 3

DIAG_SIZE, DIAG_AT = 360, [(280, 1150), (800, 770)]   # 칸 크기, 왼쪽 아래·오른쪽 위 가운데(위아래는 글자 효과 자리)

def pop(im, v, t, cx, cy, dx=0, dy=0):
    k = ease(t / 0.35); z = 0.8 + 0.2 * k
    v = v.resize((max(1, int(v.width * z)), max(1, int(v.height * z))), Image.BICUBIC)
    if k < 1:
        v.putalpha(v.getchannel('A').point(lambda p: int(p * k)))
    im.alpha_composite(v, (int(cx - v.width / 2 + dx), int(cy - v.height / 2 + dy)))

def frame(bg, scene, t, dur, idx, total_scenes):
    s, vis, txt = scene
    im = bg.copy().convert('RGBA')
    if s.get('diag'):   # 그림마다 diag 초에 튀어나온다
        dx = int(18 * math.sin(t * 90) * (1 - t / 0.6)) if s.get('hook') and t < 0.6 else 0
        for v, (cx, cy), at in zip(vis, DIAG_AT, [a / tempo_of(s) for a in s['diag']]):
            if t >= at:
                pop(im, v, t - at, cx, cy, dx)
        if s.get('hook') and t < 0.3:
            im.alpha_composite(Image.new('RGBA', (W, H), (255, 255, 255, int(255 * (1 - t / 0.3)))))
        return im.convert('RGB')
    tv = t
    if isinstance(vis, list):   # seq: 장면을 n등분해 한 장씩
        n = len(vis)
        if s.get('seq_at'):   # 그림마다 바뀌는 시각(장면 녹음 기준 초)
            at = [a / tempo_of(s) for a in s['seq_at']]; j = max(i for i in range(n) if t >= at[i]); tv = t - at[j]
        else:
            j = min(n - 1, int(t / max(dur, 0.1) * n)); tv = t - j * dur / n
        vis = vis[j]
    # 그림: 튀어나오며 들어오고 천천히 다가간다
    k = ease(tv / 0.35); z = (0.9 + 0.1 * k) * (1 + 0.05 * min(1, t / max(dur, 0.1)))
    pk = max([1 - (t - p) / 0.35 for p in s.get('_punch', []) if 0 <= t - p < 0.35] or [0])   # punch_on
    z *= 1 + 0.1 * pk
    v = vis.resize((max(1, int(vis.width * z)), max(1, int(vis.height * z))), Image.BICUBIC)
    if k < 1:
        a = v.getchannel('A').point(lambda p: int(p * k)); v.putalpha(a)
    cx, cy = (IMG_BOX[0] + IMG_BOX[2]) // 2, (IMG_BOX[1] + IMG_BOX[3] - (NOTE_H if s.get('note') else 0)) // 2
    dx = dy = 0
    if s.get('hook') and t < 0.6:
        dx, dy = int(18 * math.sin(t * 90) * (1 - t / 0.6)), int(10 * math.cos(t * 70) * (1 - t / 0.6))
    elif s.get('shake') and tv < 0.8:   # 그림이 나올 때마다 세게 흔든다
        dx, dy = int(40 * math.sin(tv * 80) * (1 - tv / 0.8)), int(22 * math.cos(tv * 65) * (1 - tv / 0.8))
    im.alpha_composite(v, (cx - v.width // 2 + dx, cy - v.height // 2 + dy))
    ta = ease(t / 0.25)
    if ta < 1:
        tl = txt.copy(); tl.putalpha(tl.getchannel('A').point(lambda p: int(p * ta))); im.alpha_composite(tl, (dx, dy))
    else:
        im.alpha_composite(txt, (dx, dy))
    d = ImageDraw.Draw(im)   # 진행 점(dots:false면 안 그린다. 릴스에서는 아이디 줄과 겹친다)
    for i in range(total_scenes if SPEC.get('dots', True) else 0):
        x = W / 2 + (i - (total_scenes - 1) / 2) * 26
        d.ellipse((x - 6, 1700 - 6, x + 6, 1700 + 6), fill=(255, 255, 255, 230 if i == idx else 70))
    if pk > 0:   # punch_on 번쩍
        im.alpha_composite(Image.new('RGBA', (W, H), (255, 255, 255, int(70 * pk))))
    if s.get('hook') and t < 0.3:   # 번쩍
        im.alpha_composite(Image.new('RGBA', (W, H), (255, 255, 255, int(255 * (1 - t / 0.3)))))
    return im.convert('RGB')

def fetch():
    import io
    os.makedirs(os.path.join(DIR, 'img'), exist_ok=True)
    for name, v in json.load(open(os.path.join(DIR, 'images.json'), encoding='utf-8')).items():
        dst = os.path.join(DIR, 'img', name)
        if os.path.exists(dst):
            continue
        try:
            raw = urllib.request.urlopen(urllib.request.Request(v['url'], headers={'User-Agent': 'Mozilla/5.0'}), timeout=30).read()
            im = Image.open(io.BytesIO(raw)).convert('RGB')
            if v.get('crop'):
                l, t, r, b = v['crop']; im = im.crop((int(im.width * l), int(im.height * t), int(im.width * r), int(im.height * b)))
            im.save(dst, quality=92); print('짤', name, im.size)
        except Exception as e:
            print('짤 못 받음', name, e)

def main():
    if '--fetch' in ARGS:
        fetch()
    bg = background()
    scenes = [(s, visual(s), text_layer(s, s.get('hook'))) for s in SC]
    out = os.path.abspath(arg('--out', os.path.join(DIR, 'reel.mp4')))
    if '--stills' in ARGS:
        for i, sc in enumerate(scenes):
            frame(bg, sc, 2.5, 4.0, i, len(SC)).save(out.replace('.mp4', f'-{i + 1:02d}.png'))
        print('사진:', out.replace('.mp4', '-NN.png')); return
    starts, total, pcm, wav = make_audio()
    for k, s in enumerate(SC):
        if s.get('seq_on'):   # 그 낱말을 말하기 시작할 때 다음 그림으로
            ts = word_times(s, s['seq_on'])
            if ts is None:
                print('정렬 정보가 없어 seq_on을 못 써요:', s['id'])
            else:
                s['seq_at'] = [0.0] + [max(0.0, x - 0.12) for x in ts]
        if s.get('punch_on'):   # 그 낱말에서 화면을 순간 확대·번쩍(장면 기준 초)
            s['_punch'] = [x / tempo_of(s) for x in (word_times(s, s['punch_on']) or [])]
        if k and SPEC.get('trans_sfx'):   # 장면이 바뀔 때마다 휙
            pcm = mix(pcm, sfx_file(SPEC['trans_sfx']), starts[k] - 0.18, SPEC.get('trans_vol', 0.25))
        for e in s.get('sfx', []):   # [이름, 낱말|null, 소리 크기?]
            at = (word_times(s, [e[1]]) or [0])[0] / tempo_of(s) if e[1] else 0
            pcm = mix(pcm, sfx_file(e[0]), starts[k] + at - 0.05, e[2] if len(e) > 2 else 0.5)
    subprocess.run([FF, '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '2', '-i', '-', '-af', 'alimiter=limit=0.9', wav],
                   input=pcm, check=True)
    starts[0] = 0.0   # 첫 장면은 처음부터 보여 준다
    ends = starts[1:] + [total]
    n = int(total * FPS)
    p = subprocess.Popen([FF, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                          '-i', wav, '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-tune', 'stillimage', '-pix_fmt', 'yuv420p',
                          '-c:a', 'aac', '-b:a', '192k', '-ar', str(RATE), '-shortest', '-movflags', '+faststart', out], stdin=subprocess.PIPE)
    i = 0
    for f in range(n):
        t = f / FPS
        while i < len(SC) - 1 and t >= starts[i + 1]:
            i += 1
        p.stdin.write(frame(bg, scenes[i], t - starts[i], ends[i] - starts[i], i, len(SC)).tobytes())
        if f % 300 == 0:
            print(f'{f}/{n}', end=' ', flush=True)
    p.stdin.close(); p.wait()
    print('\n완료:', out, f'{total:.1f}초')

main()
