/// <reference lib="dom" />
/**
 * record-readme-gifs.ts — 按 README 的段落要求录制演示 GIF
 *
 * 流程：起真实 MCP 服务端 + 预览宿主 → Playwright 操作界面 → CDP screencast 收帧
 *       → ffmpeg 用 concat（带真实帧间隔）合成 GIF。
 *
 * 为什么不用 recordVideo：Playwright 的 webm 时间轴会被压缩（实测 121s 墙钟只录出 67s），
 * 按墙钟裁剪必然算错；为什么不用 page.screenshot：headless 软渲染下约 1s/帧，
 * 会把 10s 操作拉成 50s 慢动作。CDP screencast 由浏览器主动推帧，开销低、时间戳可信。
 *
 * 2026-11-27 画质与帧率返工（此前 9 段 GIF 只有 1.2–1.6fps、800px、一片糊）：
 *   - 根因不是编码参数，而是**默认 headless 走 SwiftShader 软件合成**：推帧 1.7fps、
 *     中位间隔 581ms。加 `--use-angle=d3d11` 等参数后同为 headless 却到 47fps（21ms）。
 *     实测 rAF 一直是 60fps，说明渲染管线没问题，卡在合成/回读。
 *   - 采集不再降采样：viewport 1440×900 + deviceScaleFactor 2（设备像素 2880×1800），
 *     screencast maxWidth 2160 收 1.5× 超采样，输出 1200/960 宽（约为 CSS 的 0.83×）。
 *   - JPEG quality 72 → 90；调色板 128 → 256，stats_mode=diff → full。
 *   - **删掉时间轴整体缩放**：旧代码把 23.2s 压成 15s，等于「1.5fps 还加速 1.5×」。
 *     现在按真实时长出，靠缩短每段动作和快进「模型加载」这一段控制体积。
 *
 * 关键取舍：
 *   - 界面上的「AI 回复」：单 App 段通过 __host.callTool 注入；对话段走 demo.html
 *     演示宿主（有对话栏、能看到工具调用），台词来自 host/src/demo-script.ts。
 *   - 所有点击都是真实鼠标事件；穴位坐标取 window.__tcm.screenOf()（且要求 isPickable）。
 *   - 录不出来的段落（六工具）在末尾汇总明确列出，不伪造。
 *
 * Usage:
 *   npx tsx scripts/record-readme-gifs.ts                 # 全部
 *   npx tsx scripts/record-readme-gifs.ts --only 0,1,4    # 只录指定段
 *   npx tsx scripts/record-readme-gifs.ts --no-build      # 跳过构建
 *   npx tsx scripts/record-readme-gifs.ts --no-cursor     # 不画演示光标
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync, statSync, readdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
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
const DEMO_URL = `http://localhost:${HOST_PORT}/demo.html`;
const VIEW = { width: 1440, height: 900 };

/**
 * 默认 headless 用 SwiftShader 软件合成，推帧只有 1.7fps（实测中位间隔 581ms）。
 * 这四个参数让它走 D3D11 硬件合成，同机实测 47fps（21ms）。这不是「调优」，是修 bug。
 */
const GPU_ARGS = [
  "--use-angle=d3d11",
  "--ignore-gpu-blocklist",
  "--enable-gpu-rasterization",
  "--enable-zero-copy",
];

/** 采集：2880×1800 设备像素 → 收 2160×1350（1.5× 超采样），供后续缩到 1200/960 */
const CAPTURE = { maxWidth: 2160, maxHeight: 1350, quality: 90, dsf: 2 };
const GIF_FPS = 10;
/** 一次静止最多停这么久。动作段（帧间隔 < 该值）不受影响，保证「动的那部分是真速度」 */
const MAX_HOLD = 0.9;

/**
 * 演示遮挡贴图（小黄鸭短裤）。
 *
 * 首选 duck-sprite.png：从宣传片成片 outputs/小铜人漫游身体/final/full_v5.mp4 里抠出来的
 * 那一张。build_v5.py 用 live(..., "assets/duck/front_clean.png", rect) 把它贴在裆部，
 * 但原始 PNG 从未入库，只能从成片反推（scripts/extract-duck-sprite.py）。
 * 用同一张图，README 的 GIF 和宣传片的观感才一致。
 *
 * 回退 duck-shorts.png：scripts/gen-duck-shorts.ts 手绘的 SVG 版（带鸭脸徽章），
 * 成片不在仓库里时也能录。
 */
const DUCK_PNG = (() => {
  const shot = join(ROOT, "media", "assets", "duck-sprite.png");
  return existsSync(shot) ? shot : join(ROOT, "media", "assets", "duck-shorts.png");
})();

/** PNG 尺寸直接读 IHDR（宽高在 16..24 字节），不为了一张图引图像库 */
function pngSize(p: string): { w: number; h: number } {
  const b = readFileSync(p);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/**
 * 把「小黄鸭短裤」贴在骨盆位置（录制专用注入层，不进产品代码）。
 *
 * 定位不写死像素：GIF 里镜头会转、会切机位、会拉近，固定坐标必然错位。这里用 3D 自己
 * 的投影接口 __tcm.screenOfSide()：
 *   · 位置：CV2 曲骨（骨盆下沿中点）→ CV4 关元（脐下三寸），取中点
 *   · 尺寸：曲骨→关元 = 3 寸，实测屏幕约 31px（人体身高约 750px）。短裤要盖住约 34cm 的
 *     胯宽 = 13.6 寸 ≈ 4.4 × 这段距离；高度按贴图自身比例（不拉伸）
 *   · 全部基于「同一张屏幕上的投影」，所以镜位/远近变化时自动跟着缩放
 * 层叠：插进 3D 容器内、canvas 之后，所以压住人体、不压卡片/名牌。
 */
function duckScript(): string {
  if (!existsSync(DUCK_PNG)) throw new Error(`缺少遮挡贴图：${DUCK_PNG}（先跑 scripts/extract-duck-sprite.py 或 npx tsx scripts/gen-duck-shorts.ts）`);
  const b64 = readFileSync(DUCK_PNG).toString("base64");
  const { w: spriteW, h: spriteH } = pngSize(DUCK_PNG);
  const ratio = +(spriteH / spriteW).toFixed(4);
  return `(() => {
  if (window.__rec_duck_init) return;
  window.__rec_duck_init = 1;
  const SRC = 'data:image/png;base64,${b64}';
  const RATIO = ${ratio};   // 贴图高/宽，按原比例缩放，不拉伸
  const ID = '__rec_duck';
  let el = null;
  let last = null;
  // 模型还在加载时（画面上是「加载中... N%」）贴在中间是多余的。
  // 但不是等 100%：皮肤网格到 ~85% 就已经在画面上成型了，此时就该遮，否则
  // 会出现「人体已经站在那、短裤还没穿」的 1 秒多空档（实测差 1.2s）。
  // textContent 比 innerText 便宜（不触发重排），300ms 读一次足够。
  let loading = true;
  let loadingAt = 0;
  const isLoading = () => {
    if (Date.now() - loadingAt < 300) return loading;
    loadingAt = Date.now();
    const m = /加载中[^0-9]*(\\d+)%/.exec(document.body.textContent || '');
    loading = !!m && Number(m[1]) < 45;
    return loading;
  };
  const pick = (t, code) => {
    for (const s of [1, -1, 0]) {
      const p = t.screenOfSide(code, s);
      if (p && isFinite(p.x) && isFinite(p.y)) return p;
    }
    return null;
  };
  const tick = () => {
    const t = window.__tcm;
    if (!t || typeof t.screenOfSide !== 'function') return;
    const canvas = document.querySelector('canvas');
    const host = canvas && canvas.parentElement;
    if (!host) return;
    // 3D 组件重挂载（如切视角/开抽屉）会把我们的节点一起丢掉——节点还在内存里但已脱离文档，
    // 继续写 style 是写到一个看不见的元素上。发现失联就重建。
    if (el && !el.isConnected) { el = null; last = null; }
    const a = pick(t, 'CV2');   // 曲骨
    const b = pick(t, 'CV4');   // 关元
    // 穴位表还没建好（demo 段模型先出画面、穴位投影要晚约 1.2s 才可用）。
    // 这段时间人体已经在画面上裸着，所以在「模型已加载完」之后先用默认机位的
    // 比例兜底：正视图实测中心在 0.549H、宽度 0.153H（1440×900 下 138px）。
    const estimating = !a || !b;
    if (estimating && isLoading()) { if (el) el.style.display = 'none'; return; }
    if (!el) {
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      el = document.createElement('img');
      el.id = ID; el.src = SRC; el.alt = '';
      el.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:0;transform-origin:50% 50%;';
      host.appendChild(el);
    } else if (el.parentElement !== host) {
      host.appendChild(el);
    }
    const r = host.getBoundingClientRect();
    const dx = estimating ? 0 : b.x - a.x, dy = estimating ? 0 : b.y - a.y;
    const d = estimating ? 0 : Math.hypot(dx, dy);
    if (!estimating && d < 2) return;
    // 背面不遮：镜头绕到身后（cam.z 为负）就别贴了，那里只有臀部，贴一张正面短裤反而穿帮。
    // 侧视（cam.z≈0）仍算正面——侧面照样看得见裆部。
    const cam = t.snapshot().camera;
    const facing = cam[2] / (Math.hypot(cam[0], cam[2]) || 1);
    if (!estimating && facing < -0.25) {
      if (el) el.style.display = 'none';
      last = null;
      window.__duckBox = { x: NaN, y: NaN, w: 0, h: 0, canvasW: r.width, canvasH: r.height, d: d, at: Date.now(), visible: false, side: 'back', facing: +facing.toFixed(2), cam: cam, estimated: estimating };
      return;
    }
    let w, h, cx, cy;
    if (estimating) {
      w = r.height * 0.153; h = w * RATIO;
      cx = r.width * 0.5; cy = r.height * 0.549;
    } else {
      w = d * 4.4;
      h = w * RATIO;
      // 位置不用「曲骨-关元中点」：那样下沿只到会阴上方，大腿根会露一条。
      // 改成以关元（脐下三寸，腰线）为锚，沿「关元→曲骨」方向下移 0.4h，
      // 于是上沿在关元上方约 0.1h、下沿到曲骨下方约 0.3h（实测盖住会阴 CV1 与
      // 大转子 GB30 那一条线）。
      const ux = (a.x - b.x) / d, uy = (a.y - b.y) / d;
      cx = b.x + ux * 0.4 * h - r.left;
      cy = b.y + uy * 0.4 * h - r.top;
    }
    // 只有「整张短裤都出了画面」才不贴。按中心点判会漏：
    // 08-read 结尾骨盆中心在画布上沿外 7px，但下沿还在画面内 220px 处——
    // 那时按中心判就整条隐藏了，等于没遮。改成「bbox 与画布是否相交」。
    const hw = w / 2, hh = h / 2;
    const off = cx + hw < 0 || cx - hw > r.width || cy + hh < 0 || cy - hh > r.height;
    if (off) {
      if (el) el.style.display = 'none';
      last = null;
      window.__duckBox = { x: cx, y: cy, w: w, h: h, canvasW: r.width, canvasH: r.height, d: d, at: Date.now(), visible: false };
      return;
    }
    // 状态每 tick 都刷新（自检靠 at 判断「还活着」）
    window.__duckBox = { x: cx, y: cy, w: w, h: h, canvasW: r.width, canvasH: r.height, d: d, at: Date.now(), visible: true, facing: +facing.toFixed(2), cam: cam, estimated: estimating };
    // 但相机静止时不要每 100ms 重排一次：位移/缩放没变就不写样式（写样式会拖慢 3D 的 rAF）
    if (last && Math.abs(last.x - cx) < 0.6 && Math.abs(last.y - cy) < 0.6 && Math.abs(last.w - w) < 0.6) return;
    last = { x: cx, y: cy, w: w };
    el.style.display = 'block';
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    el.style.transform = 'translate(' + (cx - w / 2) + 'px,' + (cy - h / 2) + 'px)';
  };
  setInterval(tick, 100);
})();`;
}

const argv = process.argv.slice(2);
const NO_BUILD = argv.includes("--no-build");
const NO_CURSOR = argv.includes("--no-cursor");
/** 调试时才关：遮挡层是给平台审核用的，公开素材默认全开 */
const NO_DUCK = argv.includes("--no-duck");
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
  for (const input of ["index.html", "sandbox.html", "demo.html"]) {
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
        // 只认「穴位」会把宿主页也算进来（demo 页脚就有「穴位与古籍内容…」那句话），
        // 「自测」只在 App 底栏出现，用它把宿主页排除掉
        if (t.includes("穴位") && t.includes("自测")) return f;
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
type Clip = {
  id: string;
  title: string;
  /** 输出宽度：1200 = 单 App 全屏段；960 = 竖构图段 */
  width: 1200 | 960;
  /** app = 单 App 预览宿主（聚焦某功能）；demo = 对话演示宿主（能看到 AI 调工具） */
  host?: "app" | "demo";
  /**
   * 单次静止的停留上限（秒），默认 MAX_HOLD(0.9)。
   * 只影响「这一帧画面要显示多久」，不新增帧，所以不涨体积。
   * 用于需要读字的段落（卡片内容、tab 正文）。
   */
  maxHold?: number;
  /** 返回需要快进的区间（通常只有「模型加载」） */
  fn: (page: Page, frame: Frame) => Promise<FastRange[] | void>;
};
const clips: Clip[] = [];
const clip = (
  id: string, title: string, width: Clip["width"],
  fn: Clip["fn"], host: Clip["host"] = "app", maxHold?: number,
) => clips.push({ id, title, width, host, maxHold, fn });

/** 在演示宿主里真实打字提问（不是 fill，观众要看到字符一个个落下去） */
async function askDemo(page: Page, q: string) {
  await page.click("[data-demo-input]");
  await page.keyboard.type(q, { delay: 38 });
  await page.waitForTimeout(180);
  await page.keyboard.press("Enter");
}

/** 等演示宿主的这一轮脚本跑完（AI 说完 + 工具调完） */
async function waitDemoIdle(page: Page) {
  await page.waitForFunction(() => {
    const d = (window as any).__demo;
    return !!d && !d.busy();
  }, { timeout: 90000 });
}

/**
 * 点 App 面板里的东西：App 在右栏 iframe 里，frame 内的坐标是相对 iframe 的，
 * 而鼠标事件要的是宿主页视口坐标，必须加上 iframe 的偏移。
 */
async function clickInApp(page: Page, pos: { x: number; y: number }) {
  const box = await page.locator("iframe.mcp-app-frame").boundingBox();
  if (!box) throw new Error("App iframe 不在页面里");
  await click(page, { x: box.x + pos.x, y: box.y + pos.y });
}

/** 点 App 面板里的某个选择器（同样要补 iframe 偏移） */
async function clickSelInApp(page: Page, frame: Frame, sel: string) {
  const b = await rectOf(frame, sel);
  if (!b) throw new Error(`元素不可见：${sel}`);
  await clickInApp(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  return b;
}

// ---- 0. AI 联动：提问 → AI 调 open_acupuncture_app → App 出现在对话里 → 按用户要求点亮 ----
// README 开篇那句「你提问，AI 点亮穴位」此前没有任何影像证据：旧宿主是单 App 渲染器，
// 进页面就自动开 App，9 段全都从「App 已经开着」开始。这一段走 demo.html 补上。
clip("00-agent", "AI 打开 App 并按用户要求点亮穴位", 1200, async (page) => {
  const t0 = Date.now();
  const fast: FastRange[] = [];
  await page.waitForTimeout(320);
  await askDemo(page, "打开针灸模型，我想看看合谷在哪");
  const mountAt = Date.now() - t0;

  await page.waitForFunction(() => (window as any).__demo?.mounted(), { timeout: 40000 });
  const frame = await findAppFrame(page);
  await frame.waitForSelector("canvas", { timeout: 60000 });
  await waitReady(frame);
  // 模型加载是静止等待，5–6s 的「加载中」按 0.22× 快进（不是裁剪，时间轴明写在 list.txt 里）
  fast.push({ from: mountAt, to: Date.now() - t0, factor: 0.22 });

  // 快照里 selected = highlightedPoints（points_selected 走的那条），aiSelected 只给 answer_question 的粉色层
  const state = await snap(frame);
  if (!(state as any)?.selected?.includes("LI4")) {
    throw new Error(`open_acupuncture_app 没点亮合谷（selected=${JSON.stringify((state as any)?.selected)}）`);
  }
  // AI 点亮后，用户自己转到手背、点开那个点看详情
  // （initial_points 只画高亮，卡片要用户点出来；LI4 只在右侧机位可拾取）
  await clickSelInApp(page, frame, '[data-view="right"]');
  await waitCameraIdle(frame);
  const marker = await screenOf(frame, "LI4");
  if (!marker) throw new Error("合谷标记不可拾取");
  await clickInApp(page, marker);
  await page.waitForTimeout(900);
  if (!(await frame.locator('[data-callout="LI4"]').count())) throw new Error("点合谷没弹出标注卡");

  // 第二问：用户真的打字（脚本不再自动推进下一轮）
  await waitDemoIdle(page);
  await askDemo(page, "合谷为什么能治头痛？");
  await waitDemoIdle(page);
  const afterAnswer = await snap(frame);
  if (!(afterAnswer as any)?.aiSelected?.length) throw new Error("answer_question 没点亮穴位");
  await page.waitForTimeout(700);
  return fast;
}, "demo");

// ---- 1. 主交互：转到侧面 → 点合谷 → 卡浮出 → 展开 → 卡片跟随 ----
clip("01-main", "主交互演示", 1200, async (page, frame) => {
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
clip("02-book", "古籍联动", 1200, async (page, frame) => {
  await view(page, frame, "right");
  if (!(await clickPoint(page, frame, "LI4"))) throw new Error("合谷 LI4 点不中");
  await page.waitForTimeout(700);
  await clickSel(page, frame, '[data-bar="book"]');
  await page.waitForTimeout(1300);
  // 抽屉渲染的是整卷，穴名链接是「卷内所有能匹配到的穴名」。
  // 合谷条本身没有别的穴名（只说「詳見三陰交下」，而三陰交在本卷里没有链接），
  // 所以取卷内真实存在的「委中」——原 README 写的「太冲」在这部书里根本不存在。
  const link = frame.locator('[data-book-drawer] .point-link[data-code="BL40"]').first();
  const anyLink = frame.locator("[data-book-drawer] .point-link").first();
  const sel = '[data-book-drawer] .point-link[data-code="BL40"]';
  if (!(await anyLink.count())) throw new Error("古籍抽屉里没有穴名链接");
  const b = await rectOf(frame, sel);
  if (!b) throw new Error("穴名链接不可见");
  await click(page, { x: b.x + Math.min(12, b.w / 2), y: b.y + b.h / 2 });
  await page.waitForTimeout(1200);
  const st = await snap(frame);
  if (!(st as any)?.selected?.includes("BL40")) {
    throw new Error(`点「委中」后 3D 没跟着亮（selected=${JSON.stringify((st as any)?.selected)}）`);
  }
});

/**
 * 卡片当前激活的 tab：tab 按钮没有 data 属性，只能按样式判断。
 * 激活态：文字色 seal(#8b2500 → rgb(139, 37, 0)) + 底边 gold(#b8860b) 实线；
 * 非激活态文字是 #6b5c44、底边 transparent。两个条件一起用，避免别的按钮误匹配。
 */
async function activeTabOf(frame: Frame, code: string): Promise<string | null> {
  return frame.evaluate((c: string) => {
    const card = document.querySelector(`[data-callout="${c}"]`);
    if (!card) return null;
    const names = new Set(["详情", "主治", "古籍", "关系"]);
    const btns = [...card.querySelectorAll("button")].filter((b) => names.has((b.textContent ?? "").trim()));
    const a = btns.find((b) => {
      const s = getComputedStyle(b);
      return s.color === "rgb(139, 37, 0)" && s.borderBottomStyle === "solid" && s.borderBottomWidth === "2px";
    });
    return a ? (a.textContent ?? "").trim() : null;
  }, code).catch(() => null);
}

// ---- 3. 点穴认穴：足三里 → 卡浮出 → 展开 → 四个 tab 逐个切 ----
// README 的「01 · 找到它」讲的就是「点开卡片，归经/穴类/主治/古籍/配穴都在里面」，
// 旧版只录到展开就停了，观众看不到卡片里到底有什么。现在把 basic → 主治 → 古籍 → 关系
// 四个 tab 的真实切换都录进去，每个 tab 都断言「激活态 + 内容关键字」，不是只点不验。
clip("03-point", "点穴认穴与卡片四 tab", 1200, async (page, frame) => {
  if (!(await clickPoint(page, frame, "ST36"))) throw new Error("足三里 ST36 点不中");
  await page.waitForTimeout(800);

  // 遮挡层自检：没贴上去就说明整段素材不能发（露点风险），直接失败
  const duck = await frame.evaluate(() => (window as any).__duckBox ?? null).catch(() => null);
  if (!duck) throw new Error("小黄鸭短裤遮挡层没生效（__duckBox 为空）");
  console.log(`  · 遮挡 ${duck.w.toFixed(0)}×${duck.h.toFixed(0)} @ ${duck.x.toFixed(0)},${duck.y.toFixed(0)} · canvas ${duck.canvasW}×${duck.canvasH}`);
  // 卡片是跟着穴位走的浮层：转一下再转回来，让观众看到它不是钉在屏幕上的固定窗口
  // （转到背面时遮挡层会自行隐藏——那里没有需要遮的部位）
  await view(page, frame, "back");
  await page.waitForTimeout(500);
  await view(page, frame, "front");
  await page.waitForTimeout(500);

  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("详情")');
  await page.waitForTimeout(900);
  const m = await frame.locator('[data-callout="ST36"]').getAttribute("data-callout-mode").catch(() => null);
  if (m !== "expanded") throw new Error(`03 展开卡失败（mode=${m}）`);

  const cardText = () => frame.evaluate(() => document.querySelector('[data-callout="ST36"]')?.textContent ?? "");
  const assertTab = async (label: string, mustHave: string[], mustNot: string[] = []) => {
    const at = await activeTabOf(frame, "ST36");
    if (at !== label) throw new Error(`点「${label}」后卡片停在「${at}」`);
    const t = await cardText();
    for (const k of mustHave) if (!t.includes(k)) throw new Error(`「${label}」tab 内容里没有「${k}」`);
    for (const k of mustNot) if (t.includes(k)) throw new Error(`「${label}」tab 里不该出现「${k}」`);
  };

  // basic（展开即默认页）：身份 + 定位
  await assertTab("详情", ["身份", "定位", "足阳明胃经"]);
  await page.waitForTimeout(1400);

  // 主治：现代主治 + 古籍主治
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("主治")');
  await page.waitForTimeout(1500);
  await assertTab("主治", ["现代主治", "古籍主治"], ["身份"]);

  // 古籍：按书分组的多部条文（内容高于卡片，滚一下看到下一条）
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("古籍")');
  await page.waitForTimeout(1500);
  await assertTab("古籍", ["《针灸大成》", "打开《针灸大成》原文"], ["现代主治"]);
  const cb = await rectOf(frame, '[data-callout="ST36"]');
  if (cb) {
    await page.mouse.move(cb.x + cb.w / 2, cb.y + cb.h * 0.6);
    await page.mouse.wheel(0, 190);
    await page.waitForTimeout(900);
  }

  // 关系：配伍 / 主治 / 归经 / 原理
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("关系")');
  await page.waitForTimeout(1500);
  await assertTab("关系", ["配伍", "归经"], ["现代主治"]);
  // 关系页内容比卡片高，继续滚到「主治 / 原理」（真实滚轮）
  if (cb) {
    await page.mouse.move(cb.x + cb.w / 2, cb.y + cb.h * 0.6);
    await page.mouse.wheel(0, 220);
    await page.waitForTimeout(1100);
  }
}, "app", 2.0);

// ---- 4. AI 对话：问足三里为什么治胃 → 足三里+中脘同时亮 ----
clip("04-ask", "AI 对话驱动", 1200, async (page, frame) => {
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
  const st4 = await snap(frame);
  if (!(st4 as any)?.aiSelected?.length) throw new Error("04 answer_question 没点亮穴位");
  await page.waitForTimeout(400);
});

// ---- 5. 经络展示：底栏「经络」→ 选胃经 → 整条亮 → 经络卡 → 循行 ----
// 旧版这里用 __host.callTool("trace_meridian") 由宿主下发，画面里根本没有「用户选经络」
// 这个动作，README 却写「点一下经络线」（3D 经线其实不可点）。改成真实路径。
clip("05-meridian", "经络展示", 1200, async (page, frame) => {
  // 底栏已收敛为「浏览」；经络视角在抽屉顶部
  await clickSel(page, frame, '[data-bar="browse"]');
  await page.waitForTimeout(500);
  await clickSel(page, frame, '[data-lens="meridian"]');
  await page.waitForTimeout(500);
  await clickSel(page, frame, '[data-mercat="jing"]');
  await page.waitForTimeout(400);
  await clickSel(page, frame, '[data-meridian="ST"]');
  await page.waitForTimeout(1400);
  await clickSel(page, frame, "[data-trace-toggle]");
  // 停留看经络卡 + 循行当前穴；起止固定，不再互相推挤
  await page.waitForTimeout(3000);
  const st5 = await snap(frame);
  if ((st5 as any)?.focusedMeridian !== "ST") {
    throw new Error(`选胃经后 3D 没聚焦（focusedMeridian=${(st5 as any)?.focusedMeridian}）`);
  }
  if (!(st5 as any)?.traceId) throw new Error("循行没起（traceId 为空）");
});

// ---- 6. 配穴展示：足三里关系 tab → 整方点亮 ----
clip("06-combo", "配穴展示", 1200, async (page, frame) => {
  if (!(await clickPoint(page, frame, "ST36"))) throw new Error("足三里 ST36 点不中");
  await page.waitForTimeout(700);
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("详情")');
  await page.waitForTimeout(500);
  await clickSel(page, frame, '[data-callout="ST36"] button:text-is("关系")');
  await page.waitForTimeout(700);
  const b = await rectOf(frame, "[data-highlight-combo]");
  if (!b) throw new Error("配伍卡片里没有「点亮整方」入口");
  await click(page, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
  await page.waitForTimeout(1100);
  const st6 = await snap(frame);
  const n = ((st6 as any)?.selected ?? []).length;
  if (n < 2) throw new Error(`整方只亮了 ${n} 个穴（应 ≥2）`);
});

// ---- 7. 从病找穴：问胃病 → 批量点亮 → 逐个看（走对话演示宿主，才看得到「AI 传了哪 5 个穴」）----
clip("07-disease", "从病找穴", 1200, async (page) => {
  const t0 = Date.now();
  const fast: FastRange[] = [];
  await page.waitForTimeout(300);
  await askDemo(page, "胃病取什么穴？");
  const mountAt = Date.now() - t0;
  await page.waitForFunction(() => (window as any).__demo?.mounted(), { timeout: 40000 });
  const frame = await findAppFrame(page);
  await frame.waitForSelector("canvas", { timeout: 60000 });
  await waitReady(frame);
  fast.push({ from: mountAt, to: Date.now() - t0, factor: 0.22 });
  await waitDemoIdle(page);

  const lit = ((await snap(frame)) as any)?.selected ?? [];
  if (lit.length < 5) throw new Error(`highlight_points 只点亮了 ${lit.length} 个穴（应 5 个）`);

  // 逐个看：App 在右栏，坐标要加上 iframe 在宿主页里的偏移
  const box = await page.locator("iframe.mcp-app-frame").boundingBox();
  const b = await rectOf(frame, '[data-ai-point="CV12"]');
  if (b && box) {
    await click(page, { x: box.x + b.x + b.w / 2, y: box.y + b.y + b.h / 2 });
    await page.waitForTimeout(1200);
  }
  await page.waitForTimeout(400);
  return fast;
}, "demo");

// ---- 8. 古籍阅读与 AI 注释：足三里条 → 选字 → 注释 → 点上巨虚 ----
clip("08-read", "古籍阅读与 AI 注释", 1200, async (page, frame) => {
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
    const root = document.querySelector("[data-book-drawer] .book-reader");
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
  if (!(await frame.locator("[data-book-drawer]").count())) throw new Error("古籍抽屉没打开");
  // 足三里条同样没有别的穴名；取本卷真实存在的「伏兔」（ST32）
  const sb = await rectOf(frame, '[data-book-drawer] .point-link[data-code="ST32"]');
  if (!sb) throw new Error("原文里没有「伏兔」链接");
  await click(page, { x: sb.x + Math.min(12, sb.w / 2), y: sb.y + sb.h / 2 });
  await page.waitForTimeout(1200);
  const st8 = await snap(frame);
  if (!(st8 as any)?.selected?.includes("ST32")) {
    throw new Error(`点「伏兔」后 3D 没亮（selected=${JSON.stringify((st8 as any)?.selected)}）`);
  }
});

// ---- 9. 自测：出题 → 点对 → 下一题，连对 3 题 ----
clip("09-quiz", "自测模式", 1200, async (page, frame) => {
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
  if (!/\d+\/[1-9]/.test(await frame.evaluate(() => document.body.innerText))) {
    throw new Error("自测没有作答记录");
  }
  await page.waitForTimeout(400);
});

// ---------------------------------------------------------------- 合成 GIF
/** 需要快进的区间（相对录制起点，毫秒）。只用于「模型加载」这类静止等待，并按 factor 明确记录 */
type FastRange = { from: number; to: number; factor: number };

function toGif(dir: string, times: number[], outGif: string, width: number, fast: FastRange[] = [], maxHold = MAX_HOLD): void {
  const files = readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
  if (!files.length) throw new Error("没有录到任何帧");
  const list = join(dir, "list.txt");
  const pathOf = (f: string) => join(dir, f).replace(/\\/g, "/");

  // 时间轴规则（2026-11-27 定）：动作段按真实间隔，静止段合并 + 限长。
  // 旧版把整段缩放到 8–15s（scale = target/total），23.2s 被压成 15s —— 结果是
  // 「1.5fps 的幻灯片又加速 1.5×」，观众既看不清也看不出节奏。现在不再整体缩放。
  const fs2 = files.slice(1);           // 首帧是「就绪那一刻」，直接丢掉
  const ts2 = times.slice(1);
  const hash = files.map((f) => createHash("md5").update(readFileSync(join(dir, f))).digest("hex"));

  type Ent = { file: string; dur: number };
  const ents: Ent[] = [];
  for (let i = 0; i < fs2.length; i++) {
    const next = ts2[i + 1] ?? ts2[i] + 120;
    let d = Math.max(0.03, (next - ts2[i]) / 1000);
    const r = fast.find((f) => ts2[i] >= f.from && ts2[i] < f.to);
    if (r) d *= r.factor;
    const prevIdx = i === 0 ? -1 : i;   // 与前一帧比 hash（files 下标 = i+1）
    void prevIdx;
    // 画面与上一帧逐字节相同 = 纯静止等待：把时长并进上一帧，后面统一限长
    if (i > 0 && hash[i + 1] === hash[i]) {
      ents[ents.length - 1].dur += d;
    } else {
      ents.push({ file: fs2[i], dur: d });
    }
  }
  // 限长：一次静止最多停 maxHold（默认 MAX_HOLD），动作段（< maxHold）原样
  for (const e of ents) e.dur = Math.min(e.dur, maxHold);

  const lines: string[] = [];
  for (const e of ents) lines.push(`file '${pathOf(e.file)}'`, `duration ${e.dur.toFixed(3)}`);
  lines.push(`file '${pathOf(ents[ents.length - 1].file)}'`);
  writeFileSync(list, lines.join("\n"), "utf-8");

  const vf = [
    `fps=${GIF_FPS}`,
    `scale=${width}:-1:flags=lanczos`,
    "split[s0][s1]",
    // 128 色 + 强抖动会让米色背景出色带、中文细笔画糊掉；256 色 + full 统计
    "[s0]palettegen=max_colors=256:stats_mode=full[p]",
    "[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
  ].join(",");
  const r = spawnSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", list, "-vf", vf, "-loop", "0", outGif],
    { encoding: "utf-8", shell: true, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error("ffmpeg 失败：" + (r.stderr ?? "").split("\n").slice(-6).join("\n"));
}

const gifSize = (p: string) => (statSync(p).size / 1024 / 1024).toFixed(2) + "MB";

// ---------------------------------------------------------------- main
async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  // 每次跑用一个独立 runId 目录：删旧帧在受管环境里可能被 safe-delete 拦下，
  // 与其赌删除成功，不如换目录——旧帧永远进不了新 GIF
  const runId = String(Date.now());
  try { rmSync(RAW_DIR, { recursive: true, force: true }); } catch { /* 删不掉就留着，不影响正确性 */ }
  mkdirSync(join(RAW_DIR, runId), { recursive: true });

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

    // GPU_ARGS 是必须的：默认 headless 走 SwiftShader 软件合成，推帧只有 1.7fps
    browser = await chromium.launch({ args: GPU_ARGS });
    const todo = clips.filter((c) => {
      if (!ONLY) return true;
      // 「00-agent」的前缀是 "00"，--only 0 也要能选中它：两侧都去掉前导零再比
      const norm = (s: string) => s.replace(/^0+/, "") || "0";
      const n = norm(c.id.split("-")[0]);
      return [...ONLY].some((o) => norm(o) === n);
    });

    for (const c of todo) {
      console.log(`\n▶ [${c.id}] ${c.title}`);
      const isDemo = c.host === "demo";
      const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: CAPTURE.dsf });
      if (!NO_CURSOR) await ctx.addInitScript(CURSOR_SCRIPT);
      // 遮挡层要覆盖到 demo 段里 iframe 内的 App：addInitScript 对每个新建 frame 都生效
      if (!NO_DUCK) await ctx.addInitScript(duckScript());
      const page = await ctx.newPage();
      const framesDir = join(RAW_DIR, runId, c.id);
      mkdirSync(framesDir, { recursive: true });
      try {
        let appFrame: Frame | null = null;
        if (isDemo) {
          // 演示宿主：App 面板一开始是空的，等 AI 调工具才挂载——所以这里只等页面自身就绪
          await page.goto(DEMO_URL, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => (window as any).__demo?.ready, { timeout: 60000 });
        } else {
          await page.goto(HOST_URL, { waitUntil: "domcontentloaded" });
          appFrame = await findAppFrame(page);
          await appFrame.waitForSelector("canvas", { timeout: 40000 });
          await waitReady(appFrame);
        }
        await page.waitForTimeout(400);

        // 就绪后才开始收帧：单 App 段第一帧就是可用界面，没有加载画面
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
          format: "jpeg",
          quality: CAPTURE.quality,
          maxWidth: CAPTURE.maxWidth,
          maxHeight: CAPTURE.maxHeight,
          everyNthFrame: 1,
        });
        let fast: FastRange[] = [];
        try {
          // 演示段的 frame 在 fn 内部等 App 挂载后才拿到，这里只能传 null
          fast = (await c.fn(page, appFrame ?? (null as unknown as Frame))) ?? [];
          await page.waitForTimeout(200);
        } finally {
          recording = false;
          await cdp.send("Page.stopScreencast").catch(() => {});
          await cdp.detach().catch(() => {});
        }

        // 遮挡自检：每段都要确认「小黄鸭短裤」此刻真的贴在骨盆上。
        // 没有这行，遮挡层挂掉时录出来的还是一堆能发的片子，只有人工看才发现露了。
        if (!NO_DUCK) {
          const f = appFrame ?? await findAppFrame(page, 5000).catch(() => null);
          const diag = f
            ? await f.evaluate(() => ({
                hasTcm: !!(window as any).__tcm,
                hasCanvas: !!document.querySelector("canvas"),
                hasImg: !!document.getElementById("__rec_duck"),
                box: (window as any).__duckBox ?? null,
              })).catch(() => null)
            : null;
          const st = diag?.box ?? null;
          if (!NO_DUCK && diag) console.log(`  · 遮挡诊断 tcm=${diag.hasTcm} canvas=${diag.hasCanvas} img=${diag.hasImg}`);
          // 只看「有没有值」不够：鸭子可能在最后几帧失联（3D 重建）却还留着旧值。
          // 要求最近 800ms 内真的更新过。
          const fresh = st && Date.now() - st.at < 800;
          const why = st.visible ? "画面内" : (st.side === "back" ? `背面视角 facing=${st.facing} cam=${JSON.stringify(st.cam)}` : "整张短裤在画面外（无可遮）");
          if (fresh) console.log(`  · 遮挡 ${(st.w || 0).toFixed(0)}×${(st.h || 0).toFixed(0)} @ ${Number.isFinite(st.x) ? st.x.toFixed(0) : "-"},${Number.isFinite(st.y) ? st.y.toFixed(0) : "-"} · ${why}`);
          else console.log("  ⚠ 遮挡层失联（本段可能露出，别直接发布）");
        }

        const gif = join(OUT_DIR, `${c.id}.gif`);
        toGif(framesDir, times, gif, c.width, fast, c.maxHold ?? MAX_HOLD);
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
  console.log("  · 真机宿主画面（Claude Desktop / WorkBuddy）— 本机无法自动化录屏；");
  console.log("    00-agent / 07-disease 用 host 的 demo.html 演示同一协议链路（真工具调用，脚本文案）；");
  console.log("    需要「就是真实客户端截图」时，请按 docs/ 里的录制步骤人工补录。");
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
