import os, subprocess, json
from PIL import Image

def run(a, quiet=True):
    print("RUN", " ".join(a)[:130], flush=True)
    r = subprocess.run(a, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stderr[-1500:], flush=True)
        raise SystemExit(1)

W, H = 1080, 1920
WIN_W, WIN_H = 1080, 676
OUTDIR = "build_v5"
os.makedirs(OUTDIR, exist_ok=True)

FRONT = (461, 322, 146, 113)
MER = (466, 356, 118, 92)
DIS = (628, 345, 120, 93)
SIDE = (531, 381, 70, 59)
MAIN = (526, 353, 80, 67)
ASK_LEG = (450, 300, 120, 93)
ROWS = json.load(open("assets/plate_rows.json"))["rows"]


def skin_frac(im, rect, tol=32, pad=8):
    x, y, w, h = rect
    px = im.load()
    n = tot = 0
    for yy in range(max(0, y - pad), min(im.height, y + h + pad), 3):
        for xx in range(max(0, x - pad), min(im.width, x + w + pad), 3):
            r, g, b = px[xx, yy]
            tot += 1
            if abs(r - 205) < tol and abs(g - 167) < tol and abs(b - 142) < tol:
                n += 1
    return n / max(1, tot)


def duck_windows(src, ss, dur, rect, thresh=0.14):
    """返回 [(a,b)] 短裤可见的本地时间区间"""
    hits = []
    t = 0.0
    while t < dur:
        p = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{ss + t:.2f}", "-i", src,
                            "-frames:v", "1", "-vf", f"scale={WIN_W}:{WIN_H}",
                            "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True)
        if not p.stdout:
            hits.append(False)
        else:
            import io
            im = Image.open(io.BytesIO(p.stdout)).convert("RGB")
            hits.append(skin_frac(im, rect) > thresh)
        t += 0.5
    spans = []
    start = None
    for i, h in enumerate(hits):
        if h and start is None:
            start = i * 0.5
        if (not h) and start is not None:
            spans.append((start, i * 0.5))
            start = None
    if start is not None:
        spans.append((start, dur))
    merged = []
    for a, b in spans:
        if merged and a - merged[-1][1] <= 0.6:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    return [(a, b) for a, b in merged if b - a >= 0.5]


def zoom_rate(dur, amount=0.05):
    return amount / (30.0 * max(dur, 0.1))


def live(src, ss, dur, out, duck_img=None, rect=None, duck_tmax=None, **kw):
    """实景：不做任何推近/平移，避免逐帧重采样与整像素跳动"""
    if duck_img:
        x, y, w, h = rect
        spans = duck_windows(src, ss, dur, rect)
        if duck_tmax is not None:
            spans = [(a2, min(b2, duck_tmax)) for a2, b2 in spans if a2 < duck_tmax]
        print("  duck spans", src.split("/")[-1], spans, flush=True)
        if spans:
            en = "+".join(f"between(t,{a2:.2f},{b2:.2f})" for a2, b2 in spans)
            args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                    "-ss", str(ss), "-t", str(dur), "-i", src, "-i", duck_img]
            fc = (f"[0:v]fps=30,scale=1080:676:flags=lanczos,setsar=1[w0];"
                  f"[1:v]scale={w}:{h}[dk];"
                  f"[w0][dk]overlay={x}:{y}:format=auto:enable='{en}',format=yuv420p[out]")
            args += ["-filter_complex", fc, "-map", "[out]"]
        else:
            args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                    "-ss", str(ss), "-t", str(dur), "-i", src]
            args += ["-vf", "fps=30,scale=1080:676:flags=lanczos,setsar=1,format=yuv420p"]
    else:
        args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-ss", str(ss), "-t", str(dur), "-i", src]
        args += ["-vf", "fps=30,scale=1080:676:flags=lanczos,setsar=1,format=yuv420p"]
    args += ["-t", str(dur), "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", out]
    run(args)


def concat(parts, out):
    lst = out + ".list"
    open(lst, "w").write("".join("file '%s'\n" % os.path.abspath(p) for p in parts))
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0",
         "-i", lst, "-c", "copy", out])


def plate(src, plate_png, out, dur, highlights):
    boxes = []
    for i, (a, b) in enumerate(highlights):
        y = ROWS[i] - 14
        boxes.append(f"drawbox=x=56:y={y}:w=640:h=96:color=0xC9402A@0.07:t=fill:enable='between(t,{a},{b})'")
        boxes.append(f"drawbox=x=56:y={y}:w=640:h=96:color=0xC9402A@0.85:t=4:enable='between(t,{a},{b})'")
    fc = ("[0:v]pad=1080:1920:0:420:color=0xF6EEDF[base];"
          "[base][1:v]overlay=0:0:format=auto[o0];"
          f"[o0]{','.join(boxes)},format=yuv420p[out]")
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", src, "-i", plate_png,
         "-filter_complex", fc, "-map", "[out]", "-t", str(dur), "-an",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", out])


def still(img, out, dur, zoom=None):
    """静帧：不做任何缩放/位移，避免逐帧重采样导致的闪动"""
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
         "-framerate", "30", "-loop", "1", "-i", img,
         "-vf", "scale=1080:1920:flags=lanczos,setsar=1,format=yuv420p",
         "-t", str(dur), "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", out])


# ---------------- 开场
def opening(out, dur=5.6):
    fc = ("[0:v]fps=30,scale=1080:1920:flags=lanczos,setsar=1[base];"
          "[base][1:v]overlay=x=0:y=0:format=auto:eof_action=repeat,format=yuv420p[out]")
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
         "-stream_loop", "-1", "-i", "assets/opening/opening.mp4",
         "-itsoffset", "0.35", "-framerate", "30", "-i", "assets/title/seq/t%03d.png",
         "-filter_complex", fc, "-map", "[out]", "-t", str(dur), "-an",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", out])


opening(f"{OUTDIR}/a.mp4")

# ---- s1 问 AI（04-ask）
live("footage10/04-ask.mp4", 0.0, 5.6, f"{OUTDIR}/s1a.mp4",
     "assets/duck/front_clean.png", FRONT)
live("footage10/04-ask.mp4", 16.2, 2.3, f"{OUTDIR}/s1b.mp4",
     "assets/duck/front_clean.png", ASK_LEG, duck_tmax=1.0)
concat([f"{OUTDIR}/s1a.mp4", f"{OUTDIR}/s1b.mp4"], f"{OUTDIR}/s1_raw.mp4")
plate(f"{OUTDIR}/s1_raw.mp4", "assets/plate_p1.png", f"{OUTDIR}/s1.mp4", 7.9,
      [(0.1, 2.3), (2.3, 6.3), (6.3, 7.8)])
still("assets/title_hand.jpg", f"{OUTDIR}/c.mp4", 1.8)

# ---- s2 找穴（03-point）
live("footage10/01-main.mp4", 2.2, 5.65, f"{OUTDIR}/s2_raw.mp4",
     "assets/duck/side_clean.png", MAIN)
plate(f"{OUTDIR}/s2_raw.mp4", "assets/plate_p2.png", f"{OUTDIR}/s2.mp4", 5.65,
      [(0.1, 1.9), (1.9, 3.7), (3.7, 5.55)])
still("assets/title_river.jpg", f"{OUTDIR}/e.mp4", 1.8)

# ---- s3 经络（05-meridian）
live("footage10/05-meridian.mp4", 0.0, 6.7, f"{OUTDIR}/s3a.mp4",
     "assets/duck/front_clean.png", MER)
live("footage10/05-meridian.mp4", 11.6, 2.7, f"{OUTDIR}/s3b.mp4",
     "assets/duck/front_clean.png", MER)
concat([f"{OUTDIR}/s3a.mp4", f"{OUTDIR}/s3b.mp4"], f"{OUTDIR}/s3_raw.mp4")
plate(f"{OUTDIR}/s3_raw.mp4", "assets/plate_p3.png", f"{OUTDIR}/s3.mp4", 9.4,
      [(0.1, 3.2), (3.2, 6.6), (6.7, 9.3)])
still("assets/title_index.jpg", f"{OUTDIR}/g.mp4", 1.8)

# ---- s4 病名（07-disease）
live("footage10/07-disease.mp4", 2.0, 9.8, f"{OUTDIR}/s4_raw.mp4",
     "assets/duck/front_clean.png", DIS, duck_tmax=8.9)
plate(f"{OUTDIR}/s4_raw.mp4", "assets/plate_p4.png", f"{OUTDIR}/s4.mp4", 9.8,
      [(0.2, 3.4), (3.4, 6.8), (6.8, 9.7)])
still("assets/title_book.jpg", f"{OUTDIR}/i.mp4", 1.8)

# ---- s5 古籍（02-book + 08-read）
live("footage10/02-book.mp4", 2.8, 4.0, f"{OUTDIR}/s5_raw.mp4",
     "assets/duck/side_clean.png", SIDE)
plate(f"{OUTDIR}/s5_raw.mp4", "assets/plate_p5.png", f"{OUTDIR}/s5.mp4", 4.0,
      [(0.2, 2.0), (2.0, 4.4), (4.4, 6.9)])
still("assets/title_quiz.jpg", f"{OUTDIR}/k.mp4", 1.8)

# ---- s6 自测（09-quiz）
live("footage10/09-quiz.mp4", 1.0, 3.0, f"{OUTDIR}/s6a.mp4",
     "assets/duck/front_clean.png", FRONT)
live("footage10/09-quiz.mp4", 14.6, 3.4, f"{OUTDIR}/s6b.mp4",
     "assets/duck/front_clean.png", FRONT)
concat([f"{OUTDIR}/s6a.mp4", f"{OUTDIR}/s6b.mp4"], f"{OUTDIR}/s6_raw.mp4")
plate(f"{OUTDIR}/s6_raw.mp4", "assets/plate_p6.png", f"{OUTDIR}/s6.mp4", 6.4,
      [(0.2, 2.9), (2.9, 4.6), (4.6, 6.3)])

# ---- 尾页
still("assets/end_card.jpg", f"{OUTDIR}/m.mp4", 6.65)

order = "a c s1 s2 e s3 g s4 i s5 k s6 m".split()
concat([f"{OUTDIR}/{s}.mp4" for s in order], f"{OUTDIR}/video.mp4")
print("DONE", flush=True)
