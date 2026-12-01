/**
 * e2e-ui.ts — 真实端到端测试（Playwright + 真 MCP 宿主）
 *
 * 与 tests/e2e-mcp.ts 的区别：那个只验协议返回，这个验「用户真的看到什么」。
 *
 * 流程：
 *   1. 构建 App 单文件 + 预览宿主
 *   2. 拉起 MCP 服务端（HTTP）与宿主（8080/8081 双端口 sandbox 隔离）
 *   3. Playwright 打开宿主 → 找到 sandbox iframe → 等 3D 就绪
 *   4. 通过 window.__host.callTool 走真实宿主路径（host-context → tool-input → tool-result）
 *   5. 用真实鼠标事件 hover / 点击 3D 画布
 *   6. 断言 DOM 文本 + window.__tcm.snapshot()（3D 内部状态只读快照）
 *
 * Usage: npm run test:ui            完整（含构建）
 *        npm run test:ui -- --no-build  跳过构建（改完前端记得手动 build:app）
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { chromium, type Page, type Frame } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const MCP_PORT = 3401;
const HOST_PORT = 8180;
const SANDBOX_PORT = 8181;

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}${detail ? " — " + detail : ""}`);
  } else {
    failed++;
    failures.push(name + (detail ? " — " + detail : ""));
    console.log(`  FAIL  ${name}${detail ? " — " + detail : ""}`);
  }
}

function build(): void {
  console.log("· 构建 App bundle");
  const a = spawnSync("npm", ["run", "build:app"], { cwd: ROOT, shell: true, encoding: "utf-8" });
  if (a.status !== 0) throw new Error("build:app 失败\n" + (a.stdout ?? "") + (a.stderr ?? ""));

  console.log("· 构建预览宿主（host）");
  // 用根目录的 vite，不依赖 host/node_modules：host 不是独立 workspace，
  // 为了它再 npm install 一次（118MB）不值得。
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

async function waitFor(url: string, timeoutMs = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      // 任何 HTTP 响应都算「端口已监听」：MCP 端点对裸 GET 会返回 406，
      // 不能拿 r.ok 判断，否则永远等不到。
      await fetch(url, { headers: { accept: "text/event-stream" } });
      return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`等待 ${url} 超时`);
}

function kill(child: ChildProcess | null): void {
  if (!child || child.killed) return;
  if (process.platform === "win32" && child.pid) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
}

interface TcmSnapshot {
  total: number;
  visible: number;
  hovered: number;
  hoveredCode: string | null;
  /** 最近一次 hover 处理耗时（纯 JS，不含 3D 软件渲染） */
  hoverHandleMs: number;
  focusedMeridian: string | null;
  selected: string[];
  /** AI 结果层（answer_question / highlight_points 的粉色一层），与 selected 分开 */
  aiSelected: string[];
  scopeSize: number | null;
  flowPaths: number;
  particles: number;
  showPoints: boolean;
  showMeridians: boolean;
  soloMeridian: boolean;
  camera: number[];
  /** 2026-11-25 新增：标记半径 / 经管半径 / 选中光环 / 标签偏移 / 循行 */
  markerRadius: number;
  lineRadius: number;
  lineRadiusMax: number;
  /** 连续段数 / 端帽数（= 段数 × 2） */
  lineSegments: number;
  tubeCaps: number;
  rings: number;
  traceId: string | null;
  traceProgress: number | null;
  /** 2026-11-26 新增（docs/design/26）：名牌 / 晕尺寸 / 可见经线 / 贴肤 / 几何计数 */
  glowSize: number;
  nameTags: string[];
  hoverTag: string | null;
  visiblePathIds: string[];
  traceCode: string | null;
  lineColor: string | null;
  geometries: number;
  skinDistance: { med: number; p90: number; max: number } | null;
}

const snap = (f: Frame): Promise<TcmSnapshot | null> =>
  f.evaluate(() => (window as any).__tcm?.snapshot() ?? null).catch(() => null);

const bodyText = (f: Frame): Promise<string> =>
  f.evaluate(() => document.body.innerText).catch(() => "");

/** 标注卡（有 data-callout 标记），用元素存在性判断，别拿「详情」文本猜 */
const cardCount = (f: Frame): Promise<number> =>
  f.locator("[data-callout]").count().catch(() => 0);

const cardText = (f: Frame): Promise<string> =>
  f.locator("[data-callout]").first().innerText().catch(() => "");

const isVisible = (f: Frame, code: string): Promise<boolean> =>
  f.evaluate((c) => (window as any).__tcm?.isVisible(c) ?? false, code).catch(() => false);

const screenOf = (f: Frame, code: string): Promise<{ x: number; y: number } | null> =>
  f.evaluate((c) => (window as any).__tcm?.screenOf(c) ?? null, code).catch(() => null);

async function findAppFrame(page: Page, timeoutMs = 60000): Promise<Frame | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    for (const f of page.frames()) {
      try {
        const t = await f.evaluate(() => document.body?.innerText ?? "");
        if (t.includes("穴位")) return f;
      } catch { /* about:blank / 跨域 */ }
    }
    await page.waitForTimeout(400);
  }
  return null;
}

async function waitAppReady(frame: Frame, timeoutMs = 120000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await snap(frame);
    if (s && s.total > 0) {
      const t = await bodyText(frame);
      if (!t.includes("加载中")) return true;
    }
    await frame.page().waitForTimeout(700);
  }
  return false;
}

/** 在画布上扫描，找到第一个能 hover 出穴位的坐标 */
async function findHoverable(page: Page, frame: Frame, box: { x: number; y: number; width: number; height: number }) {
  for (let y = box.y + box.height * 0.28; y < box.y + box.height * 0.72; y += 16) {
    for (let x = box.x + box.width * 0.4; x < box.x + box.width * 0.6; x += 14) {
      await page.mouse.move(x, y);
      await page.waitForTimeout(55);
      const s = await snap(frame);
      if (s && s.hoveredCode) return { x, y, code: s.hoveredCode };
    }
  }
  return null;
}

async function main(): Promise<void> {
  const noBuild = process.argv.includes("--no-build");
  console.log("=== TCM Acupuncture UI E2E ===\n");

  if (!noBuild) build();

  console.log("· 启动 MCP 服务端");
  const server = spawn(process.execPath, [TSX, join(ROOT, "server", "main.ts")], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(MCP_PORT) },
    stdio: "ignore",
  });
  console.log("· 启动预览宿主");
  const host = spawn(process.execPath, [TSX, join(ROOT, "host", "serve.ts")], {
    cwd: join(ROOT, "host"),
    env: {
      ...process.env,
      HOST_PORT: String(HOST_PORT),
      SANDBOX_PORT: String(SANDBOX_PORT),
      SERVERS: JSON.stringify([`http://localhost:${MCP_PORT}/mcp`]),
    },
    stdio: "ignore",
  });

  const browser = await chromium.launch();
  let ok = false;

  try {
    await waitFor(`http://localhost:${MCP_PORT}/mcp`);
    await waitFor(`http://localhost:${HOST_PORT}/`);

    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));

    await page.goto(`http://localhost:${HOST_PORT}/`, { waitUntil: "domcontentloaded" });

    // ---------- 0. 冷启动直调展示工具（真宿主时序） ----------
    // 2026-12-01 事故：视图是被 show_point 自己创建的，tool-input 在 3D 数据读完之前
    // 到达 → pointDetails 还是空表 → 不弹卡、相机不动、用户在正面视角里也看不到手背的高亮。
    // 这条路径此前没有覆盖（测试总是先等 App 就绪再调工具），所以一直是假绿。
    console.log("\n[0] 冷启动直调 show_point（视图由它自己创建）");
    {
      const cold = await browser.newPage({ viewport: { width: 1280, height: 820 } });
      try {
        const args = encodeURIComponent(JSON.stringify({ point_code: "LI4" }));
        await cold.goto(`http://localhost:${HOST_PORT}/?tool=show_point&args=${args}`, { waitUntil: "domcontentloaded" });
        const cframe = await findAppFrame(cold);
        check("冷启动：找到 App iframe", !!cframe);
        if (cframe) {
          const coldReady = await waitAppReady(cframe);
          check("冷启动：3D 数据加载完成", coldReady);
          await cold.waitForTimeout(1200);
          const coldCards = await cardCount(cframe);
          const coldText = await cardText(cframe);
          check("冷启动 show_point → 数据就绪后补弹出合谷卡", coldCards === 1 && coldText.includes("合谷"), `cards=${coldCards}`);
          const coldSnap = await snap(cframe);
          check("冷启动 show_point → 3D 选中 LI4", (coldSnap?.selected ?? []).includes("LI4"), JSON.stringify(coldSnap?.selected));
          // 相机必须被拉到手上（合谷在手背，正面全身视角里看不见 → 用户会以为「没点亮」）
          // 只断言「相机已经在穴位附近」，不锁死具体距离：focus 的推近量不该成为断言目标
          const cam = coldSnap?.camera ?? [0, 1, 2.2];
          const nearHand = Math.hypot(cam[0] - 0.286, cam[1] - 0.831) < 0.3 && Math.abs(cam[2] - 0.014) < 1.2;
          check("冷启动 show_point → 相机聚焦到合谷（不再停在全身默认视角）", nearHand, `camera=${JSON.stringify(cam)}`);
        }
      } finally {
        await cold.close();
      }
    }

    // ---------- 1. 启动 ----------
    console.log("\n[1] 启动与首屏");
    const frame = await findAppFrame(page);
    check("找到 App iframe", !!frame);
    if (!frame) throw new Error("App iframe 未出现");

    // 经络卷内元素在 Playwright 的 actionability 检查里会卡在「stable」（实测 20 帧位置完全不变却仍超时），
    // 但真实鼠标点击是有效的；这里统一用坐标点击，既真实又稳定。
    const clickByBox = async (sel: string) => {
      // 先滚进视野：坐标点击不会像 locator.click 那样自动滚动，
      // 卡片与经卷内部都是 overflow:auto 的滚动容器
      await frame.locator(sel).first().scrollIntoViewIfNeeded().catch(() => {});
      const box = await frame.locator(sel).first().boundingBox();
      if (!box) throw new Error(`元素不可见：${sel}`);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };

    /**
     * 卡片内按钮：卡片挂在 rAF 跟随层里，Playwright 的 actionability（stable / receives events）
     * 会偶发卡死——实测 30s 超时，而同一元素矩形 40 帧完全不变、elementFromPoint 也返回它本身，
     * 真实鼠标坐标点击则立即生效。所以卡内交互统一走坐标点击（与用户行为一致）。
     */
    const clickCard = async (sel: string) => clickByBox(sel);

    /** 2026-11-28：底栏收敛为单一「浏览」，所有视角从抽屉顶部进入 */
    const openLens = async (lens: "symptom" | "guideline" | "region" | "meridian" | "point") => {
      await clickByBox('[data-bar="browse"]');
      await page.waitForTimeout(250);
      await clickByBox(`[data-lens="${lens}"]`);
      await page.waitForTimeout(350);
    };

    const ready = await waitAppReady(frame);
    check("3D 数据加载完成（无「加载中」）", ready);
    await frame.waitForSelector("canvas", { timeout: 20000 });

    const base = await snap(frame);
    // 787 → 785：EX-HN3 印堂（双侧 2 个实例）已登记为 GV24+ 的重复项，不再进 3D
    check("穴位实例总数 = 785", base?.total === 785, `total=${base?.total}`);
    check("正视初始可见数在 450..720", !!base && base.visible >= 450 && base.visible <= 720, `visible=${base?.visible}`);
    check("首屏无 JS 报错", pageErrors.length === 0, pageErrors[0] ?? "");
    // 性能回归：默认骨骼（290k tris）不得参与渲染；模型就绪时间也不能退回串行时代的十几秒
    const bootPerf = await frame.evaluate(() => ({
      tri: (window as any).__gpu?.triangles ?? 0,
      calls: (window as any).__gpu?.calls ?? 0,
      load: (window as any).__perf?.load ?? {},
    }));
    check("默认只渲染皮肤（三角形 <200k，骨骼不参与）", bootPerf.tri > 0 && bootPerf.tri < 200000, `tri=${bootPerf.tri} calls=${bootPerf.calls}`);
    check("首屏 3D 就绪 <8s（headless）", (bootPerf.load.firstReady ?? 99999) < 8000, `firstReady=${bootPerf.load.firstReady}ms`);

    const barText = await frame.evaluate(() => document.querySelector("[data-bottom-bar]")?.textContent ?? "");
    check("底栏为 4 个一级入口（浏览/自测/典籍/提问）",
      ["浏览", "自测", "典籍", "提问"].every((k) => barText.includes(k))
      && !barText.includes("穴位") && !barText.includes("经络") && !barText.includes("详情"),
      `bar=${barText.replace(/\s+/g, " ")}`);
    check("底栏不再有「区域」「症状」两个独立入口", !barText.includes("区域") && !barText.includes("症状"));
    check("左上「查找」按钮已移除", (await frame.locator('button:text-is("查找")').count()) === 0);

    const box = await frame.locator("canvas").boundingBox();
    if (!box) throw new Error("拿不到 canvas 尺寸");

    // ---------- 2. 真实鼠标交互 ----------
    console.log("\n[2] 真实鼠标：hover / 点击选中 / 点空白");
    const hv = await findHoverable(page, frame, box);
    check("hover 能命中穴位", !!hv, hv ? `code=${hv.code} @${Math.round(hv.x)},${Math.round(hv.y)}` : "");
    const cursor = await frame.evaluate(() => document.querySelector("canvas")?.style.cursor);
    check("hover 时 cursor=pointer", cursor === "pointer", `cursor=${cursor}`);

    if (hv) {
      // 名牌：近场停靠 + 引线连回穴位（2026-11-28：原来停到屏幕边缘，实测 536px 外）
      const tagInfo = await frame.evaluate(({ x, y, code }) => {
        const t = document.querySelector("[data-name-tag]") as HTMLElement | null;
        if (!t) return null;
        const r = t.getBoundingClientRect();
        const c = document.querySelector("[data-tag-leader] circle") as SVGCircleElement | null;
        const a = c
          ? { x: +c.getAttribute("cx")!, y: +c.getAttribute("cy")! }
          : ((window as any).__tcm?.anchorOf(code) as { x: number; y: number } | null);
        const cs = getComputedStyle(t);
        return {
          label: t.getAttribute("data-tag-label"),
          kind: t.getAttribute("data-tag-kind"),
          covers: x > r.left - 8 && x < r.right + 8 && y > r.top - 8 && y < r.bottom + 8,
          leader: document.querySelectorAll("[data-tag-leader]").length,
          count: document.querySelectorAll("[data-name-tag]").length,
          dist: a ? Math.hypot(r.left + r.width / 2 - a.x, r.top + r.height / 2 - a.y) : null,
          fontSize: parseFloat(cs.fontSize),
          height: r.height,
        };
      }, { x: hv.x, y: hv.y, code: hv.code });
      check("hover 出现穴名名牌（只有 1 张）", tagInfo?.count === 1, JSON.stringify(tagInfo));
      check("名牌不压住穴位（锚点在名牌矩形外扩 8px 之外）", tagInfo?.covers === false, JSON.stringify(tagInfo));
      check("名牌有引线连回穴位", (tagInfo?.leader ?? 0) >= 1, `leader=${tagInfo?.leader}`);
      check("名牌是近场停靠（中心距锚点 ≤ 120px）", (tagInfo?.dist ?? 9999) <= 120, `dist=${tagInfo?.dist?.toFixed?.(1)}`);
      check("名牌字号 ≥14px、高度 ≥30px", (tagInfo?.fontSize ?? 0) >= 14 && (tagInfo?.height ?? 0) >= 30,
        `font=${tagInfo?.fontSize} h=${tagInfo?.height}`);
      const hoverMs = (await snap(frame))?.hoverHandleMs ?? 999;
      check("hover 处理不再走 skin/bone 重路径（≤ 50ms）", hoverMs <= 50, `hoverHandleMs=${hoverMs}`);

      await page.mouse.click(hv.x, hv.y);
      await page.waitForTimeout(500);
      check("点击穴位弹出标注卡", (await cardCount(frame)) === 1);
      check("点击后名牌消失，只剩详情卡",
        (await frame.evaluate(() => document.querySelectorAll("[data-name-tag]").length)) === 0);
      check("卡片内容对得上点中的穴位", (await cardText(frame)).includes(hv.code), `expect ${hv.code}`);
      const align = await frame.evaluate((code) => {
        const c = document.querySelector('svg circle[fill="#b8860b"]') as SVGCircleElement | null;
        const a = (window as any).__tcm?.anchorOf(code) as { x: number; y: number } | null;
        if (!c || !a) return null;
        return { dx: +(+c.getAttribute("cx")! - a.x).toFixed(2), dy: +(+c.getAttribute("cy")! - a.y).toFixed(2) };
      }, hv.code);
      check("引线锚点与穴位屏幕坐标 ≤2px（坐标同源）",
        !!align && Math.hypot(align.dx, align.dy) <= 2, JSON.stringify(align));
      const clickRay = await frame.evaluate(() => (window as any).__perf?.lastClickRayMs ?? 999);
      check("点击射线 ≤30ms（骨骼不参与）", clickRay <= 30, `ray=${clickRay}ms`);
      await clickByBox(`[data-callout="${hv.code}"] button:text-is("详情")`);
      await page.waitForTimeout(400);
      const cardTabs = await frame.evaluate(() => {
        const c = document.querySelector("[data-callout]");
        return c ? Array.from(c.querySelectorAll("button")).map((b) => b.textContent ?? "").join("|") : "";
      });
      check("展开卡 tab 只剩「详情 / 关系」", cardTabs.includes("详情") && cardTabs.includes("关系")
        && !cardTabs.includes("AI分析") && !cardTabs.includes("神经"), `tabs=${cardTabs}`);
    }

    // 右下角背景：避开底部工具栏与停靠卡
    await page.mouse.click(box.x + box.width - 30, box.y + box.height - 30);
    await page.waitForTimeout(500);
    check("点空白关闭标注卡", (await cardCount(frame)) === 0);
    const cleared = await snap(frame);
    check("点空白清空选中与经络聚焦", (cleared?.selected.length ?? 1) === 0 && !cleared?.focusedMeridian);

    // ---------- 3. 真实宿主工具调用 ----------
    console.log("\n[3] 宿主 callTool：query_point / show_point / highlight_points / trace_meridian");
    // 查询 ≠ 展示：纯查询工具定义里没有 ui resourceUri，宿主不该为它开视图
    // （2026-12-01 事故：query_point 带 present 参数 + ui meta → 查一次弹一个窗口）
    const plain = await page.evaluate(() => (window as any).__host.callTool("query_point", { code: "LI4" }));
    await page.waitForTimeout(500);
    check("query_point 不挂视图（mounted=false）", plain?.mounted === false, `mounted=${plain?.mounted}`);
    check("query_point 不弹卡", (await cardCount(frame)) === 0);
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(600);
    let t = await bodyText(frame);
    check("show_point LI4 → 弹出合谷卡", (await cardText(frame)).includes("合谷") && (await cardText(frame)).includes("LI4"));

    // 卡片四 tab：详情 / 主治 / 古籍 / 关系（AI 分析、神经已删）
      await clickCard('[data-callout] button:text-is("详情")');
      await page.waitForTimeout(400);
    const li4Tabs = await frame.evaluate(() => {
      const c = document.querySelector("[data-callout]");
      return c ? Array.from(c.querySelectorAll("button")).map((b) => (b.textContent ?? "").trim()) : [];
    });
    check("卡片为 详情/主治/古籍/关系 四 tab",
      ["详情", "主治", "古籍", "关系"].every((t) => li4Tabs.includes(t)) && !li4Tabs.includes("AI分析") && !li4Tabs.includes("神经"),
      `tabs=${li4Tabs.join("|")}`);

    await clickByBox('[data-callout="LI4"] button:text-is("主治")');
    await page.waitForTimeout(300);
    let tabText = await cardText(frame);
    check("主治 tab 显示现代主治（WHO 2008）", tabText.includes("颈痛") || tabText.includes("头痛"), tabText.slice(0, 40));
    check("主治 tab 分「现代/古籍」两段", tabText.includes("现代主治") && tabText.includes("古籍主治"));

    await clickByBox('[data-callout="LI4"] button:text-is("古籍")');
    await page.waitForTimeout(300);
    tabText = await cardText(frame);
    check("古籍 tab 列出多书条文", tabText.includes("针灸甲乙经") || tabText.includes("针灸资生经"), tabText.slice(0, 60));
    check("古籍条目带卷/篇定位", /卷[一二三四五六七八九十\d]/.test(tabText) || tabText.includes("諸穴"));

    await clickByBox('[data-callout="LI4"] button:text-is("关系")');
    await page.waitForTimeout(300);
    tabText = await cardText(frame);
    check("关系 tab 显示配伍（新 143 条已接线）", tabText.includes("配伍 ·"), tabText.slice(0, 50));

    // 清态：关卡片 + Esc 清高亮/经络聚焦，避免污染后面的机位与区域断言
    await clickByBox('[data-callout="LI4"] button[aria-label="关闭"], [data-callout="LI4"] button:text-is("×")').catch(() => {});
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    // ---------- 3b. answer_question 回填（含「只推 tool-result」的宿主） ----------
    // 2026-12-01 用户追问「为何没把这个问题提交给 App」：AI 把回答写在聊天框里，
    // 学生看得见文字，所以「浮层没弹、穴位没亮」不会被察觉成故障。
    // 这里把两条通道都真跑一遍：A 常规（tool-input + tool-result）、B 只发 tool-result。
    console.log("\n[3b] answer_question 回填：浮层 + 穴位 + 切经（两条通道）");
    {
      const MK1 = "TCM-ANSWER-MARK-1";
      const ansA = await page.evaluate((a) => (window as any).__host.callTool("answer_question", a), {
        question: "为何胃疼用合谷",
        answer: `${MK1} 合谷是大肠经原穴，手足阳明同名，两经都「下膈」……`,
        points: ["LI4", "ST36", "CV12", "PC6"],
        meridians: ["LI"],
        principle: "四关穴",
      });
      await page.waitForTimeout(900);
      const aSnap = await snap(frame);
      check("answer_question 挂载视图（mounted=true）", ansA?.mounted === true, `mounted=${ansA?.mounted}`);
      check("回填点亮 4 穴（aiSelected 层）",
        ["LI4", "ST36", "CV12", "PC6"].every((c) => (aSnap?.aiSelected ?? []).includes(c)),
        JSON.stringify(aSnap?.aiSelected));
      check("回填切到该经（focusedMeridian=LI）", aSnap?.focusedMeridian === "LI", `focused=${aSnap?.focusedMeridian}`);
      const aText = await bodyText(frame);
      check("浮层显示答案正文", aText.includes(MK1));
      check("结果条列出穴位名", aText.includes("合谷") && aText.includes("足三里"));
      // 同一份答案若同时经 tool-input 与 tool-result 到达，只能回填一次（否则浮层重开/重复入列）
      check("同一份答案只回填一次（去重生效）",
        (aText.split(MK1).length - 1) === 1, `出现 ${aText.split(MK1).length - 1} 次`);

      // —— B：只推 tool-result（tool-input 丢失）——
      // Escape 是键盘事件，只会路由到「有焦点的文档」；上一步只做了 callTool，没有点击，
      // 焦点还在外层页面上 → 按键进不了 App。先给 App 内一个元素焦点（等价于用户刚操作过界面）。
      // 另：answer_question 会把对话浮层打开（panel="ask"），Esc 的层级是「面板 → AI 结果」，
      // 所以清 AI 结果层需要按两次 —— 这是设计好的层级顺序，不是缺陷。
      await frame.locator("button").first().focus().catch(() => {});
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      const clearedB = await snap(frame);
      check("Esc 清掉 AI 结果层", (clearedB?.aiSelected ?? []).length === 0, JSON.stringify(clearedB?.aiSelected));
      const MK2 = "TCM-ANSWER-MARK-2";
      await page.evaluate((a) => (window as any).__host.callToolResultOnly("answer_question", a), {
        question: "胃疼取穴次序",
        answer: `${MK2} 正治是足三里、中脘、内关，合谷只作气滞型配穴。`,
        points: ["ST36", "CV12"],
        meridians: ["ST"],
      });
      await page.waitForTimeout(900);
      const bSnap = await snap(frame);
      check("只推 tool-result：仍然点亮穴位",
        JSON.stringify((bSnap?.aiSelected ?? []).slice().sort()) === JSON.stringify(["CV12", "ST36"]),
        JSON.stringify(bSnap?.aiSelected));
      check("只推 tool-result：仍然切经（focusedMeridian=ST）", bSnap?.focusedMeridian === "ST", `focused=${bSnap?.focusedMeridian}`);
      const bText = await bodyText(frame);
      check("只推 tool-result：浮层仍然显示答案", bText.includes(MK2));

      // 清态：别把 LI/ST 聚焦与 AI 结果层留给后面的机位/范围断言
      await frame.locator("button").first().focus().catch(() => {});
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
    }

    // ---------- 3c. 八个展示型工具 × 只推 tool-result：全矩阵 ----------
    // 这一节是「工具接线」的回归网：任何工具少一支 tool-result 兜底，这里必红。
    // 与 npm run audit:tools 配对（静态查表 + 这里查行为）。
    console.log("\n[3c] 展示型工具全矩阵：只推 tool-result 也要落地");
    {
      const ro = (name: string, args: Record<string, unknown>) =>
        page.evaluate(([n, a]) => (window as any).__host.callToolResultOnly(n, a), [name, args] as [string, any]);

      await ro("highlight_points", { codes: ["LI4", "ST36"] });
      await page.waitForTimeout(700);
      let s3 = await snap(frame);
      check("highlight_points 只推 result → 点亮 2 穴",
        JSON.stringify((s3?.aiSelected ?? []).slice().sort()) === JSON.stringify(["LI4", "ST36"]),
        JSON.stringify(s3?.aiSelected));

      await ro("show_point", { point_code: "LI4", mode: "compact" });
      await page.waitForTimeout(800);
      check("show_point 只推 result → 弹出合谷卡", (await cardText(frame)).includes("合谷"), (await cardText(frame)).slice(0, 30));

      await ro("trace_meridian", { meridian_id: "LU" });
      await page.waitForTimeout(900);
      s3 = await snap(frame);
      check("trace_meridian 只推 result → 聚焦肺经", s3?.focusedMeridian === "LU", `focused=${s3?.focusedMeridian}`);

      await ro("open_acupuncture_app", { initial_view: "back", initial_points: ["LI4"] });
      await page.waitForTimeout(900);
      s3 = await snap(frame);
      check("open_acupuncture_app 只推 result → 切到背面机位", (s3?.camera?.[2] ?? 1) < 0, `camera=${JSON.stringify(s3?.camera)}`);
      check("open_acupuncture_app 只推 result → 点亮 initial_points",
        (s3?.aiSelected ?? []).includes("LI4"), JSON.stringify(s3?.aiSelected));

      await ro("open_book", { book_id: "zhenjiu_dacheng", volume: 6 });
      await page.waitForTimeout(900);
      check("open_book 只推 result → 古籍抽屉打开", (await frame.locator("[data-book-drawer]").count()) === 1);
      await ro("write_analysis_cards", { analysis_type: "annotation", cards: [{ title: "注", content: "TCM-CARD-MARK" }] });
      await page.waitForTimeout(700);
      check("write_analysis_cards 只推 result → 注释写进抽屉", (await bodyText(frame)).includes("TCM-CARD-MARK"));
      await frame.locator('[data-book-drawer] button[aria-label="关闭典籍"]').click().catch(() => {});
      await page.waitForTimeout(500);

      await ro("start_quiz", { topic: "location", difficulty: "easy", meridian_id: "LU" });
      await page.waitForTimeout(1000);
      const qTarget = await frame.locator("[data-quiz-target]").first().getAttribute("data-quiz-target").catch(() => null);
      check("start_quiz 只推 result → 出题条出现且题落在肺经池", !!qTarget && qTarget.startsWith("LU"), `target=${qTarget}`);

      // 清态：退自测 → 停循行 → 清结果层 → 清选中/经络聚焦（Esc 层级逐层剥，
      // 一次 Esc 只处理一层；trace 在 aiResult 之前，所以要比层数多按一次）
      await clickByBox('[data-quiz-target] button:text-is("结束")').catch(() => {});
      await page.waitForTimeout(300);
      await frame.locator("button").first().focus().catch(() => {});
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
      }
      const cleared3 = await snap(frame);
      check("3c 收尾：结果层 / 选中 / 经络聚焦都清干净",
        (cleared3?.aiSelected ?? []).length === 0 && (cleared3?.selected ?? []).length === 0
          && !cleared3?.focusedMeridian,
        `ai=${JSON.stringify(cleared3?.aiSelected)} sel=${JSON.stringify(cleared3?.selected)} mer=${cleared3?.focusedMeridian}`);
    }

    // ---------- 2b. 双侧穴点击：点左/右不串侧（2026-11-29） ----------
    console.log("\n[2b] 双侧穴点击：点左/右不串侧");
    const sideState = () => frame.evaluate(() => {
      const t = (window as any).__tcm;
      return {
        selectedSide: t.selectedSide(),
        sides: t.visibleSides("ST36"),
        anchorL: t.anchorWorldOf("ST36", -1),
        anchorR: t.anchorWorldOf("ST36", 1),
        card: document.querySelector("[data-callout]")?.getAttribute("data-callout") ?? null,
      };
    });
    const sideScreen = (side: 1 | -1) => frame.evaluate(
      (s) => (window as any).__tcm.screenOfSide("ST36", s), side);
    // 前面的 query_point 把镜头拉近到 LI4，ST36 会跑到屏幕外；先复位 + 正视
    await page.keyboard.press("Escape");
    await frame.locator("button", { hasText: "⟲" }).first().click({ timeout: 5000 }).catch(() => {});
    await clickByBox('[data-view="front"]');
    await page.waitForTimeout(800);
    // 默认前视，ST36 双侧都应可见
    check("双侧穴默认左右都可见", JSON.stringify((await sideState()).sides) === "[1,-1]",
      JSON.stringify((await sideState()).sides));
    let pSide = await sideScreen(-1);
    check("能取到左侧实例的屏幕坐标", !!pSide, JSON.stringify(pSide));
    if (pSide) {
      await page.mouse.click(pSide.x, pSide.y);
      await page.waitForTimeout(800);
      let st = await sideState();
      check("点左侧 → 选中侧=-1", st.selectedSide?.code === "ST36" && st.selectedSide.side === -1,
        JSON.stringify(st.selectedSide));
      check("点左侧 → 左侧保留、右侧隐藏", JSON.stringify(st.sides) === "[-1]", JSON.stringify(st.sides));
      check("点左侧 → 卡片锚在左侧", st.card === "ST36" && !!st.anchorL && st.anchorL[0] < 0,
        `card=${st.card} anchorL=${JSON.stringify(st.anchorL)}`);
      const anchorCx = await frame.evaluate(() => {
        const dot = Array.from(document.querySelectorAll("circle")).find((c) => c.getAttribute("r") === "3.5");
        return dot ? Number(dot.getAttribute("cx")) : null;
      });
      check("卡片引线锚在点中的左侧实例（DOM）", anchorCx !== null && Math.abs(anchorCx - pSide.x) < 60,
        `anchorCx=${anchorCx} clickX=${pSide.x}`);
      // 旋转后不跳侧（经卷/卡片在右侧，用工具栏四机位旋转）
      await clickByBox('[data-view="back"]');
      await page.waitForTimeout(700);
      st = await sideState();
      check("旋转到背面后仍保持左侧选中", st.selectedSide?.side === -1 && JSON.stringify(st.sides) === "[-1]",
        JSON.stringify({ sel: st.selectedSide, sides: st.sides }));
      await clickByBox('[data-view="front"]');
      await page.waitForTimeout(500);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    pSide = await sideScreen(1);
    if (pSide) {
      await page.mouse.click(pSide.x, pSide.y);
      await page.waitForTimeout(800);
      const st = await sideState();
      check("点右侧 → 选中侧=+1", st.selectedSide?.code === "ST36" && st.selectedSide.side === 1,
        JSON.stringify(st.selectedSide));
      check("点右侧 → 右侧保留、左侧隐藏", JSON.stringify(st.sides) === "[1]", JSON.stringify(st.sides));
      check("点右侧 → 卡片锚在右侧", st.card === "ST36" && !!st.anchorR && st.anchorR[0] > 0,
        `card=${st.card} anchorR=${JSON.stringify(st.anchorR)}`);
    }
    // 程序化高亮（AI/query_point）没有 side：回退 best-side，仍只出一侧
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "ST36" }));
    await page.waitForTimeout(700);
    const aiSide = await sideState();
    check("程序化高亮无点击侧 → selectedSide=null", aiSide.selectedSide === null, JSON.stringify(aiSide.selectedSide));
    check("程序化高亮仍只出一侧（不出双点）",
      await frame.evaluate(() => (window as any).__tcm.visibleInstances("ST36")) === 1);
    await page.keyboard.press("Escape");
    await clickByBox('[data-callout="ST36"] button[aria-label="关闭"], [data-callout="ST36"] button:text-is("×")').catch(() => {});
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    await page.evaluate(() => (window as any).__host.callTool("highlight_points", { codes: ["LI4", "LI11", "ST36"] }));
    await page.waitForTimeout(600);
    const hl = await snap(frame);
    check("highlight_points 点亮 3 穴", hl?.selected.length === 3, `selected=${hl?.selected.join(",")}`);

    // 规范宿主路径：hostContext.toolInfo 只描述「实例化 View 的工具」，后续调用不更新。
    // 2026-11-27 用户实测：在 WorkBuddy 里 AI 调 highlight_points 屏幕没反应，就是这条路径。
    await page.evaluate(() => (window as any).__host.callToolSpec("highlight_points", {
      codes: ["CV12", "ST36", "PC6"],
      colors: { CV12: "#E5484D", ST36: "#E5484D", PC6: "#E5484D" },
    }));
    await page.waitForTimeout(700);
    const hlSpec = (await snap(frame))!;
    check("规范宿主（toolInfo 不更新）下 highlight_points 仍点亮",
      hlSpec.selected.length === 3 && ["CV12", "ST36", "PC6"].every((c) => hlSpec.selected.includes(c)),
      `selected=${hlSpec.selected.join(",")}`);
    // 视觉证据：结果条上出现三个穴名按钮 + 3D 里出现发光晕
    const specChips = await frame.evaluate(() =>
      Array.from(document.querySelectorAll("[data-ai-point]")).map((e) => (e.textContent ?? "").trim()));
    check("规范宿主下结果条列出 中脘/足三里/内关",
      ["中脘", "足三里", "内关"].every((n) => specChips.includes(n)), `chips=${specChips.join("|")}`);
    check("规范宿主下点亮有视觉反馈（发光晕≥1）", hlSpec.rings >= 1, `rings=${hlSpec.rings}`);

    await page.evaluate(() => (window as any).__host.callTool("trace_meridian", { meridian_id: "LU" }));
    await page.waitForTimeout(900);
    const lu = await snap(frame);
    check("trace_meridian 聚焦肺经", lu?.focusedMeridian === "LU", `focused=${lu?.focusedMeridian}`);
    check("工具/AI 聚焦经络时不自动独显（只有浏览里选经才筛选）", lu?.soloMeridian === false, `solo=${lu?.soloMeridian}`);
    check("默认画十二正经 + 任督二脉",
      lu?.visiblePathIds.length === 14 && lu.visiblePathIds.includes("CV") && lu.visiblePathIds.includes("GV"),
      `paths=${lu?.visiblePathIds.join(",")}`);
    check("底栏不再有「独显」按钮（选经即筛选，已自动化）",
      (await frame.locator('button:text-is("独显")').count()) === 0);
    check("肺经动点流已构建（2 路径 / 96 粒子）", lu?.flowPaths === 2 && lu?.particles === 96,
      `paths=${lu?.flowPaths} particles=${lu?.particles}`);

    await page.mouse.click(box.x + box.width - 30, box.y + box.height - 30);
    await page.waitForTimeout(400);

    // ---------- 4. 视图开关 ----------
    console.log("\n[4] 视图：自动剔除 / 区域 / 机位");
    const before = (await snap(frame))!;
    const all_before = before;

    // 「朝前」开关已移除：默认就是哪面朝相机显示哪面
    check("底部栏不再有「朝前」开关", (await frame.locator("button", { hasText: "朝前" }).count()) === 0);
    check("视图组在右上角", await (async () => {
      const b = await frame.locator("button", { hasText: "正" }).first().boundingBox();
      return !!b && b.x > 1280 * 0.6 && b.y < 70;
    })());

    // query_point 会把相机飞到穴位旁，做区域断言前先复位到正视全景
    await frame.locator("button", { hasText: "⟲" }).first().click();
    await frame.locator('[data-view="front"]').first().click();
    await page.waitForTimeout(700);
    const reset = (await snap(frame))!;
    check("复位后回到正视机位", reset.camera[2] > 1.5, `camera=${reset.camera.join(",")}`);

    await clickByBox('[data-bar="browse"]');
    await page.waitForTimeout(400);
    await clickByBox('[data-lens="region"]');
    await page.waitForTimeout(300);
    check("部位视角列出 9 个部位", (await bodyText(frame)).includes("头面") && (await bodyText(frame)).includes("足"));
    check("浏览顶栏陈列 5 个视角（症状/指南/部位/经络/穴位）", (await frame.locator("[data-lens]").count()) === 5,
      `lenses=${await frame.locator("[data-lens]").count()}`);
    check("「穴位/经络」从抽屉顶部进入（不再占用底栏）",
      (await frame.locator('[data-lens="point"], [data-lens="meridian"]').count()) === 2,
      `dup=${await frame.locator('[data-lens="point"], [data-lens="meridian"]').count()}`);

    // ---- 指南视角：病种 → 条目 → 指南卡 → 点穴位联动 ----
    await clickByBox('[data-lens="guideline"]');
    await page.waitForTimeout(400);
    check("指南视角列出病种（≥20）", (await frame.locator("[data-guideline-disease]").count()) >= 20,
      `${await frame.locator("[data-guideline-disease]").count()} 个病种`);
    await frame.locator('[data-guideline-disease="腰痛"]').first().click();
    await page.waitForTimeout(300);
    check("展开病种后列出指南条目", (await frame.locator("[data-guideline]").count()) >= 5,
      `${await frame.locator("[data-guideline]").count()} 条`);
    // 第一条可能是「总论」（无取穴），挑带穴位的那条
    await frame.locator('[data-guideline][data-has-points="1"]').first().click();
    await page.waitForTimeout(1600);
    check("打开指南卡", (await frame.locator("[data-guideline-card]").count()) === 1);
    const gCard = await frame.locator("[data-guideline-card]").innerText().catch(() => "");
    check("指南卡默认收起：先给取穴与展开入口（不铺全文）",
      /推荐取穴/.test(gCard) && /展开全文/.test(gCard) && !/疗程/.test(gCard), gCard.slice(0, 60));
    check("指南卡带 GRADE 徽章", (await frame.locator("[data-guideline-grade]").count()) === 1);
    const gMeta = await frame.evaluate(() => {
      const el = document.querySelector("[data-guideline-card]") as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const s = (window as any).__tcm?.snapshot();
      const lit = (s?.selected ?? []).map((c: string) => (window as any).__tcm?.screenOf(c)).filter(Boolean) as Array<{ x: number; y: number }>;
      const covered = lit.filter((p) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom).length;
      return {
        expanded: el.getAttribute("data-guideline-expanded"),
        areaPct: +((r.width * r.height) / (innerWidth * innerHeight) * 100).toFixed(1),
        lit: lit.length, covered,
      };
    });
    check("指南卡收起态面积 ≤12% 视口（不压住整具身体）",
      !!gMeta && gMeta.areaPct <= 12, JSON.stringify(gMeta));
    check("指南卡收起时至少有一个推荐穴在卡外可见",
      !!gMeta && gMeta.lit > 0 && gMeta.covered < gMeta.lit, JSON.stringify(gMeta));
    // 2026-11-26 核验：源表第 3 列是「症状及体征」，曾被当「证型」展示 258 行
    // 展开后才显示全文；先展开再断言字段语义
    await clickByBox("[data-guideline-toggle]");
    await page.waitForTimeout(400);
    const gExpanded = await frame.locator("[data-guideline-card]").innerText().catch(() => "");
    check("展开后显示全文（含疗程/症状及体征）",
      /疗程/.test(gExpanded) && /症状及体征/.test(gExpanded) && !/证型：/.test(gExpanded), gExpanded.slice(0, 60));
    check("指南卡没有把症状段塞进「中医病名」一行", !/中医病名[^\n]{60,}/.test(gExpanded));
    await clickByBox("[data-guideline-toggle]");
    await page.waitForTimeout(300);
    const gSnap = await snap(frame);
    // 指南推荐穴走 highlightedPoints（选中通道），不是 AI 通道
    check("选中指南后 3D 点亮其穴位", (gSnap?.selected.length ?? 0) >= 1, `lit=${gSnap?.selected.length ?? 0}`);
    await frame.locator("[data-guideline-point]").first().click();
    await page.waitForTimeout(600);
    check("点指南里的穴位 → 打开穴位卡", (await frame.locator("[data-callout]").count()) >= 1);
    await clickByBox('[data-close="guideline"]');
    await page.waitForTimeout(300);
    check("指南卡可关闭", (await frame.locator("[data-guideline-card]").count()) === 0);
    await clickByBox('[data-lens="region"]');
    await page.waitForTimeout(300);
    await frame.locator("button", { hasText: "头面" }).first().click();
    await page.waitForTimeout(600);
    const head = (await snap(frame))!;
    const gv20 = await isVisible(frame, "GV20");
    const st36 = await isVisible(frame, "ST36");
    // 79 = 头面 80 穴减去重复登记的 EX-HN3 印堂（不在 3D 里）
    check("选「头面」→ 过滤生效（scope=79，排除重复登记项）", head.scopeSize === 79, `scope=${head.scopeSize} visible=${head.visible}`);
    check("「头面」下头顶穴可见、小腿穴隐藏", gv20 && !st36, `GV20=${gv20} ST36=${st36}`);
    check("「头面」可见数少于全量", head.visible < all_before.visible, `${head.visible} < ${all_before.visible}`);
    await frame.locator('button:text-is("全部"):visible').first().click();
    await page.waitForTimeout(500);
    const all = (await snap(frame))!;
    check("点「全部」恢复", all.scopeSize === null && Math.abs(all.visible - reset.visible) <= 2,
      `visible=${all.visible} expect≈${reset.visible}`);

    // 区域取景：只隐藏别的穴位不够——背面区域在正视机位下会被朝向剔除挡掉，
    // 屏幕上只剩两三个点，用户就会说「点了没反应」。所以选区域必须连带取景。
    await frame.locator("button").filter({ hasText: "腰骶" }).first().click();
    await page.waitForTimeout(900);
    const low = (await snap(frame))!;
    const bl23 = await isVisible(frame, "BL23");
    check("选「腰骶」→ 过滤生效（scope=56）", low.scopeSize === 56, `scope=${low.scopeSize} visible=${low.visible}`);
    check("选「腰骶」→ 相机自动转到背面", low.camera[2] < -0.3, `camera=${low.camera.join(",")}`);
    check("选「腰骶」→ 该区穴位真的落在屏幕里（BL23）", bl23 === true);
    check("选「腰骶」→ 顶栏明示「只看：腰骶」", (await bodyText(frame)).includes("只看：腰骶"));

    await frame.locator("button").filter({ hasText: /^手\s*37$/ }).first().click();
    await page.waitForTimeout(900);
    const hand = (await snap(frame))!;
    const pc8 = await isVisible(frame, "PC8");
    check("选「手」→ 过滤生效（scope=37）", hand.scopeSize === 37, `scope=${hand.scopeSize} visible=${hand.visible}`);
    check("选「手」→ 相机拉近到手臂高度", hand.camera[2] < 1.0 && hand.camera[1] < 1.05, `camera=${hand.camera.join(",")}`);
    check("选「手」→ 手部穴位可见（PC8）", pc8 === true);

    // 范围内选中的穴不能被过滤藏掉：否则会出现「卡片在、引线指向空气」
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LU1" }));
    await page.waitForTimeout(900);
    check("范围外被选中的穴仍然可见（绕过 scope）", await isVisible(frame, "LU1"));
    check("卡片仍指向该穴", (await cardText(frame)).includes("LU1"));

    await frame.locator('button:text-is("全部"):visible').first().click();
    await page.waitForTimeout(700);
    const all2 = (await snap(frame))!;
    check("点「全部」恢复全量并回全景", all2.scopeSize === null && all2.camera[2] > 1.5,
      `scope=${all2.scopeSize} camera=${all2.camera.join(",")}`);

    // 范围互斥：从「部位」切到「症状」，部位过滤必须自动解除并给出说明
    await frame.locator('button', { hasText: "腰骶" }).first().click();
    await page.waitForTimeout(700);
    check("切视角前先建立了部位范围", (await snap(frame))?.scopeSize === 56);
    await clickByBox('[data-lens="symptom"]');
    await page.waitForTimeout(600);
    const afterLens = await snap(frame);
    check("切到症状 → 部位过滤自动解除", afterLens?.scopeSize === null, `scope=${afterLens?.scopeSize}`);
    const lensToast = await frame.evaluate(() => document.querySelector("[data-toast]")?.textContent ?? "");
    check("切视角给出说明（不静默改状态）", lensToast.includes("已解除"), lensToast || "no toast");

    await frame.locator('[data-view="back"]').first().click();
    await page.waitForTimeout(900);
    const back = (await snap(frame))!;
    check("「背」机位把相机转到背后", back.camera[2] < 0, `camera=${back.camera.join(",")}`);
    check("背面机位可见集合随之改变", back.visible !== all.visible, `${all.visible} → ${back.visible}`);
    await frame.locator('[data-view="front"]').first().click();
    await page.waitForTimeout(700);
    const front = (await snap(frame))!;
    check("「正」机位回到正面", front.camera[2] > 0, `camera=${front.camera.join(",")}`);

    // 自动剔除用「严格朝前的穴」验证：膻中（CV17，法线朝 +Z）正面可见、背面必须消失
    const cv17Front = await isVisible(frame, "CV17");
    await frame.locator('[data-view="back"]').first().click();
    await page.waitForTimeout(800);
    const cv17Back = await isVisible(frame, "CV17");
    check("正面时胸前穴可见、转到背面自动消失", cv17Front && !cv17Back, `front=${cv17Front} back=${cv17Back}`);
    check("背面时背部穴可见", await isVisible(frame, "BL23"), "");
    await frame.locator('[data-view="front"]').first().click();
    await page.waitForTimeout(600);

    // ---------- 5. 搜索与经脉导航 ----------
    console.log("\n[5] 搜索 / 经脉导航");
    if ((await frame.locator("[data-browse-panel]").count()) > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    await clickByBox('[data-bar="browse"]');
    await page.waitForTimeout(400);
    check("打开浏览抽屉", (await frame.locator("[data-browse-panel]").count()) === 1);

    await frame.locator("[data-browse-panel] input").fill("合谷");
    await page.waitForTimeout(350);
    check("汉字搜索命中合谷", (await frame.locator('[data-browse-panel] [data-browse-point="LI4"]').count()) > 0);
    await frame.locator('[data-browse-panel] [data-browse-point="LI4"]').first().click();
    await page.waitForTimeout(800);
    check("点搜索结果 → 弹出合谷卡", (await cardText(frame)).includes("LI4"));
    check("选中后抽屉自动收起", (await frame.locator("[data-browse-panel]").count()) === 0);

    if ((await frame.locator("[data-browse-panel]").count()) > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    await clickByBox('[data-bar="browse"]');
    await page.waitForTimeout(300);
    await frame.locator("[data-browse-panel] input").fill("hegu");
    await page.waitForTimeout(350);
    check("拼音搜索命中 LI4", (await frame.locator('[data-browse-panel] [data-browse-point="LI4"]').count()) > 0);
    await frame.locator("[data-browse-panel] input").fill("ST36");
    await page.waitForTimeout(350);
    check("编码搜索命中 ST36", (await frame.locator('[data-browse-panel] [data-browse-point="ST36"]').count()) > 0);
    // 别名搜索（甲乙经「一名X」已接线到搜索）
    await frame.locator("[data-browse-panel] input").fill("三阳五会");
    await page.waitForTimeout(350);
    check("别名搜索命中 GV20（百会 一名三阳五会）",
      (await frame.locator('[data-browse-panel] [data-browse-point="GV20"]').count()) > 0);

    await frame.locator("[data-browse-panel] input").fill("");
    await page.waitForTimeout(200);
    // 经络视角已挪到底栏（顶栏只留底栏没有的三个）→ 从底栏进
    await openLens("meridian");
    await page.waitForTimeout(300);
    await frame.locator('[data-meridian="LU"]').first().click();
    await page.waitForTimeout(900);
    const navLu = (await snap(frame))!;
    check("点经脉 → 聚焦本经", navLu.focusedMeridian === "LU", `focused=${navLu.focusedMeridian}`);
    check("经脉展开后列出本经穴位", (await frame.locator("[data-browse-panel] [data-browse-point]").count()) >= 11,
      `chips=${await frame.locator("[data-browse-panel] [data-browse-point]").count()}`);
    await clickByBox('[data-browse-panel] [data-browse-point="LU11"]');
    await page.waitForTimeout(800);
    check("从经脉列表点穴 → 弹出穴位卡", (await cardText(frame)).includes("LU11"));

    // 卡片开着时再开抽屉：左停靠要避开面板（leftInset），二者不能重叠
    if ((await frame.locator("[data-browse-panel]").count()) > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    await clickByBox('[data-bar="browse"]');
    await page.waitForTimeout(600);
    const geo = await frame.evaluate(() => {
      const c = document.querySelector("[data-callout]")?.getBoundingClientRect();
      const p = document.querySelector("[data-browse-panel]")?.getBoundingClientRect();
      if (!c || !p) return null;
      const ox = Math.max(0, Math.min(c.right, p.right) - Math.max(c.left, p.left));
      const oy = Math.max(0, Math.min(c.bottom, p.bottom) - Math.max(c.top, p.top));
      return { ox: Math.round(ox), oy: Math.round(oy), cardLeft: Math.round(c.left), panelRight: Math.round(p.right) };
    });
    check("卡片与导航抽屉不重叠", !!geo && (geo.ox === 0 || geo.oy === 0),
      geo ? `overlap=${geo.ox}x${geo.oy} cardLeft=${geo.cardLeft} panelRight=${geo.panelRight}` : "缺少元素");

    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    check("Esc 关闭抽屉", (await frame.locator("[data-browse-panel]").count()) === 0);

    // ---------- 6. 定位自测 ----------
    console.log("\n[6] 定位自测");
    await clickByBox('[data-bar="quiz"]');
    // 出题有 420ms 延迟 + 相机复位；headless 软件渲染会进一步拖慢，等元素出现而不是死等固定时长
    await frame.locator("[data-quiz-target]").first().waitFor({ timeout: 12000 }).catch(() => {});
    const quiz = frame.locator("[data-quiz-target]");
    check("点「自测」开始答题", (await quiz.count()) === 1);

    const target = await quiz.first().getAttribute("data-quiz-target");
    check("题目给出目标穴位", !!target, `target=${target}`);

    // 相机阻尼收敛需要几帧：等到「屏幕坐标 + 真实射线可点」同时成立再点
    let pos: { x: number; y: number } | null = null;
    let pickable = false;
    for (let i = 0; i < 8; i++) {
      if (!target) break;
      pos = await screenOf(frame, target);
      pickable = await frame.evaluate((c) => (window as any).__tcm?.isPickable(c) ?? false, target);
      if (pos && pickable) break;
      await page.waitForTimeout(300);
    }
    check("目标穴位在屏幕上可定位", !!pos, pos ? `@${Math.round(pos.x)},${Math.round(pos.y)}` : "screenOf 返回 null");
    check("目标穴位当前可点（射线校验）", pickable);

    if (pos && pickable) {
      await page.mouse.click(pos.x, pos.y);
      await page.waitForTimeout(700);
      const t = await bodyText(frame);
      check("点中目标穴 → 判定答对", t.includes("答对了"), t.split("\n").find((l) => l.includes("答")) ?? "");
      check("答对计入成绩 1/1", /1\/1\s*正确/.test(t.replace(/\s+/g, " ")), "");
      check("答题时不弹穴位卡（不泄题）", (await cardCount(frame)) === 0);
    }

    // 下一题后故意点错
    await frame.locator("button", { hasText: "下一题" }).first().click();
    await page.waitForTimeout(500);
    const target2 = await frame.locator("[data-quiz-target]").getAttribute("data-quiz-target");
    check("「下一题」换了新目标", !!target2 && target2 !== target, `${target} → ${target2}`);

    // 点空白：自测里也要有反馈（不能像卡死）
    await page.mouse.click(box.x + box.width - 30, box.y + box.height - 30);
    await page.waitForTimeout(500);
    let t2 = await bodyText(frame);
    check("自测中点空白给出反馈", t2.includes("没点中"), t2.split("\n").find((l) => l.includes("没点中")) ?? "");

    // 误点一个别的穴位：逐个候选试，直到命中一个真实存在的穴位
    let wrongLine = "";
    for (const code of ["ST36", "LI4", "GB20", "SP6", "CV4", "PC6", "LR3"]) {
      if (code === target2) continue;
      const p = await frame.evaluate((c) => {
        if (!(window as any).__tcm.isVisible(c)) return null;
        return (window as any).__tcm.screenOf(c);
      }, code);
      if (!p) continue;
      await page.mouse.click(p.x, p.y);
      await page.waitForTimeout(500);
      const txt = await bodyText(frame);
      const line = txt.split("\n").find((l) => l.includes("点到了")) ?? "";
      if (line) { wrongLine = line; break; }
    }
    check("点错穴位 → 提示点到了哪个穴", /点到了.+（[A-Z]/.test(wrongLine), wrongLine || "没有出现提示");

    // 题型切换：本地也要能出归经/穴类选择题
    // （回归 2026-12-01：原来只有 AI 调 start_quiz 才有选择题，自己点「自测」永远定位题）
    await clickByBox('[data-quiz-kind-btn="meridian"]');
    await page.waitForTimeout(500);
    const kindMer = await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind");
    const merOpts = await frame.locator("[data-quiz-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-quiz-option")));
    check("切「归经」→ 题型 meridian", kindMer === "meridian", String(kindMer));
    check("本地归经题 4 个选项且互不重复", merOpts.length === 4 && new Set(merOpts).size === 4, merOpts.join("/"));
    check("归经题题干点明「属于哪条经络」", (await bodyText(frame)).includes("属于哪条经络"));

    await clickByBox('[data-quiz-kind-btn="category"]');
    await page.waitForTimeout(500);
    const kindCat = await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind");
    const catOptN = await frame.locator("[data-quiz-option]").count();
    check("切「穴类」→ 题型 category", kindCat === "category", String(kindCat));
    check("本地穴类题有选项（≥4 类）", catOptN >= 4, `opts=${catOptN}`);

    // 回归：原来「下一题」固定走本地定位出题，选择题答完就退化成定位题
    const catOpt0 = await frame.locator("[data-quiz-option]").first().getAttribute("data-quiz-option");
    await clickByBox(`[data-quiz-option="${catOpt0}"]`);
    await page.waitForTimeout(400);
    await frame.locator("button", { hasText: "下一题" }).first().click();
    await page.waitForTimeout(500);
    const kindNext = await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind");
    const nextOptN = await frame.locator("[data-quiz-option]").count();
    check("「下一题」保持穴类题型（不退回定位题）",
      kindNext === "category" && nextOptN >= 4, `kind=${kindNext} opts=${nextOptN}`);

    await clickByBox('[data-quiz-kind-btn="location"]');
    await page.waitForTimeout(500);
    check("切回「定位」→ 无选项、题型 location",
      (await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind")) === "location"
      && (await frame.locator("[data-quiz-options]").count()) === 0);

    await frame.locator("button", { hasText: "结束" }).first().click();
    await page.waitForTimeout(400);
    check("「结束」退出自测", (await frame.locator("[data-quiz-target]").count()) === 0);

    // ---------- 7. 渲染上下文丢失与恢复 ----------
    console.log("\n[7] WebGL 上下文丢失 / 恢复");
    // 自校准基线：同视口同机位截画布区域，避免用绝对字节阈值（headless 走 SwiftShader，字节数会漂）
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height };
    const baselineBytes = (await page.screenshot({ clip })).length;

    await frame.evaluate(() => {
      const c = document.querySelector("canvas");
      const gl = c.getContext("webgl2") || c.getContext("webgl");
      (window as any).__lc = gl.getExtension("WEBGL_lose_context");
      (window as any).__lc.loseContext();
    });
    await page.waitForTimeout(900);
    check("上下文丢失 → 出现恢复遮罩", (await frame.locator("[data-gpu-lost]").count()) === 1);

    const framesBefore = await frame.evaluate(() => (window as any).__gpu?.frames ?? 0);
    await frame.evaluate(() => (window as any).__lc.restoreContext());

    // 确定性判据：帧计数必须增长（dirty-flag 不补画就是这个 bug 的根因）
    const recovered = await frame
      .waitForFunction((fb) => {
        const g = (window as any).__gpu;
        return !!g && !g.lost && g.frames > fb + 2;
      }, framesBefore, { timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    check("恢复后渲染循环自动补画（帧计数增长）", recovered, `frames ${framesBefore} → ${await frame.evaluate(() => (window as any).__gpu?.frames)}`);
    check("恢复后遮罩自动消失", (await frame.locator("[data-gpu-lost]").count()) === 0);

    await page.waitForTimeout(600);
    const restoredBytes = (await page.screenshot({ clip })).length;
    check("恢复后画面回来（像素量 ≥ 基线 60%）", restoredBytes >= baselineBytes * 0.6,
      `${Math.round(restoredBytes / 1024)}KB vs 基线 ${Math.round(baselineBytes / 1024)}KB`);

    // ---------- 8. 卡片头部不被视图组压住 ----------
    console.log("\n[8] 卡片与视图控件不冲突");
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(700);
    await clickCard("[data-callout] button:text-is(\"详情\")");
    await page.waitForTimeout(600);
    check("展开为大卡片", (await frame.locator('[data-callout-mode="expanded"]').count()) === 1);

    await clickCard("[data-callout] button:text-is(\"×\")");
    await page.waitForTimeout(400);
    check("点卡片 × 能关闭（未被右上按钮压住）", (await cardCount(frame)) === 0);

    // 名字不再用 3D sprite：单选穴时名字只在卡片里（名牌只服务 hover / 循行），因此不会重复
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI15" }));
    await page.waitForTimeout(800);
    const dupTags = await frame.evaluate(() =>
      [...document.querySelectorAll("[data-name-tag]")].filter((d) => d.getAttribute("data-tag-label") === "肩髃").length);
    check("选中穴位不再生成 3D 名字 sprite（同名名牌 ≤1 且不压穴）", dupTags <= 1, `tags=${dupTags}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // ---------- 9. 古籍与问答 ----------
    console.log("\n[9] 古籍抽屉 / AI 回答浮层");
    await page.evaluate(() => (window as any).__host.callTool("open_book", { classic_id: "zhenjiu_dajeng" }));
    await page.waitForTimeout(1200);
    t = await bodyText(frame);
    check("open_book 打开古籍抽屉", t.includes("针灸大成"));

    await page.evaluate(() => (window as any).__host.callTool("answer_question", {
      question: "头痛常用穴位", answer: "合谷与太冲为四关穴。", points: ["LI4", "LR3"],
    }));
    await page.waitForTimeout(900);
    t = await bodyText(frame);
    const ans = await snap(frame);
    check("answer_question 显示回答", t.includes("四关穴"));
    check("answer_question 点亮涉及穴位", (ans?.aiSelected.length ?? 0) >= 2, `aiSelected=${ans?.aiSelected.join(",")}`);
    check("AI 结果单独成条", (await frame.locator("[data-ai-bar]").count()) === 1);
    check("AI 结果条的穴位可点（逐个查看）",
      (await frame.locator("[data-ai-bar] [data-ai-point]").count()) >= 2,
      `ai-points=${await frame.locator("[data-ai-bar] [data-ai-point]").count()}`);
    await page.waitForTimeout(200);
    // 结果条上的穴位现在可点 → 用 aria-label 精确点 ×（否则 strict mode 命中 3 个按钮）
    await frame.locator('[data-ai-bar] [aria-label="清除 AI 结果"]').click();
    await page.waitForTimeout(400);
    check("点 × 清除 AI 结果条", (await frame.locator("[data-ai-bar]").count()) === 0);
    check("清除后 AI 高亮也消失", ((await snap(frame))?.aiSelected.length ?? -1) === 0);

    // 9b. 从穴位卡「古籍」跳原文：必须切到该条所在的书+卷，否则用户看到空页
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "ST36" }));
    await page.waitForTimeout(800);
    const expSt = frame.locator('[data-callout="ST36"] button:text-is("详情")').first();
    if (await expSt.count()) { await clickByBox('[data-callout="ST36"] button:text-is("详情")'); await page.waitForTimeout(300); }
    await clickByBox('[data-callout="ST36"] button:text-is("古籍")');
    await page.waitForTimeout(300);
    const openBtn = frame.locator('[data-callout="ST36"] button:has-text("打开《")').first();
    check("古籍 tab 有「打开原文」入口", (await openBtn.count()) === 1);
    await clickByBox('[data-callout="ST36"] button:has-text("打开《")');
    await page.waitForTimeout(1200);
    const selBook = await frame.locator("[data-book-select]").first().inputValue().catch(() => "");
    const selVol = await frame.locator("[data-vol-select]").first().inputValue().catch(() => "");
    check("跳转切到该条古籍所在书", selBook === "zhenjiu_dajeng", `book=${selBook}`);
    check("跳转切到该条古籍所在卷（不是默认卷一）", selVol === "6", `vol=${selVol}`);
    const drawerText = await bodyText(frame);
    check("跳转后原文页非空且含该穴条文", drawerText.includes("三裡") || drawerText.includes("三里"), drawerText.slice(0, 60));
    // 书架占右侧 35%：卡片右停靠必须让位，否则整张卡被压在书架下面
    const cardBox = await frame.locator("[data-callout]").first().boundingBox();
    const drawerBox = await frame.locator("[data-book-drawer]").first().boundingBox();
    check("书架打开时穴位卡不被压住",
      !!cardBox && !!drawerBox && cardBox.x + cardBox.width <= drawerBox.x + 1,
      cardBox && drawerBox ? `card.right=${Math.round(cardBox.x + cardBox.width)} drawer.left=${Math.round(drawerBox.x)}` : "box=null");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // ---------- 10. 数据接线（U1-U4） ----------
    console.log("\n[10] 数据接线：刺灸 / 配穴语义 / 骨度 / 奇穴");
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "GV20" }));
    await page.waitForTimeout(800);
    const expand = frame.locator('[data-callout] button:text-is("详情")').first();
    if (await expand.count()) { await clickByBox('[data-callout] button:text-is("详情")'); await page.waitForTimeout(300); }
    await page.waitForTimeout(300);
    let wiringText = await cardText(frame);
    check("详情显示古籍刺灸（刺入/灸）", /刺入|灸三/.test(wiringText), wiringText.slice(0, 80));

    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(800);
    const exp2 = frame.locator('[data-callout] button:text-is("详情")').first();
    if (await exp2.count()) { await clickByBox('[data-callout] button:text-is("详情")'); await page.waitForTimeout(300); }
    await clickByBox('[data-callout="LI4"] button:text-is("关系")');
    await page.waitForTimeout(400);
    wiringText = await cardText(frame);
    check("配伍带出处（治症總要）", wiringText.includes("治症總要"), wiringText.slice(0, 60));
    check("配伍标出主穴/复刺角色", wiringText.includes("主穴"), "");
    const more = frame.locator('[data-callout] button', { hasText: "展开全部" }).first();
    check("配穴可展开全部", (await more.count()) === 1);
    if (await more.count()) {
      await clickByBox('[data-callout] button:has-text("展开全部")');
      await page.waitForTimeout(300);
      check("展开后出现「收起」", (await cardText(frame)).includes("收起"));
    }

    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "ST14" }));
    await page.waitForTimeout(800);
    const exp3 = frame.locator('[data-callout] button:text-is("详情")').first();
    if (await exp3.count()) { await clickByBox('[data-callout] button:text-is("详情")'); await page.waitForTimeout(300); }
    check("骨度显示肋间隙（此前被丢弃的 19 条）", (await cardText(frame)).includes("肋间隙"), (await cardText(frame)).slice(0, 60));

    // 取穴步骤：体位注记（GB/T 12346-2021 注记）+ 定位关系按 ordinal 顺序
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI11" }));
    await page.waitForTimeout(800);
    const expLi11 = frame.locator('[data-callout] button:text-is("详情")').first();
    if (await expLi11.count()) { await clickByBox('[data-callout] button:text-is("详情")'); await page.waitForTimeout(300); }
    const li11Text = await cardText(frame);
    check("取穴步骤显示体位注记", li11Text.includes("取穴步骤") && li11Text.includes("屈肘90°"), li11Text.slice(0, 80));
    check("取穴步骤显示定位参照", li11Text.includes("尺泽(LU5)"), "");
    check("取穴步骤带 GB/T 条款来源", li11Text.includes("GB/T 12346-2021 §5.2.11"), "");
    const li11Steps = await frame.locator('[data-callout] [data-location-step]').count();
    check("取穴步骤逐条渲染（LI11=2）", li11Steps === 2, `steps=${li11Steps}`);
    check("取穴步骤容器存在", (await frame.locator('[data-callout] [data-location-steps]').count()) === 1, "");
    check("体位步骤带 data-step-kind 标记", (await frame.locator('[data-callout] [data-step-kind="posture"]').count()) === 1, "");

    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "ST36" }));
    await page.waitForTimeout(800);
    const expSt36 = frame.locator('[data-callout] button:text-is("详情")').first();
    if (await expSt36.count()) { await clickByBox('[data-callout] button:text-is("详情")'); await page.waitForTimeout(300); }
    const st36Text = await cardText(frame);
    check("取穴步骤含骨度分寸", st36Text.includes("从犊鼻(ST35)下3寸"), st36Text.slice(0, 80));
    check("取穴步骤含连线参照", st36Text.includes("沿犊鼻（ST35）—解溪（ST41）连线"), "");

    if ((await frame.locator("[data-browse-panel]").count()) === 0) {
      await clickByBox('[data-bar="browse"]');
      await page.waitForTimeout(300);
    }
    await openLens("point");
    await page.waitForTimeout(400);
    const browseText = await frame.evaluate(() => document.querySelector("[data-browse-panel]")?.textContent ?? "");
    check("浏览出现「经外奇穴」分组", browseText.includes("经外奇穴"), "");
    check("奇穴可点到（EX-HN1）", (await frame.locator('[data-browse-panel] [data-browse-point="EX-HN1"]').count()) > 0);

    // ---------- 11. UI 侧剩余接线（U6 卡片段 / U7 病名 / U8 印堂去重） ----------
    console.log("\n[11] 八脉·络脉 / 古籍病名 / 重复穴位");

    // U6：络穴 LU7 同时有「八脉 通任脉」与「络脉」
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LU7" }));
    await page.waitForTimeout(800);
    const lu7Detail = frame.locator('[data-callout] button:text-is("详情")').first();
    if (await lu7Detail.count()) { await clickByBox('[data-callout] button:text-is("详情")'); await page.waitForTimeout(300); }
    await page.waitForTimeout(300);
    let lu7Text = await cardText(frame);
    check("八脉交会显示「通任脉」", lu7Text.includes("通任脉"), lu7Text.slice(0, 60));
    check("络脉显示「别走手阳明」", lu7Text.includes("别走手阳明"), "");

    // U7：症状视角分两组，病名可点并高亮
    if ((await frame.locator("[data-browse-panel]").count()) === 0) {
      await clickByBox('[data-bar="browse"]');
      await page.waitForTimeout(300);
    }
    await clickByBox('[data-lens="symptom"]');
    await page.waitForTimeout(400);
    const symText = await frame.evaluate(() => document.querySelector("[data-browse-panel]")?.textContent ?? "");
    check("症状视角分「常见症状 / 古籍病名」两组",
      symText.includes("常见症状") && symText.includes("古籍病名"), symText.slice(0, 40).replace(/\s+/g, ""));
    const diseaseCount = await frame.locator("[data-disease]").count();
    check("古籍病名列出来源数据（≥100 方）", diseaseCount >= 100, `count=${diseaseCount}`);
    await frame.locator('[data-disease="dcd-003"]').first().click();
    await page.waitForTimeout(700);
    const dz = (await snap(frame))!;
    check("点病名 → 高亮该方穴位", dz.selected.length >= 2, `selected=${dz.selected.join(",")}`);
    check("病名详情显示出处（治症總要）", (await frame.evaluate(() => document.querySelector("[data-browse-panel]")?.textContent ?? "")).includes("治症總要"));

    // U8：印堂重复项从浏览/3D 消失（GV24+ 保留）
    await openLens("point");
    await page.waitForTimeout(300);
    await frame.locator("[data-browse-panel] input").fill("印堂");
    await page.waitForTimeout(500);
    const hallCodes = await frame.evaluate(() =>
      [...document.querySelectorAll("[data-browse-point]")].map((e) => e.getAttribute("data-browse-point")),
    );
    check("搜「印堂」只出 GV24+（EX-HN3 已登记为重复）",
      hallCodes.length === 1 && hallCodes[0] === "GV24+", JSON.stringify(hallCodes));
    const mk = await frame.evaluate(() => {
      const codes: string[] = window.__tcm.snapshot().codes ?? [];
      return { hasDup: codes.includes("EX-HN3"), hasCanon: codes.includes("GV24+"), n: codes.length };
    });
    check("3D 不再渲染重复的 EX-HN3（保留 GV24+）", !mk.hasDup && mk.hasCanon, JSON.stringify(mk));

    // ---------- 12. AI 参数不再被前端丢弃 ----------
    console.log("\n[12] AI 参数接线：initial_view / highlight colors / highlight_terms");

    // initial_view: "back" → 相机转到背面
    await frame.locator('[data-view="front"]').first().click();
    await page.waitForTimeout(600);
    await page.evaluate(() => (window as any).__host.callTool("open_acupuncture_app", { initial_view: "back" }));
    await page.waitForTimeout(900);
    const iv = (await snap(frame))!;
    check("open_acupuncture_app 的 initial_view 生效", iv.camera[2] < 0, `camera=${iv.camera.join(",")}`);

    // highlight_points.colors → 逐穴颜色
    await page.evaluate(() => (window as any).__host.callTool("highlight_points", {
      codes: ["LI4", "ST36"], colors: { LI4: "#ff0000", ST36: "#00ff88" },
    }));
    await page.waitForTimeout(700);
    const pc = await frame.evaluate(() => window.__tcm.snapshot().pointColors ?? {});
    check("highlight_points.colors 生效（逐穴颜色）",
      Object.keys(pc).includes("LI4") && Object.keys(pc).includes("ST36"), JSON.stringify(pc));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // open_book 打开新阅读器（卷六），highlight_terms 生效
    await page.evaluate(() => (window as any).__host.callTool("open_book", {
      book_id: "zhenjiu_dajeng", volume: 6, highlight_terms: ["頭痛"],
    }));
    await page.waitForTimeout(2200);
    const reader = await frame.evaluate(() => {
      const bookSel = document.querySelector("[data-book-select]") as HTMLSelectElement | null;
      const volSel = document.querySelector("[data-vol-select]") as HTMLSelectElement | null;
      const text = document.body.innerText;
      return {
        books: bookSel ? [...bookSel.options].map((o) => o.textContent) : [],
        vols: volSel ? [...volSel.options].map((o) => o.textContent) : [],
        marks: document.querySelectorAll("mark.highlight").length,
        hasAnchorComment: text.includes("anchor:"),
        hasExcerptNote: text.includes("本页为") || text.includes("白话摘要"),
        chars: text.length,
        sample: text.replace(/\s+/g, " ").slice(0, 120),
      };
    });
    check("古籍阅读器列出全部 6 部书", reader.books.length === 6, JSON.stringify(reader.books));
    check("阅读器有卷目录且卷六存在", reader.vols.includes("卷六"), JSON.stringify(reader.vols.slice(0, 3)));
    check("正文是原文（无 anchor 注释/摘录说明）", !reader.hasAnchorComment && !reader.hasExcerptNote);
    check("open_book.highlight_terms 在原文里生效", reader.marks > 0, `marks=${reader.marks}`);
    check("卷六正文体量合理（>5000 字）", reader.chars > 5000, `chars=${reader.chars}`);

    const readerStyle = await frame.evaluate(() => {
      const meta = document.querySelector("[data-book-meta]")?.textContent ?? "";
      const toc = document.querySelector("[data-book-toc]");
      const body = document.querySelector(".book-reader") as HTMLElement | null;
      const cs = body ? getComputedStyle(body) : null;
      const h2 = body?.querySelector("h2");
      const link = body?.querySelector("a.point-link") as HTMLElement | null;
      const tocItems = toc ? toc.querySelectorAll("[data-book-toc-item]").length : 0;
      return {
        meta,
        tocItems,
        fontSize: cs ? parseFloat(cs.fontSize) : 0,
        lineHeight: cs ? parseFloat(cs.lineHeight) : 0,
        maxWidth: cs ? parseFloat(cs.maxWidth) : 0,
        h2Font: h2 ? parseFloat(getComputedStyle(h2).fontSize) : 0,
        h2Family: h2 ? getComputedStyle(h2).fontFamily : "",
        linkColor: link ? getComputedStyle(link).color : "",
        overflow: body ? body.scrollWidth - body.clientWidth : 0,
        progressHook: !!document.querySelector("[data-book-progress]"),
      };
    });
    check("阅读器头部有书名/朝代·作者/卷次", /针灸大成/.test(readerStyle.meta) && /明/.test(readerStyle.meta) && /杨继洲/.test(readerStyle.meta) && /第 6 卷/.test(readerStyle.meta),
      readerStyle.meta);
    check("阅读器有卷内目录（篇名 chips）", readerStyle.tocItems >= 2, `toc=${readerStyle.tocItems}`);
    check("阅读版式：≥15px / 行高 ≥1.9 / 版心 ≤760px",
      readerStyle.fontSize >= 15 && readerStyle.lineHeight / readerStyle.fontSize >= 1.9 && readerStyle.maxWidth <= 760,
      `font=${readerStyle.fontSize} lh=${readerStyle.lineHeight} max=${readerStyle.maxWidth}`);
    check("篇名 ≥19px 且用宋体（不是浏览器默认 21px 无衬线）",
      readerStyle.h2Font >= 19 && /Songti|Noto Serif/.test(readerStyle.h2Family),
      `h2=${readerStyle.h2Font} ${readerStyle.h2Family}`);
    check("穴位链接有自定义颜色（不是默认蓝）", readerStyle.linkColor !== "rgb(0, 0, 238)", readerStyle.linkColor);
    check("阅读器无横向溢出", readerStyle.overflow <= 1, `overflow=${readerStyle.overflow}`);
    check("阅读进度钩子存在", readerStyle.progressHook);

    // 换书：选《针灸甲乙经》→ 卷目录换成 15 卷
    await frame.locator("[data-book-select]").selectOption("zhenjiu_jiaji");
    await page.waitForTimeout(1600);
    const jiayi = await frame.evaluate(() => {
      const volSel = document.querySelector("[data-vol-select]") as HTMLSelectElement | null;
      return { vols: volSel ? [...volSel.options].map((o) => o.textContent) : [], text: document.body.innerText.slice(0, 400) };
    });
    check("换书后卷目录随之变化（甲乙经 15 卷）", jiayi.vols.length === 15, `vols=${jiayi.vols.length}`);
    check("换书后正文确实换成甲乙经（繁体原文）", /甲乙|主之|黃帝/.test(jiayi.text));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // ---------- 13. 经络卡（横版经卷） ----------
    console.log("\n[13] 经络卡：经卷 / 时辰 / 病候 / 表里 / 奇经");
    if ((await frame.locator("[data-browse-panel]").count()) === 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }
    // 底栏「经络」是入口（不是图层开关）：点它 → 抽屉 + 经络视角 + 列表
    if ((await frame.locator("[data-browse-panel]").count()) > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
    }
    await openLens("meridian");
    await page.waitForTimeout(500);
    check("底栏「经络」打开浏览抽屉并切到经络视角",
      (await frame.locator("[data-browse-panel]").count()) === 1
      && (await frame.locator('[data-meridian="LU"]').count()) === 1);
    await frame.locator('[data-meridian="LU"]').first().click();
    await page.waitForTimeout(1000);
    check("选中经络 → 出现横版经卷", (await frame.locator('[data-meridian-scroll][data-meridian-id="LU"]').count()) === 1);
    const scrollGeo = await frame.evaluate(() => {
      const el = document.querySelector("[data-meridian-scroll]") as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const bar = document.querySelector("[data-bottom-bar]")?.getBoundingClientRect();
      return { h: r.height, bottom: r.bottom, barTop: bar?.top ?? innerHeight, vh: innerHeight,
        left: r.left, right: r.right, w: r.width, vw: innerWidth };
    });
    check("经卷高度约 2×（≥ min(520, 60vh)）且不压底栏",
      !!scrollGeo && scrollGeo.h >= Math.min(520, scrollGeo.vh * 0.6) && scrollGeo.bottom <= scrollGeo.barTop + 1,
      JSON.stringify(scrollGeo));
    check("经卷收窄到右下角（宽 ≤600、左边缘不压人体中心）",
      !!scrollGeo && scrollGeo.w <= 600 && scrollGeo.left >= scrollGeo.vw * 0.45 && scrollGeo.right >= scrollGeo.vw - 20,
      JSON.stringify(scrollGeo));
    check("图层开关移到右上视图组（穴标 / 经线）",
      (await frame.locator('[data-layer="points"]').count()) === 1
      && (await frame.locator('[data-layer="meridians"]').count()) === 1);
    const scrollText = await frame.evaluate(() =>
      (document.querySelector("[data-meridian-scroll]")?.textContent ?? "").replace(/\s+/g, " "));
    check("经卷显示流注时辰（寅 03–05）", scrollText.includes("寅时") && scrollText.includes("03–05"), scrollText.slice(0, 40));
    check("经卷显示表里经", scrollText.includes("表里") && scrollText.includes("手阳明大肠经"));
    check("经卷显示属络（属肺·络大肠）", scrollText.includes("属肺") && scrollText.includes("络大肠"));
    check("经卷分「是动则病 / 所生病」两段",
      scrollText.includes("是动则病") && scrollText.includes("所生病") && scrollText.includes("是動則病肺脹滿"));
    check("经卷列出本经 11 穴且按穴序",
      (await frame.locator("[data-meridian-point]").count()) === 11
      && (await frame.locator('[data-meridian-point="LU1"]').count()) === 1);

    // 经卷点穴 → 开卡
    await clickByBox('[data-meridian-point="LU7"]');
    await page.waitForTimeout(900);
    check("经卷里点穴直接开卡", (await cardText(frame)).includes("LU7"));
    const noOverlap = await frame.evaluate(() => {
      const c = document.querySelector("[data-callout]")?.getBoundingClientRect();
      const m = document.querySelector("[data-meridian-scroll]")?.getBoundingClientRect();
      return c && m ? c.bottom <= m.top + 1 : false;
    });
    check("卡片自动让位，不被经卷压住", noOverlap);

    // 表里经切换
    await clickByBox("[data-paired]");
    await page.waitForTimeout(900);
    check("点「表里」切到相表里的经", (await frame.locator('[data-meridian-scroll][data-meridian-id="LI"]').count()) === 1);

    // 奇经：不显示十二经病候
    await page.evaluate(() => (window as any).__host.callTool("trace_meridian", { meridian_id: "CHONG" }));
    await page.waitForTimeout(900);
    const vesselText = await frame.evaluate(() =>
      (document.querySelector("[data-meridian-scroll]")?.textContent ?? "").replace(/\s+/g, " "));
    check("奇经显示所辖穴位（冲脉 12 穴）", vesselText.includes("冲脉") && vesselText.includes("12 穴"), vesselText.slice(0, 40));
    check("奇经不伪造十二经病候", !vesselText.includes("是动则病"));
    await clickByBox('[data-close="meridian"]');
    await page.waitForTimeout(400);
    check("关闭经卷（26×26 热区可点）", (await frame.locator("[data-meridian-scroll]").count()) === 0);

    // ---------- 13b. 本轮六项 UI 修复（docs/design/23） ----------
    console.log("\n[13b] 标记比例 / 同配色 / 选中光环 / 循行 / 单列经卷 / 分类 / 卡片按钮");
    // 清场：关面板、清选中、相机复位——颜色与尺寸断言要在稳定态下做
    if ((await frame.locator("[data-browse-panel]").count()) > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    await page.keyboard.press("Escape");
    await frame.locator("button", { hasText: "⟲" }).first().click();
    await frame.locator('[data-view="front"]').first().click();
    await page.waitForTimeout(800);

    const sz = await snap(frame);
    check("穴位球半径 ×1.3（0.0047，原 0.0036）", sz?.markerRadius === 0.0047, `r=${sz?.markerRadius}`);
    check("经络线改为有厚度的管（≥0.002；旧 linewidth 被 WebGL 忽略恒 1px）",
      (sz?.lineRadius ?? 0) >= 0.002, `r=${sz?.lineRadius}`);
    check("默认态所有经管同半径（粗细一致，不再忽粗忽细）",
      !!sz && sz.lineRadius === sz.lineRadiusMax, `r=${sz?.lineRadius}/${sz?.lineRadiusMax}`);
    check("每段经管两端都有端帽（断点收口）",
      !!sz && sz.lineSegments > 0 && sz.tubeCaps === sz.lineSegments * 2,
      `segments=${sz?.lineSegments} caps=${sz?.tubeCaps}`);
    check("经络管贴肤：数据顶点离皮肤 med≤0.001（改前恒 4mm 悬空）",
      (sz?.skinDistance?.med ?? 1) <= 0.001, `skin=${JSON.stringify(sz?.skinDistance)}`);

    // 同配色：取样多个经的穴位（只取当前可见的那些——朝向剔除会让背面的取不到色）
    const col = await frame.evaluate(() => {
      const t = (window as any).__tcm;
      const s = t.snapshot();
      const codes = ["LU9", "LU5", "HT7", "PC6", "ST36", "SP6", "GB34", "LR3", "KI3", "BL40", "GV20", "CV12"];
      const colors: Record<string, string> = {};
      for (const c of codes) { const v = t.colorOf(c); if (v) colors[c] = v; }
      return { colors, ai: s.pointColors ?? {}, aiSet: s.aiSelected ?? [] };
    });
    // AI 分色 / AI 结果的穴不参与「本经配色」断言（它们本来就是按语义上色的）
    const sampled = Object.entries(col.colors).filter(([c]) => !col.ai[c] && !col.aiSet.includes(c));
    check("肺经穴位用本经青（#65d9eb）", col.colors["LU9"] === "#65d9eb", JSON.stringify(col.colors));
    check("不同经络的穴位颜色互不相同（不再统一墨绿 #4e958b）",
      new Set(sampled.map(([, v]) => v)).size >= 3 && sampled.every(([, v]) => v !== "#4e958b"),
      JSON.stringify(sampled));

    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(900);
    const selSnap = await snap(frame);
    check("选中穴发光而不是白圈（晕数 = 1）", (selSnap?.rings ?? 0) === 1, `rings=${selSnap?.rings}`);
    check("晕尺寸 ≤0.0141（原来白圈 0.024 且中心是空的）", (selSnap?.glowSize ?? 1) <= 0.0141, `glow=${selSnap?.glowSize}`);
    const compactBtns = await frame.evaluate(() => {
      const c = document.querySelector('[data-callout-mode="compact"]');
      return c ? [...c.querySelectorAll("button")].map((b) => (b.textContent ?? "").trim()) : null;
    });
    check("紧凑卡有「详情」+ 本经上一穴/下一穴",
      !!compactBtns && compactBtns.includes("详情")
        && (await frame.locator('[data-callout-mode="compact"] [data-nav-prev]').count()) === 1
        && (await frame.locator('[data-callout-mode="compact"] [data-nav-next]').count()) === 1,
      JSON.stringify(compactBtns));
    // 卡片不再是死胡同：LI4 是手阳明第 4 穴，下一穴应是 LI5 阳溪
    const cardSub = await frame.evaluate(() => document.querySelector('[data-callout="LI4"]')?.textContent ?? "");
    check("卡片显示本经序位（第 4 穴 / 共 20 穴）", cardSub.includes("第 4 穴") && cardSub.includes("20"), cardSub.slice(0, 40));
    await clickByBox('[data-callout-mode="compact"] [data-nav-next]');
    await page.waitForTimeout(700);
    const navSnap = await snap(frame);
    check("下一穴跳到同经 LI5", navSnap?.selected.includes("LI5") ?? false, `selected=${navSnap?.selected.join(",")}`);

    // 卡片避让锚点：宽屏与窄屏各测一次
    const overlapAt = async (w: number, h: number) => {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(1000);
      await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "ST25" }));
      await page.waitForTimeout(800);
      if (await frame.locator('[data-callout] button:text-is("详情")').count()) {
        await clickByBox('[data-callout] button:text-is("详情")');
      }
      await page.waitForTimeout(700);
      return frame.evaluate(() => {
        const c = document.querySelector("[data-callout]")?.getBoundingClientRect();
        const a = (window as any).__tcm?.screenOf("ST25");
        if (!c || !a) return { ok: false, why: "no rect" };
        const pad = 8;
        const hit = a.x > c.left - pad && a.x < c.right + pad && a.y > c.top - pad && a.y < c.bottom + pad;
        return { ok: !hit, card: [Math.round(c.left), Math.round(c.top), Math.round(c.width)], anchor: [Math.round(a.x), Math.round(a.y)] };
      });
    };
    const ov1280 = await overlapAt(1280, 820);
    check("1280×820：展开卡不遮住穴位", ov1280.ok, JSON.stringify(ov1280));
    const ov900 = await overlapAt(900, 700);
    check("900×700（窄）：展开卡仍不遮住穴位", ov900.ok, JSON.stringify(ov900));
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.waitForTimeout(700);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // 循行：底栏入口已移除，改在经卷卷首
    await page.evaluate(() => (window as any).__host.callTool("trace_meridian", { meridian_id: "LU" }));
    await page.waitForTimeout(900);
    const barText2 = await frame.evaluate(() => document.querySelector("[data-bottom-bar]")?.textContent ?? "");
    check("底栏不再有「循行」（入口移入经卷）", !barText2.includes("循行"), barText2.replace(/\s+/g, " "));
    check("经卷卷首出现「循行」按钮", (await frame.locator("[data-trace-toggle]").count()) === 1);
    const scrollHBefore = await frame.evaluate(() =>
      document.querySelector("[data-meridian-scroll]")?.getBoundingClientRect().height ?? 0);
    await clickByBox("[data-trace-toggle]");
    await page.waitForTimeout(800);
    const tr1 = await snap(frame);
    check("循行启动：traceId=LU 且至少点亮第 1 穴",
      tr1?.traceId === "LU" && (tr1?.selected.length ?? 0) >= 1, `trace=${tr1?.traceId} lit=${tr1?.selected.length}`);
    const scrollHAfter = await frame.evaluate(() =>
      document.querySelector("[data-meridian-scroll]")?.getBoundingClientRect().height ?? 0);
    check("循行不缩经卷高度（经卷在右侧，不压人体）",
      scrollHBefore > 0 && Math.abs(scrollHAfter - scrollHBefore) <= 1,
      `before=${scrollHBefore} after=${scrollHAfter}`);
    await page.waitForTimeout(3800);
    const tr2 = await snap(frame);
    check("循行按穴序自动推进（3.8s 内 ≥3 穴）", (tr2?.selected.length ?? 0) >= 3, `lit=${tr2?.selected.length}`);
    check("循行时经管加粗（半径 → 0.0046，比聚焦 0.0034 更粗一圈）", (tr2?.lineRadiusMax ?? 0) >= 0.0045, `r=${tr2?.lineRadiusMax}`);
    check("循行不是白色粗线：管材质颜色 = 本经色 #65d9eb", tr2?.lineColor === "#65d9eb", `color=${tr2?.lineColor}`);
    check("循行只给当前穴一张点名牌（走过的穴不再挂名字）",
      (tr2?.nameTags ?? []).filter((k: string) => k === "trace-current").length === 1,
      `tags=${JSON.stringify(tr2?.nameTags)}`);
    check("循行起点/终点各有一张名牌（起 / 止）",
      ["trace-start", "trace-end"].every((k) => (tr2?.nameTags ?? []).includes(k)),
      `tags=${JSON.stringify(tr2?.nameTags)}`);
    const traceTag = await frame.evaluate(() => {
      const el = document.querySelector('[data-name-tag][data-tag-kind="trace"]') as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const c = document.querySelector('[data-tag-leader="trace-current"] circle') as SVGCircleElement | null;
      const a = c ? { x: +c.getAttribute("cx")!, y: +c.getAttribute("cy")! } : null;
      return {
        h: r.height, font: parseFloat(getComputedStyle(el).fontSize),
        dist: a ? Math.hypot(r.left + r.width / 2 - a.x, r.top + r.height / 2 - a.y) : 9999,
        overlap: [...document.querySelectorAll("[data-name-tag]")].filter((e) => e !== el).some((e) => {
          const b = e.getBoundingClientRect();
          return !(r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom);
        }),
      };
    });
    check("循行当前穴名牌 ≥36px / ≥16px、近场（≤120px）且不与起止牌重叠",
      !!traceTag && traceTag.h >= 36 && traceTag.font >= 16 && traceTag.dist <= 120 && !traceTag.overlap,
      JSON.stringify(traceTag));
    check("循行方向随时间推进（当前穴码在变）", tr2?.traceCode !== tr1?.traceCode,
      `${tr1?.traceCode} → ${tr2?.traceCode}`);
    const traceBar = await frame.evaluate(() => document.querySelector("[data-trace-bar]")?.textContent ?? "");
    check("经卷显示循行进度与当前穴", /循行 \d+ \/ 11/.test(traceBar), traceBar.replace(/\s+/g, " ").slice(0, 36));
    const courseTxt = await frame.evaluate(() => document.querySelector('[data-section="course"]')?.textContent ?? "");
    check("循行时自动展开「循行原文」（灵枢·经脉）",
      courseTxt.includes("起於中焦") || courseTxt.includes("肺手太陰之脈"), courseTxt.replace(/\s+/g, " ").slice(0, 30));
    check("经卷里走过的穴位高亮（与 3D 同步）",
      (await frame.locator('[data-meridian-point][data-lit="1"]').count()) >= 3);
    // 暂停 / 单步 / 停止：自动播放不能停在某一穴，学习者跟不上就白看
    // 先停掉上面那轮（已走完全经），重新启动后在 620ms 内暂停，才测得出「单步 +1」
    await clickByBox("[data-trace-stop]");
    await page.waitForTimeout(400);
    check("点「停止」退出循行", (await snap(frame))?.traceId === null);
    await clickByBox("[data-trace-toggle]"); // 重新开始
    await page.waitForTimeout(400);
    // headless 下一次点击可能已经走完整条经；用「上一穴」单步，既验证手动单步，也自动暂停
    await clickByBox("[data-trace-prev]");
    await page.waitForTimeout(300);
    const litPaused = (await snap(frame))?.selected.length ?? 0;
    await page.waitForTimeout(1300);
    const trPaused = await snap(frame);
    check("暂停后进度冻结（trace 仍保留）", (trPaused?.selected.length ?? 0) === litPaused && trPaused?.traceId === "LU",
      `lit=${trPaused?.selected.length} before=${litPaused} trace=${trPaused?.traceId}`);
    await clickByBox("[data-trace-next]");
    await page.waitForTimeout(300);
    check("单步前进一穴（手动时自动暂停）",
      ((await snap(frame))?.selected.length ?? 0) === litPaused + 1,
      `lit=${(await snap(frame))?.selected.length} before=${litPaused}`);
    await clickByBox("[data-trace-stop]");
    await page.waitForTimeout(300);

    // 单列经卷：四个折叠分区，无左右两列
    const sections = await frame.evaluate(() => [...document.querySelectorAll("[data-section]")].map((s) => s.getAttribute("data-section")));
    check("经卷改单列分区（循行原文/是动/所生病/络脉/穴序）",
      ["course", "movement", "generated", "luo", "points"].every((k) => sections.includes(k)), JSON.stringify(sections));
    const noCols = await frame.evaluate(() => {
      const el = document.querySelector("[data-meridian-scroll]");
      if (!el) return false;
      // 旧版主体是「左病候 / 右穴序」两列：高 >100px 的横向 flex 容器
      const wide = [...el.querySelectorAll("div")].filter((d) => {
        const cs = getComputedStyle(d);
        return cs.display === "flex" && cs.flexDirection === "row"
          && d.children.length >= 2 && d.getBoundingClientRect().height > 100;
      });
      return wide.length === 0;
    });
    check("经卷内没有左右两列主体（单列纵向）", noCols);
    await frame.locator('[data-section="generated"] button').first().scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(200);
    await clickByBox('[data-section="generated"] button');
    await page.waitForTimeout(300);
    check("点「所生病」展开病候正文",
      ((await frame.evaluate(() => document.querySelector('[data-meridian-scroll]')?.textContent ?? "")).includes("是主")));

    // 浏览分类：十二正经 / 任督二脉 / 奇经八脉 / 十五络脉
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    if ((await frame.locator("[data-browse-panel]").count()) > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    await openLens("meridian");
    await page.waitForTimeout(600);
    const cats = await frame.evaluate(() => [...document.querySelectorAll("[data-mercat]")].map((b) => (b.textContent ?? "").trim()));
    check("经络视角分四类且计数来自数据（12/2/6/15）",
      cats.join("|") === "十二正经 12|任督二脉 2|奇经八脉 6|十五络脉 15", cats.join("|"));
    await frame.locator('[data-mercat="luo"]').click();
    await page.waitForTimeout(400);
    const luoText = await frame.evaluate(() => document.querySelector("[data-browse-panel]")?.textContent ?? "");
    check("十五络脉 15 条（SP4 公孙与 SP21 大包不再互相覆盖）",
      (await frame.locator("[data-luo]").count()) === 15 && luoText.includes("大包") && luoText.includes("列缺"));
    await frame.locator('[data-luo="LUO-LU"]').click();
    await page.waitForTimeout(900);
    check("点络脉 → 打开其络穴（手太阴络脉 → 列缺 LU7）", (await cardText(frame)).includes("LU7"));

    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    await openLens("meridian");
    await page.waitForTimeout(500);
    await frame.locator('[data-mercat="vessel"]').click();
    await page.waitForTimeout(300);
    check("奇经八脉 6 条", (await frame.locator("[data-vessel]").count()) === 6);
    await frame.locator('[data-vessel="CHONG"]').click();
    await page.waitForTimeout(1000);
    const vs = await snap(frame);
    check("选奇经 → 点亮所辖 12 穴（原来屏幕上什么都不亮）",
      (vs?.selected.length ?? 0) === 12, `selected=${vs?.selected.length}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    if ((await frame.locator("[data-browse-panel]").count()) > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
    }
    await frame.locator("button", { hasText: "⟲" }).first().click();
    await frame.locator('[data-view="front"]').first().click();
    await page.waitForTimeout(600);

    // ---------- 14. AI 侧：查穴 / 全字段 / 配穴 / 古籍 / 区域 ----------
    console.log("\n[14] AI 侧工具：search_points / query_point / get_combination / get_classic_text / query_by_region");
    const tool = async (name: string, args: any) =>
      page.evaluate(([n, a]: any) => (window as any).__host.callTool(n, a), [name, args]);

    const sTrad = await tool("search_points", { q: "陽陵泉" });
    check("search_points 认繁体输入（陽陵泉 → GB34）",
      sTrad?.structuredContent?.matches?.[0]?.code === "GB34", JSON.stringify(sTrad?.structuredContent?.matches?.map((m: any) => m.code)));

    const sPinyin = await tool("search_points", { q: "hegu" });
    check("search_points 认拼音（hegu → LI4）", sPinyin?.structuredContent?.matches?.[0]?.code === "LI4");

    const sAmbig = await tool("search_points", { q: "冲阳" });
    const ambCodes = (sAmbig?.structuredContent?.matches ?? []).map((m: any) => m.code).sort();
    check("重名/别名冲突全部返回并标注",
      ambCodes.includes("ST42") && ambCodes.includes("LI20") && sAmbig?.structuredContent?.ambiguous === true,
      JSON.stringify(ambCodes));

    const qp = await tool("query_point", { code: "LI4" });
    const qpSc = qp?.structuredContent ?? {};
    check("query_point 带现代主治（含页码）",
      !!qpSc.indicationsModern?.text && qpSc.indicationsModern.page > 0, JSON.stringify(qpSc.indicationsModern)?.slice(0, 60));
    check("query_point 带多书古籍（按书分组 ≥3 部）",
      Object.keys(qpSc.classics?.byBook ?? {}).length >= 3, JSON.stringify(Object.keys(qpSc.classics?.byBook ?? {})));

    const qpLu7 = await tool("query_point", { code: "LU7" });
    const lu7Sc = qpLu7?.structuredContent ?? {};
    check("query_point 带八脉（通任脉）", lu7Sc.confluent?.vesselName === "任脉", JSON.stringify(lu7Sc.confluent));
    check("query_point 带络脉", String(lu7Sc.luo?.connection ?? "").includes("别走"), String(lu7Sc.luo?.connection));
    check("query_point 带本经病候原文", String(lu7Sc.meridianChannel?.text ?? "").includes("是動則病"));

    const comboS = await tool("get_combination", { disease: "中风" });
    check("get_combination 认简体病名（中风 ≥1 方）",
      (comboS?.structuredContent?.combinations?.length ?? 0) >= 1, `n=${comboS?.structuredContent?.combinations?.length}`);
    const comboP = await tool("get_combination", { point_code: "LI4" });
    check("get_combination 支持按穴反查", (comboP?.structuredContent?.combinations?.length ?? 0) >= 5);

    const ct = await tool("get_classic_text", { point_code: "LI4" });
    const ctBooks = [...new Set((ct?.structuredContent?.entries ?? []).map((e: any) => e.book))];
    check("get_classic_text 读 point_classics（多书 ≥3 部）",
      ct?.structuredContent?.source === "point_classics" && ctBooks.length >= 3, JSON.stringify(ctBooks));

    const rg = await tool("query_by_region", { region: "手背" });
    check("query_by_region 用归一区域（手背有穴）",
      rg?.structuredContent?.source === "location_facts.region" && rg?.structuredContent?.count > 0,
      JSON.stringify({ s: rg?.structuredContent?.source, c: rg?.structuredContent?.count }));


    // ---------- 16. 学习流程闭环：问 AI / 会话化 / 整方点亮 ----------
    console.log("\n[16] 学习流程：就这个问 / 多轮回答 / 整方点亮");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(700);
    await clickByBox('[data-callout="LI4"] button:text-is("详情")');
    await page.waitForTimeout(300);
    check("展开卡有「问 AI」入口", (await frame.locator('[data-callout="LI4"] [data-ask]').count()) === 1);
    await clickByBox('[data-callout="LI4"] [data-ask]');
    await page.waitForTimeout(500);
    const seedVal = await frame.locator("[data-dialog-input]").first().inputValue().catch(() => "");
    check("「问 AI」带着具体问题预填（不用手打）", seedVal.includes("合谷") || seedVal.includes("LI4"), seedVal.slice(0, 30));

    // 会话化：两轮回答都留在消息流里，而不是被后一条覆盖
    await page.evaluate(() => (window as any).__host.callTool("answer_question", {
      question: "第一问", answer: "第一轮回答：合谷能疏风解表。", points: ["LI4"],
    }));
    await page.waitForTimeout(700);
    await page.evaluate(() => (window as any).__host.callTool("answer_question", {
      question: "第二问", answer: "第二轮回答：合谷配太冲为四关穴。", points: ["LI4", "LR3"],
    }));
    await page.waitForTimeout(700);
    const dlgText = await bodyText(frame);
    check("两轮回答都在消息流里（不被覆盖）",
      dlgText.includes("第一轮回答") && dlgText.includes("第二轮回答"));
    const msgCount = await frame.locator('[data-msg-role="assistant"]').count();
    check("消息流按轮次累积（≥2 条 assistant）", msgCount >= 2, `assistant=${msgCount}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    // 整方点亮：一方里的穴要同时在 3D 出现
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(600);
    if (await frame.locator('[data-callout="LI4"] button:text-is("详情")').count()) {
      await clickByBox('[data-callout="LI4"] button:text-is("详情")');
      await page.waitForTimeout(250);
    }
    await clickByBox('[data-callout="LI4"] button:text-is("关系")');
    await page.waitForTimeout(400);
    const comboBtnCount = await frame.locator("[data-highlight-combo]").count();
    if (comboBtnCount > 0) {
      await clickByBox("[data-highlight-combo]");
      await page.waitForTimeout(700);
      const comboSnap = await snap(frame);
      check("点「点亮此方」→ 整方穴位在 3D 同亮", (comboSnap?.selected.length ?? 0) >= 2, `selected=${comboSnap?.selected.length}`);
    } else {
      check("配伍区存在「点亮此方」入口", false, "LI4 关系 tab 无 data-highlight-combo");
    }

    // ---------- 17. UI ↔ 数据绑定：界面显示的每个值都能在库里找到 ----------
    // 与前面各节的区别：那几节验「行为」（点了有没有反应），这节验「值」（显示的是不是库里那条）。
    // 期望值一律现查 data/tcm.db，不写死常量——数据变了测试会跟着变，而不是变成假通过。
    console.log("\n[17] UI ↔ 数据绑定（逐交互比对 DB 真值）");
    const sqljs = await initSqlJs({ locateFile: (f: string) => join(ROOT, "node_modules", "sql.js", "dist", f) });
    const tdb = new sqljs.Database(readFileSync(join(ROOT, "data", "tcm.db")));
    const dbOne = (sql: string): any => { const r = tdb.exec(sql); return r.length ? r[0].values[0]?.[0] : undefined; };
    const dbRows = (sql: string): any[][] => { const r = tdb.exec(sql); return r.length ? r[0].values : []; };
    const relJson = JSON.parse(readFileSync(join(ROOT, "data", "relations.json"), "utf-8"));

    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    // ---- 17.1 穴位卡：序号 / 主治 / 来源 ----
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(800);
    const liIdx = dbOne("SELECT point_index FROM points WHERE code='LI4'");
    const liTotal = dbOne("SELECT COUNT(*) FROM points WHERE meridian_id='LI' AND catalog='standard'");
    const liCompact = await cardText(frame);
    check("卡片「第 N 穴 / 共 M 穴」取自 point_index",
      liCompact.includes(`第 ${liIdx} 穴`) && liCompact.includes(`共 ${liTotal} 穴`),
      `want 第${liIdx}/共${liTotal}；got ${liCompact.replace(/\s+/g, " ").slice(0, 70)}`);

    await clickCard('[data-callout="LI4"] button:text-is("详情")');
    await page.waitForTimeout(300);
    check("展开卡底部有上/下一穴导航", (await frame.locator("[data-card-nav]").count()) === 1);
    await clickCard('[data-callout="LI4"] button:text-is("主治")');
    await page.waitForTimeout(400);
    const liInd = String(dbOne("SELECT indications FROM point_indications_modern WHERE point_code='LI4'") ?? "");
    const liRef = String(dbOne("SELECT reference FROM point_indications_modern WHERE point_code='LI4'") ?? "");
    const indText = await cardText(frame);
    check("主治正文 == point_indications_modern.indications",
      liInd.length > 0 && indText.includes(liInd.slice(0, 6)), `库「${liInd.slice(0, 20)}」`);
    // 来源必须是库内 reference，而不是写死的 WHO 2008
    const refKey = /Chinese Acupuncture/.test(liRef) ? "Chinese Acupuncture" : liRef.slice(0, 6);
    check("主治来源 == 库内 reference", indText.includes(refKey), `want「${refKey}」got「${indText.match(/WHO[^\n]*|Chinese[^\n]*/)?.[0] ?? "—"}」`);

    // ---- 17.2 古籍 tab：按书分组条数 + 打开原文落到正确卷 ----
    await clickCard('[data-callout="LI4"] button:text-is("古籍")');
    await page.waitForTimeout(400);
    const groups = dbRows("SELECT book_name, COUNT(*) FROM point_classics WHERE point_code='LI4' GROUP BY book_name");
    const clsText = await cardText(frame);
    const groupOk = groups.every(([b, n]) => clsText.includes(`《${b}》`) && clsText.includes(`· ${n} 条`));
    check("古籍按书分组条数 == point_classics", groups.length > 0 && groupOk, `库 ${JSON.stringify(groups)}`);

    const jjVol = String(dbOne("SELECT volume FROM point_classics WHERE point_code='LI4' AND book_id='zhenjiu_jiaji' LIMIT 1") ?? "");
    const cnNum = (v: string): string => {
      const one: Record<string, string> = { 一: "1", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9" };
      const t = /^十([一二三四五六七八九])$/.exec(v);
      if (t) return String(10 + Number(one[t[1]]));
      if (v === "十") return "10";
      return one[v] ?? (/^\d+$/.test(v) ? v : "");
    };
    const jjVolNum = cnNum(jjVol.replace(/^卷/, "").split(/[·．.]/)[0]);
    await clickCard('[data-open-book="针灸甲乙经"]');
    await page.waitForTimeout(900);
    check("点了「打开《甲乙经》」→ 抽屉出现", (await frame.locator("[data-book-drawer]").count()) === 1);
    const volVal = await frame.locator("[data-vol-select]").first().inputValue().catch(() => "");
    check("抽屉停在该条所在卷（不是默认卷一）", !!jjVolNum && volVal === jjVolNum, `库卷=${jjVol}(${jjVolNum}) 抽屉=${volVal}`);
    // 抽屉内正文按经名/穴名链接化（data-id / data-code 的宿主）
    check("古籍正文把穴名渲染成可点链接", (await frame.locator("[data-book-drawer] .point-link").count()) > 0);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    // ---- 17.3 关系 tab：配伍方数 == DB ----
    await clickCard('[data-callout="LI4"] button:text-is("关系")');
    await page.waitForTimeout(400);
    const relCombos = dbOne("SELECT COUNT(DISTINCT combination_id) FROM combination_points WHERE point_code='LI4'");
    const relText = await cardText(frame);
    check("关系 tab 出现「配伍」区（库内该穴有方）", relCombos === 0 || /配伍|方/.test(relText), `库内 ${relCombos} 方`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    // ---- 17.4 上/下一穴：目标 == 本经 point_index ± 1 ----
    await page.evaluate(() => (window as any).__host.callTool("show_point", { point_code: "LI4" }));
    await page.waitForTimeout(700);
    const nextCode = String(dbOne(`SELECT code FROM points WHERE meridian_id='LI' AND catalog='standard' AND point_index=${Number(liIdx) + 1}`));
    await clickCard("[data-nav-next]");
    await page.waitForTimeout(700);
    check("「下一穴」== 本经 point_index+1",
      (await frame.locator(`[data-callout="${nextCode}"]`).count()) === 1, `want ${nextCode}`);
    const prevCode2 = String(dbOne(`SELECT code FROM points WHERE meridian_id='LI' AND catalog='standard' AND point_index=${Number(liIdx) - 1}`));
    await clickCard("[data-nav-prev]");
    await page.waitForTimeout(400);
    await clickCard("[data-nav-prev]");
    await page.waitForTimeout(600);
    check("「上一穴」== 本经 point_index-1",
      (await frame.locator(`[data-callout="${prevCode2}"]`).count()) === 1, `want ${prevCode2}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    // ---- 17.5 经络卡：时辰/穴数/表里/络脉 全部对库 ----
    await openLens("meridian");
    await page.waitForTimeout(500);
    // 分类状态会保留上次选择（比如之前选过奇经），先显式回到「十二正经」
    await clickByBox('[data-mercat="jing"]');
    await page.waitForTimeout(300);
    await clickByBox('[data-meridian="LU"]');
    await page.waitForTimeout(800);
    const luHour = dbOne("SELECT hour FROM meridians WHERE id='LU'");
    const luBranch = dbOne("SELECT branch FROM meridians WHERE id='LU'");
    const luPts = dbOne("SELECT COUNT(*) FROM points WHERE meridian_id='LU' AND catalog='standard'");
    const mText = await frame.locator("[data-meridian-scroll]").innerText().catch(() => "");
    check("经卷时辰/地支 == meridians.hour/branch",
      mText.includes(`${luBranch}时`) && mText.includes(String(luHour).padStart(2, "0")), `库 ${luBranch}时 ${luHour}`);
    check("经卷「本经 N 穴」== points 计数", mText.includes(`本经 ${luPts} 穴`), `库 ${luPts}`);

    const luPairName = String(dbOne("SELECT name FROM meridians WHERE id=(SELECT paired_id FROM meridians WHERE id='LU')") ?? "");
    check("经卷表里经 == meridians.paired_id", mText.includes(luPairName), `want ${luPairName}`);
    const luLuo = String(dbOne("SELECT point_code FROM luo_vessels WHERE parent_meridian='LU'") ?? "");
    check("经卷络脉 == luo_vessels.point_code", !luLuo || mText.includes(luLuo), `want ${luLuo}`);
    const courseText = String(dbOne("SELECT text FROM meridian_sections WHERE meridian_id='LU' AND section_type='course'") ?? "");
    check("循行原文首句回源 meridian_sections.text",
      courseText.length > 10 && mText.includes(courseText.slice(0, 10)), `库「${courseText.slice(0, 12)}」`);

    // ---- 17.6 循行控制：单步前进/后退 == 本经穴序 ----
    await clickByBox("[data-trace-toggle]");
    await page.waitForTimeout(700);
    check("循行控制区出现（播放/单步）", (await frame.locator("[data-trace-controls]").count()) === 1);
    await clickByBox("[data-trace-toggle]");  // 暂停
    await page.waitForTimeout(300);
    await clickByBox("[data-trace-next]");
    await clickByBox("[data-trace-next]");
    await page.waitForTimeout(500);
    const tn = await snap(frame);
    const curIdx2 = tn?.traceCode ? Number(dbOne(`SELECT point_index FROM points WHERE code='${tn.traceCode}'`)) : 0;
    await clickByBox("[data-trace-prev]");
    await page.waitForTimeout(500);
    const tp = await snap(frame);
    const wantPrev = curIdx2 > 1 ? String(dbOne(`SELECT code FROM points WHERE meridian_id='LU' AND catalog='standard' AND point_index=${curIdx2 - 1}`)) : null;
    check("循行「上一穴」== point_index-1", !wantPrev || tp?.traceCode === wantPrev,
      `当前 ${tn?.traceCode}(${curIdx2}) → 退到 ${tp?.traceCode}，期望 ${wantPrev}`);
    await clickByBox("[data-trace-stop]").catch(() => {});
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);

    // ---- 17.7 浏览：部位计数/列表条数/范围条 对库 ----
    await clickByBox('[data-bar="browse"]');
    await page.waitForTimeout(500);
    await clickByBox('[data-lens="region"]');
    await page.waitForTimeout(300);
    // 可见穴数：重复登记项（EX-HN3 印堂）不进 3D，也不进列表
    const headCount = dbOne("SELECT COUNT(*) FROM points p WHERE p.region='head' AND NOT EXISTS(SELECT 1 FROM point_duplicates d WHERE d.point_code=p.code)");
    await clickByBox('button:has-text("头面")');
    await page.waitForTimeout(800);
    const regionRows = await frame.locator("[data-region-points] [data-browse-point]").count();
    check("部位列表条数 == points.region 计数", regionRows === headCount, `库 ${headCount} / 列表 ${regionRows}`);
    const scopeText = await frame.locator("[data-scope-bar]").innerText().catch(() => "");
    check("范围条文案含水印区域名", scopeText.includes("头面"), scopeText.replace(/\s+/g, " "));
    const regionSnap = await snap(frame);
    check("部位过滤后 3D 只留该区穴", regionSnap?.scopeSize === headCount, `scopeSize=${regionSnap?.scopeSize} 库=${headCount}`);

    // ---- 17.8 症状：高亮数 == relations.symptoms 数组长度 ----
    // 搜索框是常驻 state：上一节留下的关键词会把症状列表过滤空，先清空再断言
    await frame.locator('input[placeholder*="编码"]').fill("");
    await page.waitForTimeout(300);
    await clickByBox('[data-lens="symptom"]');
    await page.waitForTimeout(700);
    const symName = Object.keys(relJson.symptoms)[0];
    const symN = relJson.symptoms[symName].points.length;
    await clickByBox(`[data-symptom="${symName}"]`);
    await page.waitForTimeout(800);
    await frame.waitForFunction(
      () => document.querySelectorAll('[data-tag-kind="batch"]').length > 0,
      null, { timeout: 10000 },
    ).catch(() => {});
    const symSnap = await snap(frame);
    check("点症状 → 高亮数 == relations.symptoms 穴位数组",
      (symSnap?.selected.length ?? 0) === symN, `${symName} 库 ${symN} / 亮 ${symSnap?.selected.length}`);

    // 批量高亮必须「看得见」：有近场名牌、有一半以上在屏幕内、有可清除的状态条
    const symTags = await frame.evaluate((codes) => {
      const els = [...document.querySelectorAll("[data-name-tag]")];
      const tags = els.map((e) => {
        const r = e.getBoundingClientRect();
        const code = e.getAttribute("data-tag-code") ?? "";
        const a = (window as any).__tcm?.anchorOf(code) as { x: number; y: number } | null;
        const c = document.querySelector(`[data-tag-leader="batch:${code}"] circle`) as SVGCircleElement | null;
        return {
          kind: e.getAttribute("data-tag-kind"),
          code,
          // 牌上的穴必须真能被射线命中：否则引线会连到被皮肤挡住的镜像点
          pickable: code ? ((window as any).__tcm?.isPickable(code) ?? false) : false,
          dist: a ? Math.hypot(r.left + r.width / 2 - a.x, r.top + r.height / 2 - a.y) : 9999,
          anchorDist: c && a ? Math.hypot(+c.getAttribute("cx")! - a.x, +c.getAttribute("cy")! - a.y) : 9999,
          font: parseFloat(getComputedStyle(e).fontSize),
          h: r.height,
        };
      }).filter((t) => t.kind === "batch");
      const onScreen = codes.filter((c) => {
        const a = (window as any).__tcm?.screenOf(c) as { x: number; y: number } | null;
        return a && a.x > 24 && a.x < innerWidth - 24 && a.y > 70 && a.y < innerHeight - 100;
      }).length;
      const snapNow = (window as any).__tcm?.snapshot();
      return { tags, onScreen, trace: snapNow?.traceId, hover: snapNow?.hoveredCode, names: snapNow?.nameTags };
    }, symSnap?.selected ?? []);
    check("症状高亮出现批量名牌（1~8 张）", symTags.tags.length >= 1 && symTags.tags.length <= 8,
      JSON.stringify({ n: symTags.tags.length, trace: symTags.trace, hover: symTags.hover, names: symTags.names }));
    check("批量名牌靠近穴位（中心距 ≤120px）且可读（≥13.5px / ≥28px）",
      symTags.tags.every((t) => t.dist <= 120) && symTags.tags.every((t) => t.font >= 13.5 && t.h >= 28),
      JSON.stringify(symTags.tags.slice(0, 3)));
    check("批量名牌引线端点 = 当前可见穴位（≤2px）",
      symTags.tags.every((t) => t.anchorDist <= 2), JSON.stringify(symTags.tags.slice(0, 3).map((t) => t.anchorDist)));
    const symCam = symSnap?.camera ?? [];
    check("症状批量取景不再自动侧视（|camX| < 0.35）",
      Math.abs(symCam[0] ?? 99) < 0.35, `cam=${JSON.stringify(symCam)}`);
    check("症状批量名牌只给当前可见穴（每张牌射线可点）",
      symTags.tags.length > 0 && symTags.tags.every((t) => t.pickable),
      JSON.stringify(symTags.tags.map((t) => ({ code: t.code, pickable: t.pickable }))));
    const instCounts = await frame.evaluate((codes: string[]) =>
      codes.map((c) => [c, (window as any).__tcm?.visibleInstances(c) ?? 99]),
      symSnap?.selected ?? []);
    check("双侧高亮只显示最正对相机的一侧（每穴可见实例 ≤1）",
      instCounts.every(([, n]) => Number(n) <= 1), JSON.stringify(instCounts));
    check("症状高亮至少一半在屏幕安全区（自动取景生效）",
      symTags.onScreen >= Math.ceil((symSnap?.selected.length ?? 0) * 0.5),
      `onScreen=${symTags.onScreen}/${symSnap?.selected.length}`);
    check("症状高亮有可清除的状态条", (await frame.locator('[data-scope-bar][data-scope-kind="symptom"]').count()) === 1);

    // ---- 17.9 跨视角搜索：穴位命中 / 症状命中 ----
    await frame.locator('input[placeholder*="编码"]').fill("合谷");
    await page.waitForTimeout(500);
    check("在症状视角搜穴名 → 出现跨视角穴位命中", (await frame.locator("[data-search-cross]").count()) === 1);
    await clickByBox('[data-search-cross] [data-browse-point="LI4"]');
    await page.waitForTimeout(700);
    check("点跨视角命中 → 打开该穴卡", (await frame.locator('[data-callout="LI4"]').count()) === 1);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    // 症状命中只在「非症状视角」提示，所以从穴位视角搜
    await openLens("point");
    await page.waitForTimeout(500);
    await frame.locator('input[placeholder*="编码"]').fill("头痛");
    await page.waitForTimeout(500);
    check("在穴位视角搜症状名 → 出现症状命中", (await frame.locator("[data-search-cross-symptom]").count()) === 1);
    await frame.locator('input[placeholder*="编码"]').fill("");
    await page.waitForTimeout(200);

    // ---- 17.10 指南：标题/取穴数/3D 点亮 对库 ----
    await clickByBox('[data-lens="guideline"]');
    await page.waitForTimeout(300);
    const gDis = String(dbOne("SELECT disease_modern FROM clinical_guidelines WHERE points_raw IS NOT NULL AND points_raw<>'' GROUP BY disease_modern ORDER BY COUNT(*) DESC LIMIT 1") ?? "");
    await clickByBox(`[data-guideline-disease="${gDis}"]`);
    await page.waitForTimeout(400);
    const gId = String(dbOne(`SELECT id FROM clinical_guidelines WHERE disease_modern='${gDis.replace(/'/g, "''")}' AND points_raw IS NOT NULL AND points_raw<>'' ORDER BY id LIMIT 1`) ?? "");
    await clickByBox(`[data-guideline="${gId}"]`);
    await page.waitForTimeout(800);
    const gName = String(dbOne(`SELECT guideline_name FROM clinical_guidelines WHERE id='${gId}'`) ?? "");
    const gDisease = String(dbOne(`SELECT disease_modern FROM clinical_guidelines WHERE id='${gId}'`) ?? "");
    const gTitle = await frame.locator("[data-guideline-title]").innerText().catch(() => "");
    check("指南卡标题 == clinical_guidelines.disease_modern", gTitle.trim() === gDisease, `库「${gDisease}」卡「${gTitle}」`);
    const gCardAll = await frame.locator("[data-guideline-card]").innerText().catch(() => "");
    check("指南卡副标题带指南名（不是只写病名）", gCardAll.includes("《指南》") || gCardAll.includes(gName.slice(0, 6)), `库「${gName}」`);
    const gPts = dbOne(`SELECT COUNT(*) FROM guideline_points WHERE guideline_id='${gId}'`);
    const gChips = await frame.locator("[data-guideline-point]").count();
    check("指南卡取穴数 == guideline_points", gChips === gPts, `库 ${gPts} / 卡 ${gChips}`);
    const gSnap2 = await snap(frame);
    check("选中指南 → 3D 点亮数 == 取穴数", (gSnap2?.selected.length ?? 0) === gPts, `亮 ${gSnap2?.selected.length}`);
    // 取景必须落在正/背，不再按单侧参考坐标自动选左右：侧视会把内侧穴/中线穴送到躯干后面
    const gCam = gSnap2?.camera ?? [];
    check("指南取景不再自动选左右侧（|camX| < 0.35）", Math.abs(gCam[0] ?? 99) < 0.35, `cam=${JSON.stringify(gCam)}`);
    await frame.waitForFunction(
      () => document.querySelectorAll('[data-tag-kind="batch"]').length > 0,
      null, { timeout: 10000 },
    ).catch(() => {});
    const gTagCheck = await frame.evaluate(() => {
      const els = [...document.querySelectorAll('[data-tag-kind="batch"]')];
      return els.map((e) => {
        const code = e.getAttribute("data-tag-code") ?? "";
        const key = e.getAttribute("data-name-tag") ?? "";
        const c = document.querySelector(`[data-tag-leader="${key}"] circle`) as SVGCircleElement | null;
        const a = (window as any).__tcm?.anchorOf(code) as { x: number; y: number } | null;
        return {
          code,
          pickable: (window as any).__tcm?.isPickable(code) ?? false,
          dist: c && a ? Math.hypot(+c.getAttribute("cx")! - a.x, +c.getAttribute("cy")! - a.y) : 9999,
        };
      });
    });
    check("指南批量名牌只给当前可见穴（每张牌射线可点）",
      gTagCheck.length > 0 && gTagCheck.every((t) => t.pickable), JSON.stringify(gTagCheck));
    check("指南名牌引线端点 == anchorOf（≤2px）",
      gTagCheck.every((t) => t.dist <= 2), JSON.stringify(gTagCheck.map((t) => t.dist)));
    // 手动转右侧机位：所有双侧高亮穴必须选相机同侧实例（-x 侧的旧行为会把引线连到对侧腿）
    await clickByBox('[data-view="right"]');
    await page.waitForTimeout(1000);
    const rightSide = await frame.evaluate((codes: string[]) => codes.map((c) => ({
      c,
      sides: (window as any).__tcm?.visibleSides(c) ?? [],
      anchor: (window as any).__tcm?.anchorOf(c),
      sidePlus: (window as any).__tcm?.screenOfSide(c, 1),
    })), gSnap2?.selected ?? []);
    check("右侧机位下高亮穴选相机同侧实例（不跳到对侧）",
      rightSide.every((r) => r.sides.length === 1 && r.sides[0] === 1
        && r.anchor && r.sidePlus && Math.hypot(r.anchor.x - r.sidePlus.x, r.anchor.y - r.sidePlus.y) <= 2),
      JSON.stringify(rightSide.map((r) => ({ c: r.c, sides: r.sides }))));
    await clickByBox('[data-view="front"]');
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);

    // ---- 17.11 自测（AI 出题）：题型/选项/正确答案/揭晓 ----
    await page.evaluate(() => (window as any).__host.callTool("start_quiz", { topic: "meridian" }));
    await page.waitForTimeout(900);
    // 题型切换按钮（归经/穴类/定位）：点了要真的换题型，不只是画了三个按钮
    const kinds = await frame.locator("[data-quiz-kind-btn]").evaluateAll((els) =>
      els.map((e) => ({ kind: e.getAttribute("data-quiz-kind-btn"), on: e.getAttribute("data-on") })));
    check("答题条有 3 个题型切换按钮（meridian/category/location）",
      kinds.length === 3 && ["meridian", "category", "location"].every((k) => kinds.some((x) => x.kind === k)),
      JSON.stringify(kinds));
    check("当前题型按钮处于选中态", kinds.find((k) => k.kind === "meridian")?.on === "1", JSON.stringify(kinds));
    await clickByBox('[data-quiz-kind-btn="location"]');
    await page.waitForTimeout(700);
    check("点「定位」→ 题型真的切到 location",
      (await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind").catch(() => null)) === "location");
    // 切回来再取一道归经题：切题型会换题，后面点选项必须基于当前这道
    await clickByBox('[data-quiz-kind-btn="meridian"]');
    await page.waitForTimeout(900);
    const qKind = await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind").catch(() => null);
    check("AI 出归经题 → 答题条题型 meridian", qKind === "meridian", String(qKind));
    const qTarget = await frame.locator("[data-quiz-target]").getAttribute("data-quiz-target").catch(() => null);
    const qOpts = await frame.locator("[data-quiz-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-quiz-option")));
    check("归经题 4 个选项", qOpts.length === 4, qOpts.join("/"));
    check("选择题渲染选项容器 data-quiz-options", (await frame.locator("[data-quiz-options]").count()) === 1);
    const trueMer = qTarget ? String(dbOne(`SELECT meridian_id FROM points WHERE code='${qTarget}'`) ?? "") : "";
    check("选项含该穴真实归经（正确答案在选项里）", !!trueMer && qOpts.includes(trueMer), `want ${trueMer}`);
    const wrongOpt = qOpts.find((c) => c !== trueMer) ?? "";
    await clickByBox(`[data-quiz-option="${wrongOpt}"]`);
    await page.waitForTimeout(400);
    check("答错 → 出现「看这个穴」", (await frame.locator("[data-reveal]").count()) === 1);
    await clickByBox("[data-reveal]");
    await page.waitForTimeout(600);
    check("揭晓态：data-quiz-reveal=1 且开出正确穴卡",
      (await frame.locator('[data-quiz-reveal="1"]').count()) === 1 && (await cardCount(frame)) >= 1);
    await clickByBox('[data-quiz-target] button:text-is("结束")');
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // 穴类题选项必须来自库内 category（曾写死 7 类）
    await page.evaluate(() => (window as any).__host.callTool("start_quiz", { topic: "category" }));
    await page.waitForTimeout(900);
    const catN = dbOne("SELECT COUNT(DISTINCT category) FROM point_categories");
    const catOpts = await frame.locator("[data-quiz-option]").count();
    check("穴类题选项数 == point_categories 种数", catOpts === catN, `库 ${catN} / 选项 ${catOpts}`);
    const catValues = await frame.locator("[data-quiz-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-quiz-option")));
    const catInDb = new Set(dbRows("SELECT DISTINCT category FROM point_categories").map((r) => String(r[0])));
    check("穴类题选项全部来自库内 category", catValues.every((c) => catInDb.has(String(c))), catValues.join("/"));
    await clickByBox('[data-quiz-target] button:text-is("结束")');
    await page.waitForTimeout(300);

    // ---- 17.11b 本地自测（不走 AI）：三种题型都能出，答案与 DB 一致 ----
    // 这一节专门验「自己点底栏也能出选择题」，且判分对得上库，避免只验 AI 通道
    await clickByBox('[data-bar="quiz"]');
    await frame.locator("[data-quiz-target]").first().waitFor({ timeout: 12000 }).catch(() => {});
    await clickByBox('[data-quiz-kind-btn="meridian"]');
    await page.waitForTimeout(500);
    const lcTarget = await frame.locator("[data-quiz-target]").getAttribute("data-quiz-target");
    const lcOpts = await frame.locator("[data-quiz-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-quiz-option")));
    const lcMer = lcTarget ? String(dbOne(`SELECT meridian_id FROM points WHERE code='${lcTarget}'`) ?? "") : "";
    check("本地归经题：正确经络在 4 个选项里",
      !!lcMer && lcOpts.length === 4 && lcOpts.includes(lcMer),
      `target=${lcTarget} want=${lcMer} opts=${lcOpts.join("/")}`);
    await clickByBox(`[data-quiz-option="${lcMer}"]`);
    await page.waitForTimeout(400);
    check("本地归经题：选对 → 判为答对", (await bodyText(frame)).includes("答对了"));

    await clickByBox('[data-quiz-kind-btn="category"]');
    await page.waitForTimeout(500);
    const lcTarget2 = await frame.locator("[data-quiz-target]").getAttribute("data-quiz-target");
    const lcOpts2 = await frame.locator("[data-quiz-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-quiz-option")));
    const lcCat = lcTarget2 ? String(dbOne(`SELECT category FROM point_categories WHERE point_code='${lcTarget2}'`) ?? "") : "";
    const lcCatCnt = lcTarget2 ? Number(dbOne(`SELECT COUNT(*) FROM point_categories WHERE point_code='${lcTarget2}'`)) : 0;
    check("本地穴类题：选项数 == 库内穴类种数", lcOpts2.length === catN, `库 ${catN} / 选项 ${lcOpts2.length}`);
    check("本地穴类题：只抽单一穴类的穴（兼类穴会误判）", lcCatCnt === 1, `${lcTarget2} 有 ${lcCatCnt} 类`);
    await clickByBox(`[data-quiz-option="${lcCat}"]`);
    await page.waitForTimeout(400);
    check("本地穴类题：选对 → 判为答对", (await bodyText(frame)).includes("答对了"));
    await clickByBox('[data-quiz-target] button:text-is("结束")');
    await page.waitForTimeout(300);

    // ---- 17.11c AI 出题后的续题 / 切题型 ----
    // 回归 2026-12-01 用户实测：AI 出的选择题只有 1 道，答对后「下一题」跳回 3D 定位题，
    // 且目标穴变成 LI4（与 AI 出的题无关）。根因是 ontoolresult 把题池钉成 [point_code]，
    // 下一题排除掉该穴后池为空 → 题型丢失 + 落到全库兜底。
    await page.evaluate(() => (window as any).__host.callTool("start_quiz", { topic: "meridian" }));
    await page.waitForTimeout(900);
    const cTarget0 = await frame.locator("[data-quiz-target]").getAttribute("data-quiz-target");
    const cMer0 = cTarget0 ? String(dbOne(`SELECT meridian_id FROM points WHERE code='${cTarget0}'`) ?? "") : "";
    await clickByBox(`[data-quiz-option="${cMer0}"]`);
    await page.waitForTimeout(400);
    check("AI 归经题：选对 → 答对了", (await bodyText(frame)).includes("答对了"));
    await frame.locator("button", { hasText: "下一题" }).first().click();
    await page.waitForTimeout(700);
    const cKind1 = await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind");
    const cOpts1 = await frame.locator("[data-quiz-option]").count();
    const cTarget1 = await frame.locator("[data-quiz-target]").getAttribute("data-quiz-target");
    check("AI 归经题答完 →「下一题」仍是归经题（不退回定位、不落到 LI4）",
      cKind1 === "meridian" && cOpts1 === 4 && cTarget1 !== "LI4",
      `kind=${cKind1} opts=${cOpts1} target=${cTarget1}`);

    await clickByBox('[data-quiz-kind-btn="category"]');
    await page.waitForTimeout(600);
    const cKind2 = await frame.locator("[data-quiz-kind]").getAttribute("data-quiz-kind");
    check("AI 出题中切「穴类」→ 真的出穴类题（不被空池吃掉）", cKind2 === "category", String(cKind2));
    await clickByBox('[data-quiz-target] button:text-is("结束")');
    await page.waitForTimeout(300);

    // ---- 17.12 AI 回答正文：穴名链接可点（data-code） ----
    await page.evaluate(() => (window as any).__host.callTool("answer_question", {
      question: "讲讲合谷", answer: "合谷（LI4）能疏风解表，常与太冲同用。", points: ["LI4"],
    }));
    await page.waitForTimeout(900);
    const linkN = await frame.locator(".md-dark .point-link").count();
    check("AI 回答正文把穴名渲染成可点链接", linkN > 0, `point-link=${linkN}`);
    if (linkN > 0) {
      const firstLink = await frame.locator(".md-dark .point-link").first().getAttribute("data-code");
      await frame.locator(".md-dark .point-link").first().click();
      await page.waitForTimeout(800);
      check("点正文穴名 → 打开对应穴卡", (await frame.locator(`[data-callout="${firstLink}"]`).count()) === 1, `期望 ${firstLink}`);
    }

    // 经络数据完整时不应出现错误条
    check("经络数据完整 → 不出现 data-meridian-error", (await frame.locator("[data-meridian-error]").count()) === 0);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    check("全流程无 JS 报错", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
    ok = failed === 0;
  } catch (e) {
    failed++;
    failures.push("异常中断：" + (e instanceof Error ? e.message : String(e)));
    console.log("\n异常中断：", e instanceof Error ? e.message : e);
  } finally {
    await browser.close();
    kill(host);
    kill(server);
  }

  console.log(`\n=== 结果：${passed} passed, ${failed} failed ===`);
  if (failures.length) {
    console.log("失败项：");
    for (const f of failures) console.log("  - " + f);
  }
  process.exit(ok ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
