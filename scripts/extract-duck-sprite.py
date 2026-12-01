#!/usr/bin/env python3
"""extract-duck-sprite.py — 从宣传片成片里抠出「小黄鸭短裤」贴图

背景：README 演示 GIF 需要遮挡骨盆。仓库里没有原始贴图（outputs/小铜人漫游身体/
build_v5.py 引用的 assets/duck/front_clean.png、side_clean.png 从未入库），
但**成片 video.mp4 里已经贴好了**（build_v5.py 的 live(..., duck_img, rect)），
所以从成片里反推这一张图。

做法：
  1. ffmpeg 从成片取一帧（鸭子静止的段落）
  2. 裁鸭子区域（1080×1920 竖屏，plate() 之前画面高 676，pad 到 1920 时下移 420px）
  3. 按颜色判定前景：鸭身亮黄/橙，描边深黄；人体皮肤 r-b 只有 ~70，能分开
  4. 腐蚀 1px 去掉与视频背景混合的一圈晕，再填掉内部小洞（眼睛等会被误判成背景）
  5. 边界羽化 0.8px，输出透明 PNG

用法：python scripts/extract-duck-sprite.py [--video path] [--t 54] [--box x0,y0,x1,y1]
输出：media/assets/duck-sprite.png
"""
from __future__ import annotations

import argparse
import os
import subprocess
import sys
import tempfile
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_VIDEO = ROOT / "outputs" / "小铜人漫游身体" / "final" / "full_v5.mp4"
OUT = ROOT / "media" / "assets" / "duck-sprite.png"
# 鸭子贴图在 1080×1920 成片里的位置：FRONT=(461,322,146,113) + plate 下移 420
DEFAULT_BOX = (441, 722, 627, 875)


def grab_frame(video: Path, t: float) -> Image.Image:
    # Windows 上 NamedTemporaryFile 不关句柄 ffmpeg 写不进去，用 mkstemp + close
    fd, tmp = tempfile.mkstemp(suffix=".png")
    os.close(fd)
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-ss", f"{t}", "-i", str(video), "-frames:v", "1", tmp],
        check=True,
    )
    im = Image.open(tmp).convert("RGB")
    im.load()
    Path(tmp).unlink(missing_ok=True)
    return im


def duck_mask(rgb: np.ndarray) -> np.ndarray:
    r = rgb[:, :, 0].astype(int)
    g = rgb[:, :, 1].astype(int)
    b = rgb[:, :, 2].astype(int)
    return (r > 140) & (g > 100) & (b < 135) & ((r - b) > 85) & ((g - b) > 55)


def erode(mask: np.ndarray, n: int = 1) -> np.ndarray:
    m = mask.copy()
    for _ in range(n):
        p = np.pad(m, 1, constant_values=False)
        m = (
            p[1:-1, 1:-1] & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
        )
    return m


def fill_holes(mask: np.ndarray) -> np.ndarray:
    """从边界 flood fill 找外部背景，剩下的就是前景（含内部洞）"""
    h, w = mask.shape
    outside = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        for y in (0, h - 1):
            if not mask[y, x] and not outside[y, x]:
                outside[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if not mask[y, x] and not outside[y, x]:
                outside[y, x] = True
                q.append((y, x))
    while q:
        y, x = q.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and not outside[ny, nx] and not mask[ny, nx]:
                outside[ny, nx] = True
                q.append((ny, nx))
    return ~outside


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", default=str(DEFAULT_VIDEO))
    ap.add_argument("--t", type=float, default=54.0)
    ap.add_argument("--box", default=",".join(str(v) for v in DEFAULT_BOX))
    args = ap.parse_args()

    video = Path(args.video)
    if not video.exists():
        print(f"成片不存在：{video}", file=sys.stderr)
        return 1
    x0, y0, x1, y1 = (int(v) for v in args.box.split(","))

    frame = grab_frame(video, args.t)
    crop = frame.crop((x0, y0, x1, y1))
    rgb = np.asarray(crop)

    m = duck_mask(rgb)
    m = erode(m, 1)                 # 去掉 1px 视频混色的晕边
    m = fill_holes(m)               # 眼睛/暗纹会被颜色判据漏掉，补回来
    m = erode(m, 1)                 # 填充后再收一圈，边缘更干净

    alpha = np.where(m, 255, 0).astype(np.uint8)
    a_img = Image.fromarray(alpha, "L").filter(ImageFilter.GaussianBlur(0.8))
    a_arr = np.array(a_img)          # np.asarray 是只读视图，这里要 copy
    a_arr[~m] = 0                    # 模糊后外侧再压回 0，避免光晕

    out = crop.copy()
    out.putalpha(Image.fromarray(a_arr, "L"))

    bbox = out.getbbox()
    if bbox:
        out = out.crop(bbox)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    out.save(OUT)
    print(f"✓ {OUT}  {out.size}  {OUT.stat().st_size // 1024}KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
