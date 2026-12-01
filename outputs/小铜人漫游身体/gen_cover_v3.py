import requests, base64

API = "http://localhost:5001/api/generate-image"
ref = base64.b64encode(open("assets/character/character_sheet.png", "rb").read()).decode()

SCENE = ("沿用构图：参考图里的小铜人（丸子头、青绿短褐、红腰带、背竹简、水墨质感）站在一本摊开的巨大古籍上，"
         "仰头伸手指向云雾中浮现的半透明巨大人体，人体上金色穴位如星座亮起，经络金线从指尖连到人体；"
         "低角度仰视、强逆光、纸页飞散、墨色云层，金粉点点。新中式水墨漫画，宣纸米白纸纹，青绿与朱红点缀，"
         "画面有张力和戏剧性。不要西方元素、不要小王子。")

TEXT = ("画面上严格只出现这些文字，不要多字、不要乱码、不要水印："
        "顶部两行标题，第一行大字『铜人 · TongRen』，第二行稍小『3D 针灸穴位学习 MCP App』；"
        "{side}竖排三列小字，从右往左依次为『420 穴』『6 部 52 卷』『100.7 万字』，每列顶端一枚朱红小方印；"
        "底部小字一行『开箱即用 · 接入 WorkBuddy 等智能体』。绝对不要出现『把书翻到身上』这五个字。")

VARIANTS = {
    "coverV3R": SCENE + TEXT.format(side="右侧") + "竖排文字要像古籍版式，字距均匀、笔画清楚。",
    "coverV3L": SCENE + TEXT.format(side="左侧") + "竖排文字要像古籍版式，字距均匀、笔画清楚。",
}

for name, prompt in VARIANTS.items():
    r = requests.post(API, json={"model": "gpt-image-2.5-flare", "prompt": prompt,
                                 "aspect_ratio": "3:4", "resolution": "2K", "n": 1,
                                 "quality": "high", "reference_images": [ref],
                                 "response_format": "url"}, timeout=420)
    r.raise_for_status()
    u = r.json()["files"][0]["image_url"]
    open(f"assets/{name}.png", "wb").write(requests.get(u, timeout=240).content)
    print("OK", name, flush=True)
