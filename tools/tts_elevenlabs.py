#!/usr/bin/env python3
"""개념 영상 "채권자대위란?"의 장면별 내레이션을 ElevenLabs로 만든다.

    ELEVENLABS_API_KEY=... python3 tools/tts_elevenlabs.py [목소리 id]

assets/cc/dw-1.mp3 … dw-10.mp3를 만들고, 이를 한 파일 dw-all.mp3로 이어 붙인 뒤 장면 시작 시각을 dw.json에 적는다.
영상 인트로(tools/render_cc.js)용 질문 hook.mp3와 폭발음 boom.mp3는 `--hook`으로 만든다.
앱의 자동 재생은 dw-all.mp3 하나만 틀고 재생 위치에 맞춰 장면을 넘긴다(아이폰은 탭 없이 새 오디오를 못 틀고,
장면마다 오디오를 새로 켜면 화면 녹화 소리가 깨진다). 이어 붙이기만 다시 하려면 `--join`.
글은 index.html의 ccCaption()과 같게 둔다(기본 인물 덴지·마키마·레제 이름으로 읽는다).
ElevenLabs에서 48kHz PCM을 받아 ffmpeg로 48kHz 스테레오 mp3를 만든다. 44.1kHz로 두면 화면 녹화(48kHz)에서
소리가 느려지고 지지직거린다. ffmpeg가 없으면 `pip install imageio-ffmpeg`.
"""
import json, os, shutil, subprocess, sys, urllib.request

def ffmpeg():
    exe = shutil.which('ffmpeg')
    if exe:
        return exe
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        sys.exit('ffmpeg가 없어요. pip install imageio-ffmpeg 해 주세요.')

VOICE = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith('--') else 'pNInz6obpgDQGcFmaJgB'   # Adam
SCRIPT = [
    '덴지의 땅 위에 마키마가 맘대로 건물을 지었고, 그 건물에 레제가 살아.',
    '덴지는 빡쳐. 다 꺼지라고 하고 싶어.',
    '덴지는 마키마한테 "건물 치워!"라고 할 수 있어. 덴지가 마키마한테 받아낼 게 있는 거지. 이렇게 내가 지키려는 내 권리가 피보전채권이야.',
    '근데 레제한테 바로 "나가"라고 하긴 좀 애매해.',
    '마키마는 레제한테 "내 건물에서 나가"라고 할 수 있어. 이번엔 마키마가 레제한테 받아낼 게 있는 거야. 이렇게 내가 대신 써 줄 남의 권리가 피대위권리야.',
    '그래서 덴지가 마키마인 척, 고스트라이딩 해서,',
    '마키마 대신 레제한테 "나가!"라고 해.',
    '원래 마키마만 레제한테 쓸 수 있는, 마키마의 권리를,',
    '마키마 대신 행사하는 걸 대위라고 하고,',
    '이게 채권자대위, 민법 제404조야. 덴지는 채권자, 마키마는 채무자, 레제는 제3채무자.',
]

# 화면에서 괄호로 쓴 말은 eleven_v3의 [whispers]로 속삭여서 그 장면 끝에 붙인다.
WHISPER = {4: '사실 직접 퇴거청구도 되지만, 오늘은 넘어가자.'}

HOOK = '덴지가 레제를 쫓아낼 수 있을까?'
BOOM = 'Cinematic trailer explosion impact boom with deep bass hit and short whoosh, punchy intro sound effect'

GAP = 0.35   # 장면 사이 쉼(초)
RATE = 48000

def join(out):
    """dw-1…10.mp3를 PCM으로 풀어 쉼을 넣고 이어서 dw-all.mp3 하나로 만든다. 장면 시작 시각은 dw.json."""
    pcm, starts = b'', []
    for i in range(1, len(SCRIPT) + 1):
        starts.append(round(len(pcm) / (RATE * 4), 3))
        pcm += subprocess.run([ffmpeg(), '-loglevel', 'error', '-i', os.path.join(out, f'dw-{i}.mp3'),
                               '-f', 's16le', '-ac', '2', '-ar', str(RATE), '-'], capture_output=True, check=True).stdout
        pcm += b'\0' * (int(RATE * GAP) * 4)
    subprocess.run([ffmpeg(), '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '2', '-i', '-',
                    '-b:a', '192k', os.path.join(out, 'dw-all.mp3')], input=pcm, check=True)
    with open(os.path.join(out, 'dw.json'), 'w') as f:
        json.dump({'starts': starts, 'total': round(len(pcm) / (RATE * 4), 3)}, f)
    print('dw-all.mp3', starts)

out = os.path.join(os.path.dirname(__file__), '..', 'assets', 'cc')
if '--join' in sys.argv:
    join(out)
    sys.exit()
key = os.environ.get('ELEVENLABS_API_KEY')
if not key:
    sys.exit('ELEVENLABS_API_KEY 환경 변수가 없어요.')
os.makedirs(out, exist_ok=True)

def tts(text, model, settings=None):
    body = {'text': text, 'model_id': model}
    if settings:
        body['voice_settings'] = settings
    req = urllib.request.Request(
        f'https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=pcm_48000',
        data=json.dumps(body).encode(), headers={'xi-api-key': key, 'Content-Type': 'application/json', 'Accept': 'audio/pcm'})
    with urllib.request.urlopen(req) as r:
        return r.read()

def to_mp3(data, name, fmt):
    src = ['-f', 's16le', '-ar', '48000', '-ac', '1'] if fmt == 'pcm' else ['-f', 'mp3']
    subprocess.run([ffmpeg(), '-y', '-loglevel', 'error', *src, '-i', '-', '-ac', '2', '-ar', '48000', '-b:a', '192k',
                    os.path.join(out, name)], input=data, check=True)

if '--hook' in sys.argv:
    to_mp3(tts('[excited] ' + HOOK, 'eleven_v3'), 'hook.mp3', 'pcm')
    req = urllib.request.Request('https://api.elevenlabs.io/v1/sound-generation',
        data=json.dumps({'text': BOOM, 'duration_seconds': 2.0, 'prompt_influence': 0.5}).encode(),
        headers={'xi-api-key': key, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req) as r:
        to_mp3(r.read(), 'boom.mp3', 'mp3')
    print('hook.mp3', HOOK, '/ boom.mp3')
    sys.exit()

ONLY = {int(x) for x in os.environ.get('CC_ONLY', '').split(',') if x}   # 예: CC_ONLY=3,5,6 이면 그 장면만 다시 만든다
for i, text in enumerate(SCRIPT, 1):
    if ONLY and i not in ONLY:
        continue
    pcm = tts(text, 'eleven_multilingual_v2', {'stability': 0.45, 'similarity_boost': 0.8})
    if i in WHISPER:
        pcm += b'\0' * (int(48000 * 0.2) * 2) + tts('[whispers] ' + WHISPER[i], 'eleven_v3')
        text += ' (속삭임) ' + WHISPER[i]
    subprocess.run([ffmpeg(), '-y', '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '1', '-i', '-',
                    '-ac', '2', '-ar', '48000', '-b:a', '192k', os.path.join(out, f'dw-{i}.mp3')], input=pcm, check=True)
    print(f'dw-{i}.mp3', text)
join(out)
