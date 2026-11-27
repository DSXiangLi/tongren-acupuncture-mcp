/// <reference lib="dom" />
/**
 * record-readme-gifs.ts — 按 README 的 11 段要求录制演示 GIF
 *
 * 流程：起真实 MCP 服务端 + 预览宿主 → Playwright 操作界面 → CDP screencast 收帧
 *       → ffmpeg 用 concat（带真实帧间隔）合成 GIF。
 *
 * 为什么不用 recordVideo：Playwright 的 webm 时间轴会被压缩（实测 121s 墙钟只录出 67s），
 * 按墙钟裁剪必然算错；为什么不用 page.screenshot：headless 软渲染下约 1s/帧，
 * 会把 10s 操作拉成 50s 慢动作。CDP screencast 由浏览器主动推帧，开销低、时间戳可信。
 *
 * 关键取舍：
 *   - 界面上的「AI 回复」通过 __host.callTool("answer_question"/...) 注入，预览宿主没接宿主 LLM。
 *   - 所有点击都是真实鼠标事件；穴位坐标取 window.__tcm.screenOf()（且要求 isPickable）。
 *   - 录不出来的段落（六工具、Claude Desktop）在末尾汇总明确列出，不伪造。
 *
 * Usage:
 *   npx tsx scripts/record-readme-gifs.ts                 # 全部
 *   npx tsx scripts/record-readme-gifs.ts --only 1,4,7    # 只录指定段
 *   npx tsx scripts/record-readme-gifs.ts --no-build      # 跳过构建
 *   npx tsx scripts/record-readme-gifs.ts --no-cursor     # 不画演示光标
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync, statSync, readdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page, type Frame, type Browser } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "media");
const RAW_DIR = join(ROOT, ".recordings");
const MCP_PORT = 3411;
const HOST_PORT = 8190;
const SANDBOX_PORT = 8191;
const HOST_URL = `http://localhost:${HOST_PORT}/`;
const VIEW = { width: 1440, height: 900 };

const argv = process.argv.slice(2);
const NO_BUILD = argv.includes("--no-build");
const NO_CURSOR = argv.includes("--no-cursor");
const ONLY = (() => {
  const i = argv.indexOf("--only");
  if (i < 0) return null;
  return new Set((argv[i + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean));
})();

/** 假光标：录屏不含系统指针，观众看不出「点在哪」 */
const CURSOR_SCRIPT = `
(() => {
  const ID = '__rec_cursor';
  const ensure = () => {
    if (document.getElementById(ID) || !document.documentElement) return;
    const d = document.createElement('div');
    d.id = ID;
    d.style.cssText = 'position:fixed;left:-100px;top:-100px;width:16px;height:16px;border-radius:50%;' +
      'background:rgba(255,72,72,0.55);border:2px solid rgba(255,255,255,0.95);' +
      'box-shadow:0 0 10px rgba(255,60,60,0.75);pointer-events:none;z-index:2147483647;' +
      'transform:translate(-8px,-8px);transition:width .08s,height .08s,background .08s';
    document.documentElement.appendChild(d);
  };
  const set = (e) => { ensure(); const d = document.getElementById(ID); if (!d) return;
    d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; };
  document.addEventListener('mousemove', set, true);
  document.addEventListener('mousedown', (e) => { set(e); const d = document.getElementById(ID);
    if (d) { d.style.width = '26px'; d.style.height = '26px'; d.style.transform = 'translate(-13px,-13px)'; d.style.background = 'rgba(255,40,40,0.9)'; } }, true);
  document.addEventListener('mouseup', () => { const d = document.getElementById(ID);
    if (d) { d.style.width = '16px'; d.style.height = '16px'; d.style.transform = 'translate(-8px,-8px)'; d.style.background = 'rgba(255,72,72,0.55)'; } }, true);
})();
`;

// ---------------------------------------------------------------- 环境
function build(): void {
  console.log("· 构建前端与预览宿主");
  const a = spawnSync("npm", ["run", "build:app"], { cwd: ROOT, shell: true, encoding: "utf-8" });
  if (a.status !== 0) throw new Error("build:app 失败\n" + (a.stdout ?? "") + (a.stderr ?? ""));
  const vite = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "vite.cmd" : "vite");
  for (const input of ["index.html", "sandbox.html"]) {
    const b = spawnSync(vite, ["build"], {
      cwd: join(ROOT, "host"),
      env: { ...process.env, INPUT: input },
      shell: true,
      encoding: "utf-8",
    });
    if (b.status !== 0) throw new Error(`host build (${input}) 失败\n` + (b.stdout ?? "") + (b.stderr ?? ""));
  }
}

async function waitFor(url: string, timeoutMs = 40000): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { await fetch(url, { headers: { accept: "text/event-stream" } }); return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`等待 ${url} 超时`);
}

function kill(child: ChildProcess | null): void {
  if (!child || child.killed) return;
  if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

// ---------------------------------------------------------------- 页面操作
const snap = (f: Frame) => f.evaluate(() => (window as any).__tcm?.snapshot() ?? null).catch(() => null);

/**
 * 只有「射线可拾取」才算能点：isVisible 只说明渲染可见，
 * 手背/腹部少数标记中心略在皮肤内侧——看得见但点不中。
 */
const screenOf = (f: Frame, code: string) =>
  f.evaluate((c: string) => {
    const t = (window as any).__tcm;
    if (!t?.isPickable?.(c)) return null;
    return t.screenOf(c) as { x: number; y: number } | null;
  }, code).catch(() => null);

async function findAppFrame(page: Page, timeoutMs = 90000): Promise<Frame> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    for (const f of page.frames()) {
      try {
        const t = await f.evaluate(() => document.body?.innerText ?? "");
        if (t.includes("穴位")) return f;
      } catch { /* about:blank */ }
    }
    await page.waitForTimeout(300);
  }
  throw new Error("App iframe 未出现");
}

/** 就绪 = 「加载中」消失 + 3D 有实例 + 连续 3 次稳定（别用 total 相同判，会提前返回） */
async function waitReady(frame: Frame, timeoutMs = 180000): Promise<void> {
  const t0 = Date.now();
  let stable = 0;
  while (Date.now() - t0 < timeoutMs) {
    const s = await snap(frame);
    const txt = await frame.evaluate(() => document.body.innerText).catch(() => "");
    if (s && s.total > 0 && !txt.includes("加载中")) {
      stable++;
      if (stable >= 3) { await frame.waitForTimeout(500); return; }
    } else stable = 0;
    await frame.waitForTimeout(350);
  }
}

/** 相机有惯性：不停稳就取坐标，点下去时穴位已经挪走了 */
async function waitCameraIdle(frame: Frame, timeoutMs = 1500): Promise<void> {
  const t0 = Date.now();
  let prev: number[] | null = null;
  const near = (a: number[], b: number[], tol = 0.004) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < tol);
  while (Date.now() - t0 < timeoutMs) {
    const s = await snap(frame);
    const cur = (s?.camera ?? null) as unknown as number[] | null;
    if (cur && prev && near(cur, prev)) return;
    prev = cur;
    await frame.waitForTimeout(90);
  }
}

async function click(page: Page, to: { x: number; y: number }) {
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.waitForTimeout(140);
  await page.mouse.down();
  await page.waitForTimeout(55);
  await page.mouse.up();
  await page.waitForTimeout(150);
}

/** 读元素几何：不用 locator.boundingBox（卡片在 rAF 跟随层，stable 检查会卡 30s） */
async function rectOf(frame: Frame, sel: string) {
  const el = frame.locator(sel).first();
  const b = await el.evaluate((e) => {
    (e as HTMLElement).scrollIntoView?.({ block: "center" });
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }).catch(() => null);
  return b && b.w > 0 ? b : null;
}

async function clickSel(page: Page, frame: Frame, sel: string) {
  const b = await rectOf(frame, sel);
  if (!b) throw new Error(`元素不可见：${sel}`);
  await click(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  return b;
}

async function rotate(page: Page, dx: number) {
  const cx = VIEW.width * 0.55;
  const cy = VIEW.height * 0.5;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(cx + (dx * i) / 12, cy);
    await page.waitForTimeout(18);
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
}

async function ensureVisible(page: Page, frame: Frame, code: string): Promise<{ x: number; y: number } | null> {
  await waitCameraIdle(frame);
  let p = await screenOf(frame, code);
  if (p) return p;
  for (let i = 0; i < 5; i++) {
    await rotate(page, 90);
    await waitCameraIdle(frame);
    p = await screenOf(frame, code);
    if (p) return p;
  }
  return null;
}

/** 已确认可点的机位下用这个：只取一次坐标、点一次 */
async function clickOnce(page: Page, frame: Frame, code: string): Promise<boolean> {
  // 取坐标 → 点 → 校验；不中就用新坐标再点一次（比转角度便宜得多）
  for (let t = 0; t < 2; t++) {
    const p = await screenOf(frame, code);
    if (!p) return false;
    await click(page, p);
    await page.waitForTimeout(600);
    if (await frame.locator(`[data-callout="${code}"]`).count()) return true;
  }
  return false;
}

/** 兜底：转角度找可点位置，最多试 2 轮 */
async function clickPoint(page: Page, frame: Frame, code: string): Promise<boolean> {
  if (await clickOnce(page, frame, code)) return true;
  for (let k = 0; k < 2; k++) {
    const p = await ensureVisible(page, frame, code);
    if (!p) return false;
    await click(page, p);
    await page.waitForTimeout(750);
    if (await frame.locator(`[data-callout="${code}"]`).count()) return true;
  }
  return false;
}

/** 切机位（比拖拽可控；右侧机位下合谷才朝前） */
async function view(page: Page, frame: Frame, v: "front" | "back" | "left" | "right") {
  await clickSel(page, frame, `[data-view="${v}"]`);
  await waitCameraIdle(frame);
  await page.waitForTimeout(200);
}

// ---------------------------------------------------------------- 段落定义
type Clip = { id: string; title: string; width: 800 | 600; fn: (page: Page, frame: Frame) => Promise<void> };
const clips: Clip[] = [];
const clip = (id: string, title: string, width: 800 | 600, fn: Clip["fn"]) => clips.push({ id, title, width, fn });

// ---- 1. 主交互：转到侧面 → 点合谷 → 卡浮出 → 展开 → 卡片跟随 ----
clip("01-main", "主交互演示", 800, async (page, frame) => {
  await page.waitForTimeout(400);
  await view(page, frame, "right");
  if (!(await clickPoint(page, frame, "LI4"))) throw new Error("合谷 LI4 点不中");
  await page.waitForTimeout(450);
  await clickSel(page, frame, '[data-callout="LI4"] button:text-is("详情")');
  await page.waitForTimeout(450);
  await rotate(page, 85);
  await page.waitForTimeout(350);
  const mode = await frame.locator('[data-callout="LI4"]').getAttribute("data-callout-mode").catch(() => null);
  if (mode !== "expanded") throw new Error(`GIF1 结束态不是展开卡（mode=${mode}）`);
});

// ---- 2. 古籍联动：合谷 → 典籍 → 点原文「太冲」→ 3D 跟着亮 ----
clip("02-book", "古籍联动", 800, async (page, frame) => {
  await view(page, frame, "right");
  if (!(await clickPoint(page, frame, "LI4"))) throw new Error("合谷 LI4 点不中");
  await page.waitForTimeout(700);
  await clickSel(page, frame, '[data-bar="book"]');
  await page.waitForTimeout(1300);
  const link = frame.locator('[data-book-drawer] .point-link[data-code="LR3"]').first();
  const anyLink = frame.locator("[data-book-drawer] .point-link").first();
  const sel = (await link.count()) ? '[data-book-drawer] .point-link[data-code="LR3"]' : "[data-book-drawer] .point-link";
  if (await anyLink.count()) {
    const b = await rectOf(frame, sel);
    if (b) await click(page, { x: b.x + Math.min(12, b.w / 2), y: b.y + b.h / 2 });
  }
  await page.waitForTimeout(1200);
});

// ---- 3. 点穴认穴：足三里 → 卡 → 转背面 → 转回 → 详情 ----
clip("03-point", "点穴认穴", 600, async (page, frame) => {
  if (!(await clickPoint(page, frame, "ST36"))) throw new Error("足三里 ST36 点不中");
  await page.waitForTimeout(800);
  await view(page, frame, "back");
  await page.waitForTimeout(600);
  await view(page, frame, "front");
  await page.waitForTimeout(500);
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("详情")');
  await page.waitForTimeout(900);
});

// ---- 4. AI 对话：问足三里为什么治胃 → 足三里+中脘同时亮 ----
clip("04-ask", "AI 对话驱动", 800, async (page, frame) => {
  await clickSel(page, frame, '[data-bar="ask"]');
  await page.waitForTimeout(700);
  const input = frame.locator("[data-dialog-input]").first();
  await input.click();
  await page.keyboard.type("足三里为什么能治胃病？", { delay: 45 });
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  await page.evaluate(() => (window as any).__host.callTool("answer_question", {
    question: "足三里为什么能治胃病？",
    answer: "足三里是足阳明胃经的合穴，也是胃之下合穴。「合治内腑」，腑病取之下合穴。配中脘是经典组合：中脘为胃之募穴，俞募相配，一升一降。",
    points: ["ST36", "CV12"],
    meridians: ["ST"],
  }));
  await page.waitForTimeout(1200);
  const b = await rectOf(frame, "[data-ai-point]");
  if (b) {
    await click(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    await page.waitForTimeout(900);
  }
  await page.waitForTimeout(400);
});

// ---- 5. 经络展示：胃经整条亮 → 经络卡 → 循行走一遍 ----
clip("05-meridian", "经络展示", 600, async (page, frame) => {
  await page.evaluate(() => (window as any).__host.callTool("trace_meridian", { meridian_id: "ST" }));
  await page.waitForTimeout(1200);
  await clickSel(page, frame, "[data-trace-toggle]");
  await page.waitForTimeout(2600);
});

// ---- 6. 配穴展示：足三里关系 tab → 整方点亮 ----
clip("06-combo", "配穴展示", 800, async (page, frame) => {
  if (!(await clickPoint(page, frame, "ST36"))) throw new Error("足三里 ST36 点不中");
  await page.waitForTimeout(700);
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("详情")');
  await page.waitForTimeout(500);
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("关系")');
  await page.waitForTimeout(700);
  const b = await rectOf(frame, "[data-highlight-combo]");
  if (b) {
    await click(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    await page.waitForTimeout(1100);
  }
});

// ---- 7. 从病找穴：问胃病 → 批量点亮 → 逐个看 ----
clip("07-disease", "从病找穴", 800, async (page, frame) => {
  await clickSel(page, frame, '[data-bar="ask"]');
  await page.waitForTimeout(600);
  const input = frame.locator("[data-dialog-input]").first();
  await input.click();
  await page.keyboard.type("胃病取什么穴？", { delay: 45 });
  await page.waitForTimeout(250);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  await page.evaluate(() => (window as any).__host.callTool("answer_question", {
    question: "胃病取什么穴？",
    answer: "主穴取中脘（胃募）、足三里（胃之下合）、内关（和胃降逆）。脾胃虚寒加公孙，胃痛急性发作加梁丘。这是《循证针灸临床实践指南·功能性消化不良/慢性胃炎》的毫针方案。",
    points: ["CV12", "ST36", "PC6", "SP4", "ST34"],
    meridians: ["ST"],
  }));
  await page.waitForTimeout(1400);
  const b = await rectOf(frame, '[data-ai-point="CV12"]');
  if (b) {
    await click(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    await page.waitForTimeout(900);
  }
  await page.waitForTimeout(300);
});

// ---- 8. 古籍阅读与 AI 注释：足三里条 → 选字 → 注释 → 点上巨虚 ----
clip("08-read", "古籍阅读与 AI 注释", 800, async (page, frame) => {
  if (!(await clickPoint(page, frame, "ST36"))) throw new Error("足三里 ST36 点不中");
  await page.waitForTimeout(700);
  // tab 只在展开卡里才有
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("详情")');
  await page.waitForTimeout(400);
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("古籍")');
  await page.waitForTimeout(400);
  const ob = await rectOf(frame, '[data-open-book="针灸大成"]');
  if (ob) await click(page, { x: ob.x + ob.w / 2, y: ob.y + ob.h / 2 });
  await page.waitForTimeout(1400);
  // 选中正文一段（真实 Range，视觉上与用户拖选一致）
  await frame.evaluate(() => {
    const root = document.querySelector("[data-book-drawer] .md");
    const p = root?.querySelector("p");
    if (!p || !p.firstChild) return;
    const len = Math.min(18, p.firstChild.textContent?.length ?? 0);
    const r = document.createRange();
    r.setStart(p.firstChild, 0);
    r.setEnd(p.firstChild, len);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
  });
  await page.waitForTimeout(500);
  const ab = await rectOf(frame, '[data-book-drawer] button:has-text("注释")');
  if (ab) {
    await click(page, { x: ab.x + ab.w / 2, y: ab.y + ab.h / 2 });
    await page.waitForTimeout(500);
  }
  await page.evaluate(() => (window as any).__host.callTool("write_analysis_cards", {
    analysis_type: "annotation",
    cards: [{ title: "注释", content: "「胃中寒」指脾胃虚寒、中阳不足而胃脘冷痛；「心腹胀满」是脘腹痞满胀痛，属寒凝气滞。足三里为胃之下合穴，温针灸此穴可温中散寒。" }],
  }));
  await page.waitForTimeout(1200);
  const sb = await rectOf(frame, '[data-book-drawer] .point-link[data-code="ST37"]');
  if (sb) {
    await click(page, { x: sb.x + Math.min(12, sb.w / 2), y: sb.y + sb.h / 2 });
    await page.waitForTimeout(1200);
  }
});

// ---- 9. 自测：出题 → 点对 → 下一题，连对 3 题 ----
clip("09-quiz", "自测模式", 600, async (page, frame) => {
  await clickSel(page, frame, '[data-bar="quiz"]');
  await page.waitForTimeout(1300);
  for (let round = 0; round < 3; round++) {
    const target = await frame.locator("[data-quiz-target]").getAttribute("data-quiz-target").catch(() => null);
    if (!target) break;
    const pos = await ensureVisible(page, frame, target);
    if (pos) {
      await click(page, pos);
      await page.waitForTimeout(700);
    }
    if (round < 2) {
      const b = await rectOf(frame, 'button:text-is("下一题")');
      if (b) await click(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
      await page.waitForTimeout(1100);
    }
  }
  await page.waitForTimeout(400);
});

// ---------------------------------------------------------------- 合成 GIF
function toGif(dir: string, times: number[], outGif: string, width: number): void {
  const files = readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
  if (!files.length) throw new Error("没有录到任何帧");
  const list = join(dir, "list.txt");
  const lines: string[] = [];
  const pathOf = (f: string) => join(dir, f).replace(/\\/g, "/");
  // 按需重绘 + screencast 的组合下，帧间隔反映的是「推帧+ack 往返」而不是真实动作时长，
  // 直接照搬会让 GIF 忽长忽短（25s 或 3s）。做法：先把异常长的间隔压到中位数的 3 倍，
  // 再整体缩放到 8–15s 的目标时长——节奏比例保留，总时长可控。
  const fs2 = files.slice(1);           // 首帧是「就绪那一刻」，直接丢掉
  const ts2 = times.slice(1);
  const deltas = fs2.map((_, i) => {
    const next = ts2[i + 1] ?? ts2[i] + 120;
    return Math.max(0.04, (next - ts2[i]) / 1000);
  });
  const sorted = [...deltas].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0.5;
  const capped = deltas.map((d) => Math.min(d, median * 3));
  const total = capped.reduce((a, b) => a + b, 0);
  const target = Math.min(15, Math.max(8, total));
  const scale = target / total;
  for (let i = 0; i < fs2.length; i++) {
    lines.push(`file '${pathOf(fs2[i])}'`, `duration ${(capped[i] * scale).toFixed(3)}`);
  }
  lines.push(`file '${pathOf(fs2[fs2.length - 1])}'`);
  writeFileSync(list, lines.join("\n"), "utf-8");
  const vf = [
    "fps=8",
    `scale=${width}:-1:flags=lanczos`,
    "split[s0][s1]",
    "[s0]palettegen=max_colors=128:stats_mode=diff[p]",
    "[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle",
  ].join(",");
  const r = spawnSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", list, "-vf", vf, "-loop", "0", outGif],
    { encoding: "utf-8", shell: true, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error("ffmpeg 失败：" + (r.stderr ?? "").split("\n").slice(-6).join("\n"));
}

const gifSize = (p: string) => (statSync(p).size / 1024 / 1024).toFixed(2) + "MB";

// ---------------------------------------------------------------- main
async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  rmSync(RAW_DIR, { recursive: true, force: true });
  mkdirSync(RAW_DIR, { recursive: true });

  if (!NO_BUILD) build();

  console.log("· 启动 MCP 服务端");
  const server = spawn(
    join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx"),
    ["server/main.ts"],
    { cwd: ROOT, env: { ...process.env, PORT: String(MCP_PORT) }, stdio: "ignore", shell: process.platform === "win32" },
  );
  let host: ChildProcess | null = null;
  let browser: Browser | null = null;
  const done: Array<{ id: string; size: string; secs: string; frames: number }> = [];
  const failed: Array<{ id: string; err: string }> = [];

  try {
    await waitFor(`http://localhost:${MCP_PORT}/mcp`);
    console.log(`· 启动预览宿主 :${HOST_PORT}`);
    host = spawn(
      join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx"),
      ["serve.ts"],
      {
        cwd: join(ROOT, "host"),
        env: {
          ...process.env,
          HOST_PORT: String(HOST_PORT),
          SANDBOX_PORT: String(SANDBOX_PORT),
          SERVERS: JSON.stringify([`http://localhost:${MCP_PORT}/mcp`]),
        },
        stdio: "ignore",
        shell: process.platform === "win32",
      },
    );
    await waitFor(HOST_URL);

    browser = await chromium.launch();
    const todo = clips.filter((c) => {
      if (!ONLY) return true;
      const n = c.id.split("-")[0];
      return ONLY.has(n) || ONLY.has(n.replace(/^0+/, ""));
    });

    for (const c of todo) {
      console.log(`\n▶ [${c.id}] ${c.title}`);
      const ctx = await browser.newContext({ viewport: VIEW });
      if (!NO_CURSOR) await ctx.addInitScript(CURSOR_SCRIPT);
      const page = await ctx.newPage();
      const framesDir = join(RAW_DIR, c.id);
      mkdirSync(framesDir, { recursive: true });
      try {
        await page.goto(HOST_URL, { waitUntil: "domcontentloaded" });
        const frame = await findAppFrame(page);
        await frame.waitForSelector("canvas", { timeout: 40000 });
        await waitReady(frame);
        await page.waitForTimeout(400);

        // 就绪后才开始收帧：GIF 第一帧就是可用界面，没有加载画面
        const cdp = await page.context().newCDPSession(page);
        let idx = 0;
        const times: number[] = [];
        let recording = true;
        cdp.on("Page.screencastFrame", (f: any) => {
          if (!recording) return;
          try {
            writeFileSync(join(framesDir, `f${String(idx).padStart(4, "0")}.jpg`), Buffer.from(f.data, "base64"));
            times.push(f.metadata.timestamp * 1000);
            idx++;
          } catch { /* 写盘失败就跳过该帧 */ }
          cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
        });
        await cdp.send("Page.startScreencast", {
          format: "jpeg", quality: 72, maxWidth: 960, maxHeight: 600, everyNthFrame: 1,
        });
        try {
          await c.fn(page, frame);
          await page.waitForTimeout(200);
        } finally {
          recording = false;
          await cdp.send("Page.stopScreencast").catch(() => {});
          await cdp.detach().catch(() => {});
        }

        const gif = join(OUT_DIR, `${c.id}.gif`);
        toGif(framesDir, times, gif, c.width);
        const secs = times.length > 1 ? ((times[times.length - 1] - times[0]) / 1000).toFixed(1) : "0";
        done.push({ id: c.id, size: gifSize(gif), secs, frames: times.length });
        console.log(`  ✓ ${c.width}px · ${gifSize(gif)} · ${secs}s · ${times.length} 帧`);
      } catch (e: any) {
        failed.push({ id: c.id, err: e?.message ?? String(e) });
        console.log(`  ✗ ${e?.message ?? e}`);
      } finally {
        await page.close().catch(() => {});
        await ctx.close().catch(() => {});
      }
    }
  } finally {
    await browser?.close().catch(() => {});
    kill(host);
    kill(server);
  }

  console.log("\n=== 录制结果 ===");
  for (const d of done) console.log(`  ✓ ${d.id}.gif  ${d.size}  ${d.secs}s  ${d.frames} 帧`);
  for (const f of failed) console.log(`  ✗ ${f.id}  ${f.err}`);
  console.log("\n未录制（功能不存在或环境不可得）：");
  console.log("  · 10-tools（六工具：针/灸/砭石/指压/刮痧/火罐）— 界面无工具选择器，tool 恒为 none");
  console.log("  · 11-host（Claude Desktop 场景）— 本机无该宿主；预览宿主无工具面板，无法演示「调用工具→3D 出现」");
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
