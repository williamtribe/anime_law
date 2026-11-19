# 사용: pdftoppm -r 300 → tesseract <png> o -l kor --psm 6 tsv → python3 -I tools/book_parse.py <png> o.tsv > 블록.json (server/book.mjs 참고)
# 깨끗한 스캔 한 쪽 → 줄·단어(굵기·색) → 블록(판례 머리줄/본문/각주/조문)
import sys,csv,json,re,statistics as st,numpy as np
from PIL import Image
png,tsv=sys.argv[1],sys.argv[2]
rgb=np.asarray(Image.open(png).convert('RGB')).astype(int)
gray=rgb.mean(2); dark=gray<110
mx,mn=rgb.max(2),rgb.min(2); colored=(mx-mn>50)
rows=[r for r in csv.DictReader(open(tsv),delimiter='\t',quoting=csv.QUOTE_NONE) if r['level']=='5' and r['text'].strip()]
words=[]
for r in rows:
    x,y,w,h=map(int,(r['left'],r['top'],r['width'],r['height']))
    box=dark[y:y+h,x:x+w]; ink=box.mean() if box.size else 0
    # 획 두께: 가로로 이어진 검은 칸의 평균 길이
    runs=[];
    for row in box[::2]:
        d=np.diff(np.concatenate(([0],row.astype(int),[0]))); s=np.nonzero(d==1)[0]; e=np.nonzero(d==-1)[0]; runs+=list(e-s)
    stroke=np.median(runs) if runs else 0
    cbox=colored[y:y+h,x:x+w]; col=None
    if cbox.mean()>0.08:
        c=rgb[y:y+h,x:x+w][cbox].mean(0); col='blue' if c[2]>c[0]+30 else ('red' if c[0]>c[2]+30 else 'color')
    words.append(dict(t=r['text'],x=x,y=y,w=w,h=h,line=(r['block_num'],r['par_num'],r['line_num']),stroke=stroke,col=col,conf=float(r['conf'])))
# 같은 줄에서 간격이 좁은 상자를 한 낱말로 합친다
gapcut={}
byl={}
for w in words: byl.setdefault(w['line'],[]).append(w)
for k,ws in byl.items():
    ws.sort(key=lambda w:w['x']); g=sorted(b['x']-(a['x']+a['w']) for a,b in zip(ws,ws[1:]))
    hh=st.median([w['h'] for w in ws])
    if len(g)<3: gapcut[k]=0.3*hh; continue
    best=(None,1e18)
    for i in range(1,len(g)):
        lo,hi=g[:i],g[i:]; v=np.var(lo)*len(lo)+np.var(hi)*len(hi)
        if v<best[1]: best=((g[i-1]+g[i])/2,v)
    cut=best[0]
    # 큰 간격이 사실상 없으면(글자 간격만 있는 줄) 다 붙인다
    gapcut[k]=cut if g[-1]>0.25*hh and cut>0.12*hh else 0.3*hh
merged=[]
for w in sorted(words,key=lambda w:(w['line'],w['x'])):
    m=merged[-1] if merged else None
    if m and m['line']==w['line'] and w['x']-(m['x']+m['w'])<gapcut[w['line']]:
        x1=max(m['x']+m['w'],w['x']+w['w']); m['t']+=w['t']; m['y']=min(m['y'],w['y']); m['h']=max(m['h'],w['h']); m['w']=x1-m['x']; m['parts'].append(w)
    else: merged.append(dict(w,parts=[w]))
for m in merged:
    box=dark[m['y']:m['y']+m['h'],m['x']:m['x']+m['w']]; runs=[]
    for row in box[::2]:
        d=np.diff(np.concatenate(([0],row.astype(int),[0]))); s=np.nonzero(d==1)[0]; e=np.nonzero(d==-1)[0]; runs+=list(e-s)
    m['stroke']=float(np.mean([r for r in runs if r<m['h']*0.5])) if runs else 0
    m['col']=max([w['col'] for w in m['parts']],key=lambda c:sum(w['col']==c for w in m['parts']))
words=merged
base=st.median([w['stroke'] for w in words if w['stroke']>0])
for w in words: w['bold']=w['stroke']>=base*1.22
lines={}
for w in words: lines.setdefault(w['line'],[]).append(w)
L=[]
for k,ws in lines.items():
    ws.sort(key=lambda w:w['x'])
    L.append(dict(y=min(w['y'] for w in ws),h=st.median([w['h'] for w in ws]),x=min(w['x'] for w in ws),ws=ws))
L.sort(key=lambda l:l['y'])
H=rgb.shape[0]
def txt(ws):
    out='';b=False
    for w in ws:
        if w['bold']!=b: out+='**'; b=w['bold']
        out+=w['t']+' '
    return (out.strip()+('**' if b else '')).replace(' **','** ').replace('** **',' ')
blocks=[]
for l in L:
    t=' '.join(w['t'] for w in l['ws'])
    blue=sum(w['col']=='blue' for w in l['ws'])>len(l['ws'])/2
    if re.match(r'^(대법원|헌법재판소|대판|대결)\s*\d{4}\.',t) or (blue and re.search(r'선고|판결|결정',t)):
        kind='case'
    elif l['y']>H*0.80 and re.match(r'^\d{1,3}\s',t): kind='foot'
    elif l['y']>H*0.93: kind='pagefoot'
    elif re.match(r'^제\d+조',t): kind='article'
    else: kind='text'
    tag=' '.join(w['t'] for w in l['ws'] if w['col']=='red')
    gap=(l['y']-blocks[-1]['y1']) if blocks else 999
    if blocks and kind in('text','foot') and blocks[-1]['kind']==kind and gap<l['h']*1.2 and not (kind=='foot' and re.match(r'^\d{1,3}\s',t)):
        blocks[-1]['text']+=' '+txt(l['ws']); blocks[-1]['y1']=l['y']+l['h']
    else:
        blocks.append(dict(kind=kind,text=txt(l['ws']),y0=l['y'],y1=l['y']+l['h'],**({'tag':tag} if tag else {})))
for b in blocks:
    if b['kind']=='case':
        m=re.search(r'(\d{4})\.(\d{1,2})\.(\d{1,2})\.?(?:자)?(?:선고)?(\d{2,4}[가-힣]{1,3}\d+)',re.sub(r'\s+','',b['text'].replace('**','')))
        if m: b['no']=m.group(4); b['date']=m.group(1)+m.group(2).zfill(2)+m.group(3).zfill(2)
import subprocess,tempfile
red=(rgb[...,2]>110)&(rgb[...,0]<90)&(rgb[...,2]-rgb[...,0]>60)
from PIL import Image as I
lab=np.zeros(red.shape,bool)
ys,xs=np.nonzero(red)
tags=[]
if len(ys):
    # 줄마다 빨간 칸 덩어리
    from scipy import ndimage as nd
    lb,n=nd.label(nd.binary_closing(red,iterations=3))
    for sl in nd.find_objects(lb):
        y0,y1,x0,x1=sl[0].start,sl[0].stop-1,sl[1].start,sl[1].stop-1
        if x1-x0<60 or y1-y0<25 or red[sl].mean()<0.45: continue
        crop=255-np.asarray(I.fromarray(rgb[y0:y1+1,x0:x1+1].astype('uint8')).convert('L'))
        f=tempfile.mktemp(suffix='.png'); I.fromarray(crop).save(f)
        t=subprocess.run(['tesseract',f,'-','-l','kor','--psm','7'],capture_output=True,text=True).stdout.strip()
        tags.append((int(y0),t))
for y0,t in tags:
    for b in blocks:
        if b['kind']=='case' and abs(b['y0']-y0)<60: b['tag']=t
print(json.dumps([{k:v for k,v in b.items() if k not in('y0','y1')} for b in blocks],ensure_ascii=False,indent=1))
