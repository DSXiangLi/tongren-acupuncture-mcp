import requests, subprocess, json

B = "http://localhost:5000/api/audio/tts"
VOICE = "qiaoxiaojiao_v3.1"
INSTR = "幼儿园大班小朋友在给同学演示一个 App，语气自然、开心、口语化，句子之间留一点呼吸，不要念稿感"
LINES = [
    ("v2_open", "铜人现在是个 MCP App——接进你的 AI，就能用。"),
    ("v2_s1a", "接上以后，你就像平时聊天那样问：足三里，为什么能治胃病？"),
    ("v2_s1b", "它不念一大段，直接在腿上把足三里点亮，答案贴在手边。"),
    ("v2_s2", "想找哪个穴，直接点。位置、归经、能治什么，都写在那张小卡上。"),
    ("v2_s3", "再问它经络——足阳明胃经怎么走？一条线从起点跑到终点，自己画给你看。"),
    ("v2_s4", "说病名它也接得住：胃病。古人配好的几个穴，一下全亮，出处《针灸大成》卷九。"),
    ("v2_s5", "书也能翻到身上。原文里的穴名点一下，人身上就亮一个点。"),
    ("v2_s6", "最后让它考你。它出题，你在人身上点，点对了，星星亮一颗。"),
    ("v2_end", "开箱即用。Claude、WorkBuddy 这类智能体，都能接。"),
]

durs = {}
for tag, text in LINES:
    inp = {"text": text, "voice": VOICE, "format": "mp3", "sample_rate": 24000,
           "volume": 65, "rate": 1.05, "pitch": 1.15, "instruction": INSTR}
    r = requests.post(B, json={"model": "qwen-audio-31-tts-flash", "input": inp,
                               "response_format": "url"}, timeout=180)
    r.raise_for_status()
    u = r.json()["files"][0]["audio_url"]
    p = f"assets/voices/{tag}.mp3"
    open(p, "wb").write(requests.get(u, timeout=120).content)
    d = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                              "-of", "csv=p=0", p], capture_output=True, text=True).stdout.strip())
    durs[tag] = round(d, 2)
    print("OK", tag, durs[tag], flush=True)

json.dump(durs, open("assets/voices/v2_durations.json", "w"), ensure_ascii=False, indent=1)
print("TOTAL speech", sum(durs.values()))
