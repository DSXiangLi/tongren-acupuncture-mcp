from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 1920
FONT = "/home/lixiang/Desktop/video_studio/skills/花字动效/public/fonts/LXGWMarkerGothic-Regular.ttf"
BODY = "/home/lixiang/Desktop/video_studio/skills/花字动效/public/fonts/AlibabaPuHuiTi-Regular.ttf"
INK = (46, 42, 36, 255)
PAPER = (246, 238, 223, 255)
GOLD = (201, 162, 39, 255)
RED = (200, 64, 42, 255)
SUB = (90, 78, 62, 255)


def f(s, p=FONT):
    return ImageFont.truetype(p, s)


o = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(o)

title = "铜人 · TongRen"
sub = "MCP App · 3D 针灸穴位学习"
badge = "开箱即用  直接使用 / 接入 WorkBuddy 等智能体"

ft = f(104)
fs = f(36, BODY)
fb = f(27, BODY)

tw = d.textbbox((0, 0), title, font=ft)
sw = d.textbbox((0, 0), sub, font=fs)
bw = d.textbbox((0, 0), badge, font=fb)

cx = W // 2
top = 322
panel_l = 74
panel_r = W - 74
panel_t = top - 58
panel_b = top + 400

d.rounded_rectangle([panel_l, panel_t, panel_r, panel_b], radius=22,
                    fill=(246, 238, 223, 236), outline=GOLD, width=3)

d.text((cx - (tw[2] - tw[0]) // 2 - tw[0], top), title, font=ft, fill=INK)
d.text((cx - (sw[2] - sw[0]) // 2 - sw[0], top + 138), sub, font=fs, fill=SUB)

# red seal on the left
d.rounded_rectangle([panel_l + 34, top + 30, panel_l + 116, top + 112], radius=10, fill=RED)
d.text((panel_l + 46, top + 36), "铜", font=f(58), fill=PAPER)

# badge
bw = bw[2] - bw[0]
bx = cx - bw // 2 - 28
by = top + 236
d.rounded_rectangle([bx - 26, by - 12, bx + bw + 26, by + 46], radius=34,
                    fill=(200, 64, 42, 255))
d.text((bx, by), badge, font=fb, fill=PAPER)

o.save("assets/brand_open2.png")
print("ok", o.size)
