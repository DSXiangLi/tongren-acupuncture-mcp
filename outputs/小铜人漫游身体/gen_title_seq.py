from PIL import Image, ImageDraw, ImageFont
import os, math

W, H = 1080, 1920
BODY = "/home/lixiang/Desktop/video_studio/skills/花字动效/public/fonts/AlibabaPuHuiTi-Regular.ttf"
OUT = "assets/title/seq"
os.makedirs(OUT, exist_ok=True)
for f in os.listdir(OUT):
    os.remove(os.path.join(OUT, f))

art = Image.open("assets/title/vA_trim.png").convert("RGBA")
TARGET_W = 980
art = art.resize((TARGET_W, round(art.height * TARGET_W / art.width)), Image.LANCZOS)

PAPER = (246, 238, 223, 255)
RED = (200, 64, 42, 255)
fb = ImageFont.truetype(BODY, 32)

pill_text = "开箱即用 · 直接使用 / 接入 WorkBuddy 等智能体"
_tmp = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
tw = _tmp.textbbox((0, 0), pill_text, font=fb)
pill_w = tw[2] - tw[0] + 64
pill_h = 62

base_y = 470
pill_y = base_y + art.height + 26


def ease_out(t):
    return 1 - (1 - t) ** 3


frames = 30
for i in range(frames + 1):
    t = i / 30.0
    a = min(1.0, t / 0.35)
    s = 0.94 + 0.06 * ease_out(min(1.0, t / 0.55))
    dy = int(round(16 * (1 - ease_out(min(1.0, t / 0.55)))))
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    w2 = int(round(art.width * s))
    h2 = int(round(art.height * s))
    a2 = art.resize((w2, h2), Image.LANCZOS)
    if a < 1:
        al = a2.split()[3].point(lambda v: int(v * a))
        a2.putalpha(al)
    canvas.alpha_composite(a2, ((W - w2) // 2, base_y + dy + (art.height - h2) // 2))
    if a >= 1:
        d = ImageDraw.Draw(canvas)
        px = (W - pill_w) // 2
        d.rounded_rectangle([px, pill_y, px + pill_w, pill_y + pill_h], radius=pill_h // 2, fill=RED)
        d.text((px + 32, pill_y + 14), pill_text, font=fb, fill=PAPER)
    canvas.save(f"{OUT}/t{i:03d}.png")

print("frames", frames + 1, "art", art.size, "pill", pill_w, pill_h, "pill_y", pill_y)
