#!/usr/bin/env python3
"""함수 장면의 y = f(x) 그래프(좌표 위 삼차함수)를 img/func_graph.png로 그린다(짤이 아니라 직접 그린 그림이라 코드로 둔다).

    REEL_FONT_DIR=<Pretendard 폴더> python3 reels/khala/func_graph.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

FD = os.environ.get('REEL_FONT_DIR', '.')
F = lambda s, w='ExtraBold': ImageFont.truetype(os.path.join(FD, f'Pretendard-{w}.otf'), s)
W, H = 1880, 1400   # 2배로 그려서 선명하게
BG, ACC, TX, SUB, YEL, GRID = (44, 48, 96), (120, 200, 255), (255, 255, 255), (190, 196, 230), (255, 214, 102), (66, 72, 130)

f = lambda x: 0.25 * x ** 3 - 1.5 * x + 0.6   # 예쁜 S자 삼차함수
X0, X1, Y0, Y1 = -3.2, 3.2, -3.2, 3.6          # 그릴 범위
L, R, T, B = 150, 1730, 90, 1300               # 그림 안 좌표 칸
px = lambda x: L + (x - X0) / (X1 - X0) * (R - L)
py = lambda y: B - (y - Y0) / (Y1 - Y0) * (B - T)

im = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(im)
for g in range(-3, 4):   # 눈금 칸
    d.line((px(g), T, px(g), B), fill=GRID, width=2); d.line((L, py(g), R, py(g)), fill=GRID, width=2)
d.line((L, py(0), R, py(0)), fill=SUB, width=6); d.line((px(0), T, px(0), B), fill=SUB, width=6)   # x·y축
d.polygon([(R + 10, py(0)), (R - 30, py(0) - 20), (R - 30, py(0) + 20)], fill=SUB)
d.polygon([(px(0), T - 10), (px(0) - 20, T + 30), (px(0) + 20, T + 30)], fill=SUB)
d.text((R - 10, py(0) + 50), 'x', font=F(70, 'Black'), fill=SUB, anchor='mm')
d.text((px(0) - 50, T + 20), 'y', font=F(70, 'Black'), fill=SUB, anchor='mm')

for x in range(int(X0 * 400), int(X1 * 400) + 1):   # 곡선: 둥근 붓으로 촘촘히 찍어 매끄럽게
    y = f(x / 400)
    if Y0 <= y <= Y1:
        d.ellipse((px(x / 400) - 8, py(y) - 8, px(x / 400) + 8, py(y) + 8), fill=ACC)

a = 2.6; ya = f(a)   # 입력 x 하나 → 결과 y 하나(점선)
def dash(p, q, n=14):
    for i in range(n):
        if i % 2 == 0:
            t0, t1 = i / n, (i + 1) / n
            d.line((p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0, p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1), fill=YEL, width=8)
dash((px(a), py(0)), (px(a), py(ya))); dash((px(a), py(ya)), (px(0), py(ya)))
d.ellipse((px(a) - 26, py(ya) - 26, px(a) + 26, py(ya) + 26), fill=YEL)
d.text((px(a), py(0) + 70), '입력 x', font=F(60, 'Bold'), fill=YEL, anchor='mm')
d.text((px(1.3), py(ya) - 55), '결과 y', font=F(60, 'Bold'), fill=YEL, anchor='mm')
d.text((px(-1.6), py(3.0)), 'y = f(x)', font=F(150, 'Black'), fill=ACC, anchor='mm')
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'img', 'func_graph.png')
os.makedirs(os.path.dirname(out), exist_ok=True); im.save(out); print(out)
