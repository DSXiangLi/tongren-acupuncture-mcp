from PIL import Image, ImageDraw, ImageFont, ImageOps
import json

W, H = 1080, 1920
FONT = "/home/lixiang/Desktop/video_studio/skills/花字动效/public/fonts/LXGWMarkerGothic-Regular.ttf"
BODY = "/home/lixiang/Desktop/video_studio/skills/花字动效/public/fonts/AlibabaPuHuiTi-Regular.ttf"
INK = (46, 42, 36, 255)
PAPER = (246, 238, 223)
GOLD = (201, 162, 39)
RED = (200, 64, 42)


def f(s, p=FONT):
    return ImageFont.truetype(p, s)


def paper_bg():
    bg = Image.new("RGBA", (W, H), PAPER + (255,))
    noise = Image.effect_noise((W, H), 10).convert("L")
    return Image.composite(Image.new("RGBA", (W, H), (236, 226, 208, 255)), bg,
                           noise.point(lambda v: int(v * 0.12)))


def brand(d, x=716, y=54):
    d.text((x, y), "铜人 · TongRen", font=f(30), fill=INK)
    d.text((x, y + 38), "MCP App · 3D 针灸穴位学习", font=f(14, BODY), fill=(90, 78, 62))
    d.rounded_rectangle([x + 250, y + 2, x + 288, y + 40], radius=6, fill=RED)
    d.text((x + 258, y + 8), "铜", font=f(22), fill=(246, 238, 223, 255))


CARD = (40, 1178, 700, 1670)
STEP_Y = [1272, 1384, 1496]


def plate(kicker, title, question, page, steps, out, title_size=126, qsize=32):
    bg = paper_bg()
    d = ImageDraw.Draw(bg)
    d.text((60, 62), kicker, font=f(38), fill=(90, 78, 62))
    d.text((54, 108), title, font=f(title_size), fill=INK, stroke_width=6, stroke_fill=(246, 238, 223))
    d.text((60, 258), question, font=f(qsize, BODY), fill=(90, 78, 62))
    d.rounded_rectangle([60, 318, 120, 378], radius=8, fill=RED)
    d.text((78, 326), {"第一站": "一", "第二站": "二", "第三站": "三",
                       "第四站": "四", "第五站": "五", "第六站": "六"}.get(kicker, "一"),
           font=f(32), fill=(246, 238, 223, 255))
    brand(d)
    d.rectangle([0, 420, 1080, 1095], fill=(0, 0, 0, 0))
    d.rectangle([0, 416, 1080, 1099], outline=INK, width=3)
    d.polygon([(70, 390), (250, 376), (258, 418), (78, 432)], fill=(226, 210, 184, 255))
    d.polygon([(W - 250, 376), (W - 70, 390), (W - 78, 432), (W - 258, 418)], fill=(226, 210, 184, 255))
    for (x, y, sx, sy) in [(0, 416, 1, 1), (1080, 416, -1, 1), (0, 1099, 1, -1), (1080, 1099, -1, -1)]:
        d.line([(x, y), (x + sx * 46, y)], fill=GOLD, width=5)
        d.line([(x, y), (x, y + sy * 46)], fill=GOLD, width=5)
    d.text((60, 1110), page, font=f(28), fill=(90, 78, 62))

    b = ImageOps.fit(Image.open("assets/bottom_bg.png").convert("RGB"), (1080, 750), Image.LANCZOS)
    bg.paste(b, (0, 1170))

    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dd = ImageDraw.Draw(ov)
    dd.rounded_rectangle(CARD, radius=18, fill=(252, 247, 236, 236), outline=(210, 198, 178, 255), width=2)
    bg.alpha_composite(ov)
    d = ImageDraw.Draw(bg)
    d.text((72, 1204), "本页可以这样玩", font=f(38), fill=INK)
    for (num, t1, t2), y in zip(steps, STEP_Y):
        d.text((78, y), num, font=f(34), fill=RED)
        d.text((124, y - 2), t1, font=f(31), fill=INK)
        d.text((124, y + 38), t2, font=f(24, BODY), fill=(90, 78, 62))

    g = Image.open("assets/guide/guide.png").convert("RGBA").resize((330, 440), Image.LANCZOS)
    bg.alpha_composite(g, (716, 1330))
    d = ImageDraw.Draw(bg)
    d.text((60, 1840), "铜人 · TongRen  |  420 穴 · 100.7 万字古籍", font=f(26, BODY), fill=(90, 78, 62))
    bg.save(out)


S = {
    "ask": [("①", "接入", "接进支持 MCP 的 AI，App 出现在对话里"),
            ("②", "提问", "「足三里为什么能治胃病？」"),
            ("③", "落点", "足三里与中脘在 3D 上同时亮")],
    "find": [("①", "点击", "在 3D 人体上点中穴位"),
             ("②", "读出", "定位、归经、主治写在标注卡"),
             ("③", "跟手", "转动人体，卡片跟着穴位走")],
    "mer": [("①", "选经", "底栏「浏览」→ 经络视角"),
            ("②", "读卡", "时辰、表里、所生病都在卡上"),
            ("③", "循行", "光点从承泣走到第二趾")],
    "dis": [("①", "说病", "问「胃病取什么穴」"),
            ("②", "点亮", "足三里、中脘、内关、公孙、梁丘"),
            ("③", "回源", "《针灸大成》卷九；索引不是处方")],
    "book": [("①", "开卷", "底栏「典籍」，抽屉从右滑入"),
             ("②", "点穴名", "原文里的穴名是链接"),
             ("③", "对位", "点「伏兔」，3D 跟着亮")],
    "quiz": [("①", "出题", "点「自测」，屏幕随机出题"),
             ("②", "作答", "在 3D 人体上点穴"),
             ("③", "计分", "答对亮金星，连对继续")],
}

plate("第一站", "问 AI", "答案不在聊天框里，在穴位上？", "第 1 页 · 问 AI", S["ask"], "assets/plate_p1.png")
plate("第二站", "找穴", "点一下，它在身上", "第 2 页 · 找穴", S["find"], "assets/plate_p2.png")
plate("第三站", "经络", "一条经，从起点到终点", "第 3 页 · 经络巡行", S["mer"], "assets/plate_p3.png")
plate("第四站", "病名", "胃病，古人把哪些穴放在一起？", "第 4 页 · 病名索引", S["dis"], "assets/plate_p4.png")
plate("第五站", "古籍", "书里点个穴名，身上就亮？", "第 5 页 · 古籍原文", S["book"], "assets/plate_p5.png")
plate("第六站", "自测", "合上书，还记得吗？", "第 6 页 · 自测", S["quiz"], "assets/plate_p6.png",
      title_size=140, qsize=48)

json.dump({"card": CARD, "rows": STEP_Y}, open("assets/plate_rows.json", "w"))
print("plates v2 done")
