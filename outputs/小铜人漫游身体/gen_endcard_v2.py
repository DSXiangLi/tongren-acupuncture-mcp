from PIL import Image, ImageDraw, ImageFont, ImageOps

W, H = 1080, 1920
FONT = "/home/lixiang/Desktop/video_studio/skills/花字动效/public/fonts/LXGWMarkerGothic-Regular.ttf"
BODY = "/home/lixiang/Desktop/video_studio/skills/花字动效/public/fonts/AlibabaPuHuiTi-Regular.ttf"
INK = (46, 42, 36)
PAPER = (246, 238, 223)
RED = (200, 64, 42)


def f(s, p=FONT):
    return ImageFont.truetype(p, s)


im = ImageOps.fit(Image.open("assets/transitions/05_end_bronze.png").convert("RGB"), (1080, 1920), Image.LANCZOS)
d = ImageDraw.Draw(im, "RGBA")
d.rounded_rectangle([46, 50, 620, 168], radius=14, fill=(252, 247, 236, 232), outline=(210, 198, 178, 255), width=2)
d.text((68, 74), "把书翻到身上", font=f(62), fill=INK)
d.text((70, 130), "当前数据 · 全部可溯源", font=f(28, BODY), fill=(90, 78, 62))

rows = [
    ("形态", "MCP App · 开箱即用"),
    ("穴位", "420（经穴 362 + 奇穴 58）"),
    ("经络", "14 条"),
    ("古籍", "6 部 52 卷 / 100.7 万字"),
    ("条文", "1562 条"),
    ("配穴", "149 方 / 143 病名"),
    ("现代主治", "361 条（WHO 2008）"),
    ("临床指南", "258 条 / 28 部 / 27 病种"),
]
x0, y0, w = 52, 204, 664
rh = 60
d.rounded_rectangle([x0, y0, x0 + w, y0 + 44 + len(rows) * rh], radius=12,
                    fill=(252, 247, 236, 238), outline=(210, 198, 178, 255), width=2)
d.text((x0 + 20, y0 + 10), "数据", font=f(28, BODY), fill=(90, 78, 62))
d.text((x0 + 330, y0 + 10), "规模", font=f(28, BODY), fill=(90, 78, 62))
for i, (k, v) in enumerate(rows):
    yy = y0 + 48 + i * rh
    d.line([(x0 + 12, yy - 6), (x0 + w - 12, yy - 6)], fill=(220, 208, 188, 200), width=1)
    d.text((x0 + 20, yy + 8), k, font=f(28, BODY), fill=INK)
    d.text((x0 + 170, yy + 8), v, font=f(26, BODY), fill=(70, 62, 52))

d.rounded_rectangle([46, 742, 670, 792], radius=10, fill=(252, 247, 236, 240), outline=(210, 198, 178, 255), width=2)
d.text((58, 754), "支持 WorkBuddy 等 MCP 智能体", font=f(27, BODY), fill=(90, 78, 62))
d.text((54, 1786), "评论区留一个你总记不住的穴", font=f(30, BODY), fill=INK)
d.rounded_rectangle([930, 1774, 1004, 1848], radius=8, fill=RED)
d.text((946, 1792), "铜", font=f(38), fill=PAPER)
im.save("assets/end_card.jpg", quality=94)
print("end card v2 done")
