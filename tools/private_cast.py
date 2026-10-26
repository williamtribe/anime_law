#!/usr/bin/env python3
"""예전 기본 인물 중 12명(조준한은 뺐다)을 git 기록에서 꺼내 Supabase cast_people에 넣는 SQL을 만든다.

사진은 저장소 파일이나 배포 빌드에 다시 넣지 않는다. 출력 SQL을 Supabase SQL Editor(또는 MCP execute_sql)에서 실행한다.
  python3 tools/private_cast.py --list          # 목록만
  python3 tools/private_cast.py > cast.sql      # SQL 만들기(파일은 git에 올리지 말 것)
필요: Pillow (pip install pillow)
"""
import base64, io, re, subprocess, sys
from PIL import Image

COMMIT = 'edce8bf'          # 가상 인물로 바꾸기 직전의 main
SIZE, QUALITY = 160, 80     # 관계도 원은 지름 80px라 2배 화면에도 충분하다
SECRET = {'seed-kg'}   # 김근형: 허용 이메일 + 비밀번호
DROP = {'seed-jh'}     # 조준한: 더 넣지 않는다(DB에서도 지웠다)
# 예전 autoAssign의 NEUTRAL 순서(피해자 자리는 덴지부터) 뒤에 태그 인물
ORDER = ['seed-dj','seed-yj','seed-sk','seed-sw','seed-cs','seed-kg','seed-rj','seed-mm',
         'seed-mk','seed-wr','seed-rz','seed-ds']

html = subprocess.run(['git', 'show', f'{COMMIT}:index.html'], capture_output=True, text=True, check=True).stdout
rx = r'\{id:"(seed-[a-z]+)", name:"([^"]+)", (?:tag:"([a-z]+)", )?img:"data:image/jpeg;base64,([^"]+)"\}'
people = sorted([p for p in re.findall(rx, html) if p[0] not in DROP], key=lambda p: ORDER.index(p[0]))
if len(people) != len(ORDER):
    sys.exit(f'{COMMIT}에서 {len(people)}명만 찾았어요.')

def small(b64):
    im = Image.open(io.BytesIO(base64.b64decode(b64))).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)
    out = io.BytesIO(); im.save(out, 'JPEG', quality=QUALITY, optimize=True)
    return 'data:image/jpeg;base64,' + base64.b64encode(out.getvalue()).decode()

q = lambda s: "'" + s.replace("'", "''") + "'" if s else 'null'
if '--list' in sys.argv:
    for pid, name, tag, _ in people:
        print(pid, name, tag or '-', 'secret' if pid in SECRET else 'login', sep='\t')
    sys.exit()
for i, (pid, name, tag, b64) in enumerate(people):
    print(f"insert into public.cast_people(id,name,tag,img,sort,tier) values ({q(pid)},{q(name)},{q(tag)},{q(small(b64))},{i},"
          f"{q('secret' if pid in SECRET else 'login')}) on conflict (id) do update set name=excluded.name, tag=excluded.tag, "
          f"img=excluded.img, sort=excluded.sort, tier=excluded.tier;")
