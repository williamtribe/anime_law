#!/usr/bin/env python3
"""개념 영상 "채권자대위란?"의 장면별 내레이션을 ElevenLabs로 만든다.

    ELEVENLABS_API_KEY=... python3 tools/tts_elevenlabs.py [목소리 id]

assets/cc/dw-1.mp3 … dw-10.mp3가 생기고, 앱의 자동 재생이 각 파일 길이에 맞춰 다음 장면으로 넘어간다.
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

VOICE = sys.argv[1] if len(sys.argv) > 1 else 'pNInz6obpgDQGcFmaJgB'   # Adam
SCRIPT = [
    '덴지의 땅 위에 마키마가 맘대로 건물을 지었고, 그 건물에 레제가 살아.',
    '덴지는 빡쳐. 다 꺼지라고 하고 싶어.',
    '덴지는 마키마한테 "건물 치워!"라고 할 수 있어. 덴지가 마키마한테 받아낼 게 있는 거지. 이렇게 내가 지키려는 내 권리가 피보전채권이야.',
    '근데 레제한테 바로 "나가"라고 하긴 좀 애매해. 사실 직접 퇴거청구도 되지만, 오늘은 넘어가자.',
    '마키마는 레제한테 "내 건물에서 나가"라고 할 수 있어. 이번엔 마키마가 레제한테 받아낼 게 있는 거야. 이렇게 내가 대신 써 줄 남의 권리가 피대위권리야.',
    '그래서 덴지가 마키마인 척, 고스트라이딩 해서,',
    '마키마 대신 레제한테 "나가!"라고 해.',
    '원래 마키마만 레제한테 쓸 수 있는, 마키마의 권리를,',
    '마키마 대신 행사하는 걸 대위라고 하고,',
    '이게 채권자대위, 민법 제404조야. 덴지는 채권자, 마키마는 채무자, 레제는 제3채무자.',
]

key = os.environ.get('ELEVENLABS_API_KEY')
if not key:
    sys.exit('ELEVENLABS_API_KEY 환경 변수가 없어요.')
out = os.path.join(os.path.dirname(__file__), '..', 'assets', 'cc')
os.makedirs(out, exist_ok=True)
ONLY = {int(x) for x in os.environ.get('CC_ONLY', '').split(',') if x}   # 예: CC_ONLY=3,5,6 이면 그 장면만 다시 만든다
for i, text in enumerate(SCRIPT, 1):
    if ONLY and i not in ONLY:
        continue
    req = urllib.request.Request(
        f'https://api.elevenlabs.io/v1/text-to-speech/{VOICE}?output_format=pcm_48000',
        data=json.dumps({'text': text, 'model_id': 'eleven_multilingual_v2',
                         'voice_settings': {'stability': 0.45, 'similarity_boost': 0.8}}).encode(),
        headers={'xi-api-key': key, 'Content-Type': 'application/json', 'Accept': 'audio/pcm'})
    with urllib.request.urlopen(req) as r:
        pcm = r.read()
    subprocess.run([ffmpeg(), '-y', '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '1', '-i', '-',
                    '-ac', '2', '-ar', '48000', '-b:a', '192k', os.path.join(out, f'dw-{i}.mp3')], input=pcm, check=True)
    print(f'dw-{i}.mp3', text)
