#!/usr/bin/env python3
"""함수 장면의 y = f(x) 그림을 img/func_graph.png로 그린다(짤이 아니라 직접 그린 그림이라 코드로 둔다).

    REEL_FONT_DIR=<Pretendard 폴더> python3 reels/khala/func_graph.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

FD = os.environ.get('REEL_FONT_DIR', '.')
F = lambda s, w='ExtraBold': ImageFont.truetype(os.path.join(FD, f'Pretendard-{w}.otf'), s)
W, H = 1880, 1400   # 2배로 그려서 선명하게
BG, ACC, TX, SUB, YEL = (44, 48, 96), (120, 200, 255), (255, 255, 255), (190, 196, 230), (255, 214, 102)

im = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(im)
d.text((W / 2, 230), 'y = f(x)', font=F(220, 'Black'), fill=ACC, anchor='mm')
cy, bh = 760, 360   # 상자 셋: x → f → y
for x0, x1, big, small, col in [(120, 520, 'x', '0 또는 1', YEL), (780, 1100, 'f', '', ACC), (1360, 1760, 'y', '인용 / 기각', YEL)]:
    d.rounded_rectangle((x0, cy - bh / 2, x1, cy + bh / 2), 40, outline=col, width=10, fill=(36, 40, 82))
    if small:
        d.text(((x0 + x1) / 2, cy - 60), big, font=F(170, 'Black'), fill=col, anchor='mm')
        d.text(((x0 + x1) / 2, cy + 100), small, font=F(64, 'Bold'), fill=TX, anchor='mm')
    else:
        d.text(((x0 + x1) / 2, cy), big, font=F(200, 'Black'), fill=col, anchor='mm')
for a, b in [(520, 780), (1100, 1360)]:   # 화살표
    d.line((a + 30, cy, b - 50, cy), fill=TX, width=14); d.polygon([(b - 20, cy), (b - 70, cy - 38), (b - 70, cy + 38)], fill=TX)
d.text((320, 1060), '요건 (참=1, 거짓=0)', font=F(60, 'Bold'), fill=SUB, anchor='mm')
d.text((1560, 1060), '결론', font=F(60, 'Bold'), fill=SUB, anchor='mm')
d.text((W / 2, 1250), '입력값이 같으면 결론도 같다', font=F(78), fill=TX, anchor='mm')
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'img', 'func_graph.png')
os.makedirs(os.path.dirname(out), exist_ok=True); im.save(out); print(out)
