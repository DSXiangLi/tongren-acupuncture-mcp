#!/usr/bin/env python3
"""extract-duck-sprite.py — 准备「小黄鸭短裤」遮挡贴图（media/assets/duck-sprite.png）

两条来源，按优先级：

1. 原图 `outputs/小铜人漫游身体/assets/duck/front_clean.png`（1961×1523 RGBA，透明底）。
   这是宣传片 build_v5.py 直接 overlay 的那张，2026-12-01 起已入库（679fa37）。
   这里只做**缩放**：GIF 里鸭子最大约 370 输出像素（07-disease 相机贴近那几秒），
   缩到 640 宽留 1.7× 余量；原图 4.2MB，注入 base64 太重。

2. 回退：从成片 full_v5.mp4 反解（原图不在时用）。
   ffmpeg 取鸭子静止的一帧 → 裁贴图区域（FRONT rect + plate 下移 420）→
   按色相判前景（鸭身亮黄/橙，人体皮肤 r-b 只有 ~70）→ 腐蚀 1px 去混色晕 →
   flood fill 补内部小洞 → 羽化。

用法：
  python scripts/extract-duck-sprite.py                  # 优先原图，缺失则反解成片
  python scripts/extract-duck-sprite.py --from-video     # 强制从成片反解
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
ORIG = ROOT / "outputs" / "小铜人漫游身体" / "assets" / "duck" / "front_clean.png"
DEFAULT_VIDEO = ROOT / "outputs" / "小铜人漫游身体" / "final" / "full_v5.mp4"
OUT = ROOT / "media" / "assets" / "duck-sprite.png"
TARGET_W = 512
# 鸭子贴图在 1080×1920 成片里的位置：FRONT=(461,322,146,113) + plate 下移 420
DEFAULT_BOX = (441, 722, 627, 875)


def from_original(src: Path) -> Image.Image:
    im = Image.open(src).convert("RGBA")
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    scale = TARGET_W / im.width
    return im.resize((TARGET_W, max(1, round(im.height * scale))), Image.LANCZOS)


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
    ap.add_argument("--from-video", action="store_true", help="跳过原图，强制从成片反解")
    args = ap.parse_args()

    OUT.parent.mkdir(parents=True, exist_ok=True)

    if ORIG.exists() and not args.from_video:
        out = from_original(ORIG)
        out.save(OUT, optimize=True)
        print(f"✓ {OUT}  {out.size}  {OUT.stat().st_size // 1024}KB  ← {ORIG.name}")
        return 0

    video = Path(args.video)
    if not video.exists():
        print(f"既没有原图 ({ORIG})，也没有成片 ({video})", file=sys.stderr)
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

    out.save(OUT, optimize=True)
    print(f"✓ {OUT}  {out.size}  {OUT.stat().st_size // 1024}KB  ← 成片反解")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
