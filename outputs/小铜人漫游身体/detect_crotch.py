import subprocess, io, statistics, sys
from PIL import Image

SKIN=(205,167,142); TOL=32
def frame(src,ss):
    p=subprocess.run(['ffmpeg','-v','error','-ss',str(ss),'-i',src,'-frames:v','1','-vf','scale=1080:674','-f','image2pipe','-vcodec','png','-'],capture_output=True)
    return Image.open(io.BytesIO(p.stdout)).convert('RGB') if p.stdout else None
def row_runs(px,y):
    out=[];s=None
    for x in range(360,800):
        r,g,b=px[x,y]
        ok=abs(r-SKIN[0])<TOL and abs(g-SKIN[1])<TOL and abs(b-SKIN[2])<TOL
        if ok and s is None: s=x
        if not ok and s is not None:
            if x-s>=9: out.append((s,x-1))
            s=None
    if s: out.append((s,799))
    return out
def detect(im):
    px=im.load()
    # crotch: first y in 330..520 with two runs separated by a narrow gap that persists 4 rows
    for y in range(330,540,4):
        runs=[r for r in row_runs(px,y) if r[1]-r[0]>=12]
        if len(runs)==2:
            gap=runs[1][0]-runs[0][1]
            if 10<=gap<=70:
                ok=True
                for dy in (16,32,48):
                    r2=[r for r in row_runs(px,y+dy) if r[1]-r[0]>=12]
                    if len(r2)!=2 or not (5<=(r2[1][0]-r2[0][1])<=80): ok=False;break
                if ok:
                    l,r=runs
                    w=l[1]-l[0]; w2=r[1]-r[0]
                    if 20<w<90 and 20<w2<90:
                        return dict(crotch=y,center=(l[1]+r[0])//2,hipw=r[1]-l[0])
    return None
for src in sys.argv[1:]:
    res=[]
    for t in [2,4,6,8,10,12]:
        im=frame(f'footage-horizontal/{src}.mp4',t)
        if im is None: continue
        d=detect(im)
        if d: res.append(d)
    if res:
        print(src,'n=%d'%len(res),
              'crotch=%d'%statistics.median([d['crotch'] for d in res]),
              'cx=%d'%statistics.median([d['center'] for d in res]),
              'hipw=%d'%statistics.median([d['hipw'] for d in res]),
              [ (d['crotch'],d['center'],d['hipw']) for d in res])
    else:
        print(src,'NOT FOUND', [str(detect(frame(f'footage-horizontal/{src}.mp4',t))) for t in (2,6)])
