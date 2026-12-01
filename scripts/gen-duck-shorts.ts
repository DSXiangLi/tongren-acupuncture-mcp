/// <reference lib="dom" />
/**
 * gen-duck-shorts.ts — 生成演示 GIF 用的「小黄鸭短裤」遮挡贴图（透明 PNG）
 *
 * 为什么手绘 SVG 而不找图：仓库里没有现成的鸭子短裤素材（outputs/…/assets/duck 只在
 * build_v5.py 里被引用，文件从未入库）。遮挡物需要透明背景、极小体积、风格可控，
 * 一张程序化生成的卡通图比找图/生成图更稳，也方便以后改颜色。
 *
 * 输出：media/assets/duck-shorts.png（约 600×430，透明）
 * 用法：npx tsx scripts/gen-duck-shorts.ts
 */
import { mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "media", "assets");
const OUT = join(OUT_DIR, "duck-shorts.png");

/** 600×430：上方腰头 + 裤身，下方两条裤腿；正面一只鸭脸徽章 */
const SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="430" viewBox="0 0 600 430">
  <defs>
    <linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFE066"/>
      <stop offset="0.55" stop-color="#FFD23F"/>
      <stop offset="1" stop-color="#F5B92B"/>
    </linearGradient>
    <linearGradient id="leg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FFD23F"/>
      <stop offset="1" stop-color="#EFAC1C"/>
    </linearGradient>
  </defs>

  <!-- 裤身 -->
  <rect x="46" y="96" width="508" height="196" rx="34" fill="url(#body)" stroke="#D89411" stroke-width="7"/>
  <!-- 两条裤腿 -->
  <rect x="58" y="264" width="200" height="128" rx="28" fill="url(#leg)" stroke="#D89411" stroke-width="7"/>
  <rect x="342" y="264" width="200" height="128" rx="28" fill="url(#leg)" stroke="#D89411" stroke-width="7"/>
  <!--
    裆部连接块：必须一直填到裤腿底部。早先这里只填到 y=330，中间留下一条透明 V 口，
    正好在人体会阴的位置——遮挡等于没遮。现在整个两腿之间的区域都是布料。
  -->
  <path d="M256 258 Q300 296 344 258 L344 394 Q300 404 256 394 Z" fill="url(#leg)" stroke="#D89411" stroke-width="7" stroke-linejoin="round"/>
  <!-- 裆缝（让连成一片的下摆看起来仍是短裤，而不是裙子） -->
  <path d="M300 300 L300 396" stroke="#D89411" stroke-width="5" stroke-linecap="round" opacity="0.75"/>

  <!-- 腰头 -->
  <rect x="46" y="88" width="508" height="52" rx="22" fill="#F3B416" stroke="#D89411" stroke-width="7"/>
  <path d="M86 116 H514" stroke="#FFF3C4" stroke-width="9" stroke-linecap="round" stroke-dasharray="16 18"/>

  <!-- 鸭脸徽章 -->
  <circle cx="300" cy="214" r="74" fill="#FFFDF0" stroke="#D89411" stroke-width="6"/>
  <circle cx="300" cy="206" r="56" fill="#FFE066"/>
  <!-- 头顶呆毛 -->
  <path d="M286 156 Q292 136 306 142 Q298 148 296 158" fill="#F3B416" stroke="#D89411" stroke-width="4" stroke-linejoin="round"/>
  <!-- 眼睛 -->
  <circle cx="280" cy="196" r="9" fill="#3A2A10"/>
  <circle cx="318" cy="196" r="9" fill="#3A2A10"/>
  <circle cx="283" cy="192" r="3" fill="#FFFFFF"/>
  <circle cx="321" cy="192" r="3" fill="#FFFFFF"/>
  <!-- 鸭嘴 -->
  <path d="M272 220 Q300 210 328 220 Q330 244 300 246 Q270 244 272 220 Z" fill="#FF9F1C" stroke="#DA7A0C" stroke-width="4"/>
  <path d="M278 226 Q300 232 322 226" stroke="#DA7A0C" stroke-width="3" fill="none"/>

  <!-- 两侧小口袋（黄鸭脚掌印花） -->
  <g opacity="0.55" fill="#FF9F1C">
    <path d="M104 180 q16 -18 32 0 q-6 20 -16 20 q-10 0 -16 -20 Z"/>
    <path d="M464 180 q16 -18 32 0 q-6 20 -16 20 q-10 0 -16 -20 Z"/>
  </g>
</svg>`;

const html = `<!doctype html><html><body style="margin:0;background:transparent">
<div id="duck" style="width:600px;height:430px">${SVG}</div>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 430 }, deviceScaleFactor: 2 });
  await page.setContent(html, { waitUntil: "load" });
  mkdirSync(OUT_DIR, { recursive: true });
  await page.locator("#duck").screenshot({ path: OUT, omitBackground: true });
  console.log(`✓ ${OUT}`);
} finally {
  await browser.close();
}
