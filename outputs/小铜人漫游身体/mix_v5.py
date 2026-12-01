import subprocess

VO = [
    ("v2_open", 0.30),
    ("v2_s1a", 7.50),
    ("v2_s1b", 12.40),
    ("v2_s2", 15.65),
    ("v2_s3", 22.95),
    ("v2_s4", 34.15),
    ("v2_s5", 45.75),
    ("v2_s6", 51.55),
    ("v2_end", 57.95),
]
TOTAL = 64.43

inputs = ["-i", "build_v5/video.mp4"]
fc = []
for i, (tag, t) in enumerate(VO, start=1):
    inputs += ["-i", f"assets/voices/{tag}.mp3"]
    ms = int(t * 1000)
    fc.append(f"[{i}:a]adelay={ms}|{ms}[v{i}]")

bgm = len(VO) + 1
inputs += ["-stream_loop", "-1", "-i", "assets/bgm_full.mp3"]
fc.append(f"[{bgm}:a]volume=0.13,afade=t=in:st=0:d=1.2,afade=t=out:st={TOTAL-3.5}:d=3.5,atrim=0:{TOTAL}[bgm]")

mix = [f"[v{i}]" for i in range(1, len(VO) + 1)] + ["[bgm]"]
fc.append("".join(mix) +
          f"amix=inputs={len(mix)}:duration=longest:dropout_transition=0,"
          f"alimiter=limit=0.95,loudnorm=I=-15:TP=-1.5:LRA=11,apad,atrim=0:{TOTAL}[aout]")

r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"] + inputs + [
    "-filter_complex", ";".join(fc),
    "-map", "0:v", "-map", "[aout]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
    "final/full_v5.mp4"])
if r.returncode:
    raise SystemExit("mix failed")
print("MIX DONE", flush=True)
