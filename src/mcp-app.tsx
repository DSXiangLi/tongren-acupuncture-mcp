/**
 * mcp-app.tsx — MCP App 入口（简化版）
 * - 3D 人体（骨骼+皮肤切换）
 * - 穴位标记 + 经络线
 * - 标注卡（点击穴位浮出）
 * - 底部工具栏（穴位/经络/骨骼切换 + 古籍 + 提问）
 * - 古籍抽屉
 * - 联动引擎
 */
import type { App } from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import { setPointNames as registerMarkdownNames, setMeridianNames as registerMarkdownMeridians } from "./markdown-renderer.ts";
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { PerspectiveCamera, Scene, WebGLRenderer } from "three";
import BodyViewer3D from "./body-viewer-3d.tsx";
import { useTeachingOverlay, type PointData, type MeridianData } from "./teaching-overlay.tsx";
import { CalloutLayer } from "./callout-layer.tsx";
import type { PointCalloutData, PointDetail } from "./point-callout.tsx";
import { BottomBar } from "./bottom-bar.tsx";
import { DialogFloat } from "./dialog-float.tsx";
import { LinkageEngine, type LinkageCallbacks } from "./linkage-engine.ts";
import { BookDrawer, type BookMeta, type VolumeData } from "./book-drawer.tsx";
import { BrowsePanel, type BrowseLens, type NavPoint } from "./browse-panel.tsx";
import { GuidelineCard, type GuidelineItem } from "./guideline-card.tsx";
import { MeridianScroll, meridianScrollHeight, meridianScrollWidth, type MeridianInfoData } from "./meridian-scroll.tsx";
import { QuizBar, type QuizKind, type QuizState } from "./quiz-bar.tsx";
import { PRESS_CSS } from "./press.tsx";
import { NameTagLayer } from "./name-tag-layer.tsx";
import type { NameTag } from "./teaching-overlay.tsx";
import type { RelationsData } from "./relations.ts";

// 构建标记：确认宿主加载的是否为最新前端代码（界面右下角小字显示）
const BUILD_TAG = typeof __BUILD_TAG__ !== "undefined" ? __BUILD_TAG__ : "dev";

const MERIDIAN_DATA: MeridianData[] = [  { id: "LU", name: "手太阴肺经", color: "#65d9eb" },
  { id: "LI", name: "手阳明大肠经", color: "#efb36a" },
  { id: "ST", name: "足阳明胃经", color: "#e8c264" },
  { id: "SP", name: "足太阴脾经", color: "#e49a72" },
  { id: "HT", name: "手少阴心经", color: "#f184a0" },
  { id: "SI", name: "手太阳小肠经", color: "#dc85b8" },
  { id: "BL", name: "足太阳膀胱经", color: "#83a6f1" },
  { id: "KI", name: "足少阴肾经", color: "#9e9dea" },
  { id: "PC", name: "手厥阴心包经", color: "#ba8ce6" },
  { id: "TE", name: "手少阳三焦经", color: "#d4a0e1" },
  { id: "GB", name: "足少阳胆经", color: "#91c97a" },
  { id: "LR", name: "足厥阴肝经", color: "#63c9ac" },
  { id: "CV", name: "任脉", color: "#eebd93" },
  { id: "GV", name: "督脉", color: "#a0c9e6" },
];

const MERIDIAN_NAMES: Record<string, string> = Object.fromEntries(MERIDIAN_DATA.map((m) => [m.id, m.name]));
// Markdown linkify 的经络表（模块级注册一次）
registerMarkdownMeridians(MERIDIAN_DATA.map((m) => [m.id, m.name]));

/**
 * 参数签名 → 工具名。
 *
 * 为什么不能只信 hostContext.toolInfo：规范里它描述的是「实例化这个 View 的工具」，
 * 宿主不会为后续工具调用更新它。App 由 open_acupuncture_app 打开后，再调
 * highlight_points，toolInfo 里仍然是 open_acupuncture_app —— switch 全部不命中，
 * 表现就是「AI 说点亮了，屏幕没反应」（2026-11-27 用户实测）。
 * 参数是每次调用真实带来的，所以以参数形状为准，toolInfo 只作兜底。
 */
function shapeOfTool(args: Record<string, any>): string | undefined {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(args, k);
  // topic 是 start_quiz 独有的参数，必须最先判：出题也可能带 meridian_id（限池）或
  // codes（限穴池），放在后面会被误判成 trace_meridian / highlight_points，
  // 表现为「AI 说做题，界面先凭空播一遍循行动画」。
  if (has("topic") || has("difficulty")) return "start_quiz";
  if (Array.isArray(args.codes)) return "highlight_points";
  if (Array.isArray(args.cards)) return "write_analysis_cards";
  if (Array.isArray(args.initial_points) || has("initial_view")) return "open_acupuncture_app";
  if (has("book_id") || has("classic_id") || has("anchor") || has("highlight_terms") || has("volume")) return "open_book";
  // 展示与查询是两把不同的钥匙：show_point 用 point_code，query_point 用 code。
  // 参数名不同是有意的 —— tool-input 通知不带工具名，只能靠参数形状分辨。
  if (typeof args.point_code === "string") return "show_point";
  // meridian_id 只剩展示用途：查询那条经（query_by_meridian）不带 ui meta，不会再进到 App
  if (has("meridian_id")) return "trace_meridian";
  if (typeof args.code === "string") return "query_point";
  if (has("answer")) return "answer_question";
  return undefined;
}

const MERIDIAN_TOOLS = ["trace_meridian", "query_by_meridian"];

function resolveToolName(hint: string | undefined, args: Record<string, any>): string | undefined {
  const shape = shapeOfTool(args);
  if (!hint) return shape;
  if (!shape || shape === hint) return hint;
  // 高亮这条经的两种叫法（循行动画 / 旧的按经查询）落在同一个动作上，同族歧义无副作用
  if (MERIDIAN_TOOLS.includes(hint) && MERIDIAN_TOOLS.includes(shape)) return hint;
  return shape;
}

function TcmApp() {
  if (typeof window !== "undefined") {
    const p: any = ((window as any).__perf ||= {});
    p.renderCount = (p.renderCount || 0) + 1;
  }
  const [callouts, setCallouts] = useState<PointCalloutData[]>([]);
  const [highlightedPoints, setHighlightedPoints] = useState<string[]>([]);
  const [highlightedMeridian, setHighlightedMeridian] = useState<string | null>(null);
  const [showPoints, setShowPoints] = useState(true);
  const [showMeridians, setShowMeridians] = useState(true);
  /** 用户点中的是左/右哪一侧：选中穴优先显示点击侧，避免点左出右 */
  const [preferredSide, setPreferredSide] = useState<{ code: string; side: 1 | -1 } | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(false);
  // 视图状态：独显默认关（只有「从浏览列表选经」时自动开，见 highlightMeridian）
  const [soloMeridian, setSoloMeridian] = useState(false);
  /** DOM 名牌（hover / 循行当前穴 / 起止），由 3D 层上报，见 name-tag-layer.tsx */
  const [nameTags, setNameTags] = useState<NameTag[]>([]);
  // ---- B1 状态机 ----
  // panel 互斥：browse（左抽屉）/ book（右书架）/ ask（对话浮层）/ null
  // lens 互斥：symptom / region / meridian / point（浏览抽屉内的四个视角）
  // select 独立：选中的穴位或经络
  // aiResult 独立：AI 回答点亮的结果层（与选中/症状高亮分开）
  const [panel, setPanel] = useState<"browse" | "book" | "ask" | null>(null);
  const [browseLens, setBrowseLens] = useState<BrowseLens>("symptom");
  const [scopeSymptom, setScopeSymptom] = useState<string | null>(null);
  /** 古籍病名范围（combinations.id）：与症状互斥，同一时刻只高亮一组 */
  const [scopeDisease, setScopeDisease] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<{ question: string; codes: string[] } | null>(null);
  /** AI 指定的逐穴颜色（highlight_points.colors） */
  const [pointColors, setPointColors] = useState<Record<string, string> | null>(null);
  /** open_book 的 highlight_terms：抽屉里要标黄的词 */
  const [bookHighlightTerms, setBookHighlightTerms] = useState<string[]>([]);
  const browseOpen = panel === "browse";
  const bookOpen = panel === "book";
  const dialogVisible = panel === "ask";
  const setBrowseOpen = (v: boolean) => setPanel(v ? "browse" : null);
  const setBookOpen = (v: boolean) => setPanel(v ? "book" : null);
  const setDialogVisible = (v: boolean) => setPanel(v ? "ask" : null);
  /** 「就这个问」预填：点卡片上的「问 AI」后，浮层带着一个具体问题打开 */
  const [dialogSeed, setDialogSeed] = useState<{ q: string; nonce: number } | null>(null);
  const [quiz, setQuiz] = useState<QuizState | null>(null);
  const [classicId, setClassicId] = useState("zhenjiu_dajeng");
  const [classicName, setClassicName] = useState("针灸大成");
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [points, setPoints] = useState<PointData[]>([]);
  const [meridianSurface, setMeridianSurface] = useState<any>(null);
  /** 骨骼模型按需加载：默认只加载皮肤（约 1MB），点「骨骼」时才拉 6.6MB */
  const [skeletonModel, setSkeletonModel] = useState<{ atlas: any; data: ArrayBuffer } | null>(null);
  const [skeletonLoading, setSkeletonLoading] = useState(false);
  const skeletonLoadingRef = useRef(false);
  const manifestRef = useRef<any>(null);
  const [bookContent, setBookContent] = useState("");
  /** 古籍书目（data://books，6 部 52 卷） */
  const [books, setBooks] = useState<BookMeta[]>([]);
  /** 当前阅读的书卷（原文，结构化） */
  const [bookVolume, setBookVolume] = useState<VolumeData | null>(null);
  const [bookSel, setBookSel] = useState<{ bookId: string; vol: number }>({ bookId: "zhenjiu_dajeng", vol: 1 });
  const [bookAnchor, setBookAnchor] = useState<string | null>(null);
  /** 书架实际宽度比例（可拖拽）：卡片停靠用它避让，不能用固定 35% */
  const [bookWidth, setBookWidth] = useState(0.35);
  const [bookAnnotation, setBookAnnotation] = useState<string | null>(null);
  const [pointNames, setPointNames] = useState<[string, string][]>([]);
  const [pointDetails, setPointDetails] = useState<Map<string, PointDetail>>(new Map());
  /** 经络属性/病候/本经穴序（data://meridian-info，一次下发） */
  const [meridianInfo, setMeridianInfo] = useState<MeridianInfoData | null>(null);
  /** 按穴古籍条文（data://point-classics，一次下发） */
  const [pointClassics, setPointClassics] = useState<Map<string, Array<{ book: string; bookId?: string; vol?: number | null; volume: string; chapter: string; excerpt: string }>>>(new Map());
  /** 现代循证指南（data://clinical-guidelines，28 部 / 258 条） */
  const [guidelines, setGuidelines] = useState<{ count: number; diseases: string[]; guides: GuidelineItem[] } | null>(null);
  const [selectedGuideline, setSelectedGuideline] = useState<string | null>(null);
  const [displayMode, setDisplayMode] = useState<string>("inline");
  const [controlCmd, setControlCmd] = useState<{
    action: "zoomIn" | "zoomOut" | "reset" | "rotateLeft" | "rotateRight" | "focus" | "view" | "frame";
    nonce: number; target?: [number, number, number]; view?: "front" | "back" | "left" | "right"; distance?: number;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** 循行模式：按穴序逐个点亮。order 来自库里的 points.point_index / vessel_members.ordinal */
  const [trace, setTrace] = useState<{ id: string; order: string[]; step: number; paused: boolean } | null>(null);
  const traceRef = useRef<{ id: string; order: string[]; step: number; paused: boolean } | null>(null);
  const traceTimerRef = useRef<number | null>(null);
  /** 上次推进的墙钟时间：定时器被 3D 渲染阻塞时，按 elapsed 补步，而不是少走 */
  const traceTimerLastRef = useRef(0);
  // 区域过滤（P1）：null = 显示全部
  const [scopeRegion, setScopeRegion] = useState<string | null>(null);
  const [regions, setRegions] = useState<{ regions: Array<{ id: string; name: string; count: number }>; byPoint: Record<string, string> } | null>(null);
  const [hintVisible, setHintVisible] = useState(true);
  // WebGL 上下文丢失（宿主切走时 GPU 可能被回收）——丢失时给遮罩，恢复后自动重绘
  const [gpuLost, setGpuLost] = useState(false);
  const [gpuStuck, setGpuStuck] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const pointNameMap = useMemo(() => new Map(pointNames), [pointNames]);

  // 古籍条文挂到 pointDetails 上（classics 单独加载，加载完再合并，避免多一次资源读取）
  const pointDetailsWithClassics = useMemo(() => {
    if (!pointClassics.size) return pointDetails;
    const map = new Map(pointDetails);
    for (const [code, list] of pointClassics) {
      const d = map.get(code);
      if (d) map.set(code, { ...d, classics: list });
    }
    return map;
  }, [pointDetails, pointClassics]);

  // 条文是二级数据（首屏后加载）：如果卡片已经打开，补进去，避免「古籍 tab 空白」
  useEffect(() => {
    if (!pointClassics.size || !callouts.length) return;
    setCallouts((prev) => prev.map((c) => {
      const list = pointClassics.get(c.code);
      return list && list.length ? { ...c, classics: list } : c;
    }));
  }, [pointClassics]);

  // 本经序位（第 N 穴 / 共 M 穴）：来自 meridian-info 的 points[].index，
  // 卡片与导航都用它——不再依赖 data://points 是否下发 point_index。
  const pointSeq = useMemo(() => {
    const m = new Map<string, { index: number; total: number }>();
    for (const mer of meridianInfo?.meridians ?? []) {
      const total = mer.points.length;
      for (const p of mer.points) if (p.index) m.set(p.code, { index: p.index, total });
    }
    return m;
  }, [meridianInfo]);

  // 导航面板数据：编码/名称/拼音/归经/穴序（穴序来自 meridian-info，与卡片「第 N 穴」同源）
  const navPoints = useMemo<NavPoint[]>(() =>
    Array.from(pointDetails.values()).filter((d) => !d.duplicateOf).map((d) => ({
      code: d.code, name: d.name, pinyin: d.pinyin, meridianId: d.meridianId,
      aliases: d.aliases, catalog: d.catalog,
      pointIndex: pointSeq.get(d.code)?.index,
    })), [pointDetails, pointSeq]);

  const clickStartRef = useRef(0);
  // 点击 → 卡片 commit 的 JS 耗时（不含 3D 重绘）
  useEffect(() => {
    if (callouts.length && clickStartRef.current) {
      const perf: any = ((window as any).__perf ||= {});
      perf.lastClickToCardMs = +(performance.now() - clickStartRef.current).toFixed(2);
      clickStartRef.current = 0;
    }
  }, [callouts]);

  const toastTimerRef = useRef<number | null>(null);
  /** toast 序号：连续弹条时，旧 rAF 不得再起计时器 */
  const toastSeqRef = useRef(0);
  const showToast = useCallback((msg: string) => {
    const seq = ++toastSeqRef.current;
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    // 计时从「真的画出来」之后才开始。3D 场景在弱 GPU/软件渲染下可能阻塞主线程数秒，
    // 若一 setState 就起 2.2s 计时器，用户（和测试）会在画面解锁前就永远错过这条提示。
    requestAnimationFrame(() => {
      if (seq !== toastSeqRef.current) return;
      requestAnimationFrame(() => {
        if (seq !== toastSeqRef.current) return;
        toastTimerRef.current = window.setTimeout(() => {
          if (seq === toastSeqRef.current) setToast(null);
        }, 6000);
      });
    });
  }, []);

  const sendControl = (action: "zoomIn" | "zoomOut" | "reset" | "rotateLeft" | "rotateRight" | "focus" | "view" | "frame", target?: [number, number, number], view?: "front" | "back" | "left" | "right", distance?: number) => {
    setControlCmd({ action, target, view, distance, nonce: Date.now() });
  };

  /**
   * 把一组穴放进画面。
   *
   * 症状/病名/指南的穴位可能分布在背面、腿后或手臂外侧；只高亮不取景，
   * 用户看到的仍是「原来的机位 + 几个看不到的点」。这里按包围盒给一次 frame：
   * 只选正/背（z 主轴），距离由包围球半径 / tan(fov/2) 推。
   */
  const frameCodes = useCallback((codes: string[]) => {
    // 取景坐标必须用「显示坐标」（meridian-surface / extra-surface），不能用 DB 的参考种子：
    // DB 里 366 个双侧穴的 pos_x 全部 > 0（参考坐标只存 +x 一侧），拿它算包围盒会让每组
    // 的质心永远偏 +x，自动取景于是总选右侧机位；侧视下内侧穴（三阴交/血海/内关）落在
    // 另一条腿后面，标记被皮肤挡住，名牌引线就指向看不见的点 —— 用户报的「连线对不上」。
    const shown = new Map<string, Array<[number, number, number]>>();
    for (const p of meridianSurface?.points ?? []) {
      const pos = p?.target?.position;
      if (!pos) continue;
      const code = String(p.key).split(":")[0];
      const list = shown.get(code) ?? [];
      list.push([pos[0], pos[1], pos[2]]);
      shown.set(code, list);
    }
    const pts: Array<[number, number, number]> = [];
    for (const c of codes) {
      const list = shown.get(c);
      if (list?.length) pts.push(...list);
      else {
        const p = pointDetails.get(c)?.position;
        if (p) pts.push(p);
      }
    }
    if (pts.length === 0) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let sx = 0, sy = 0, sz = 0;
    for (const p of pts) {
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]);
      sx += p[0]; sy += p[1]; sz += p[2];
    }
    const n = pts.length;
    const cx = sx / n, cy = sy / n, cz = sz / n;
    const spreadX = maxX - minX, spreadY = maxY - minY, spreadZ = maxZ - minZ;
    const radius = Math.max(0.18, Math.hypot(spreadX / 2, spreadY / 2, spreadZ / 2) + 0.12);
    // 只分正/背，不自动选左右：双侧点已按两侧显示坐标纳入包围盒，质心回到中线；
    // 自动侧视会把内侧穴/前正中线穴送到躯干背面，正是引线错位的来源。左右交给用户转。
    const view: "front" | "back" = cz < -0.02 ? "back" : "front";
    const dist = Math.min(2.6, Math.max(0.7, (radius / Math.tan(Math.PI / 8)) * 1.15));
    sendControl("frame", [cx, cy, cz], view, dist);
  }, [pointDetails, meridianSurface]);

  // 区域过滤：把「区域 id」翻译成「穴位 code 集合」交给覆盖层
  // 必须与列表口径一致：重复登记项（EX-HN3 印堂）不在 3D 里，若算进来，chip/列表/3D 三处数字会不同
  const scopeCodes = useMemo<Set<string> | null>(() => {
    if (!scopeRegion || !regions) return null;
    const set = new Set<string>();
    for (const [code, id] of Object.entries(regions.byPoint)) {
      if (id === scopeRegion && !pointDetails.get(code)?.duplicateOf) set.add(code);
    }
    return set;
  }, [scopeRegion, regions, pointDetails]);

  /** 每区「可见穴数」：与 3D 实际渲染的标记数一致（排除重复登记项） */
  const regionCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const [code, id] of Object.entries(regions?.byPoint ?? {})) {
      if (pointDetails.get(code)?.duplicateOf) continue;
      m.set(String(id), (m.get(String(id)) ?? 0) + 1);
    }
    return m;
  }, [regions, pointDetails]);

  // 区域取景：只把别的穴位藏起来是不够的——背面区域（肩背/腰骶）在正视机位下会被
  // 朝向剔除挡掉，屏幕上只剩两三个点，看起来就像「点了没反应」。所以选区域时同时给
  // 相机一个目标点 + 方位 + 距离，按该区域的包围盒算，保证整区落在画面里。
  // 距离推导：竖直方向半高 / tan(fov/2=22.5°)，水平方向半宽 / (tan22.5° × 1.5 宽高比)。
  const REGION_VIEW: Record<string, "front" | "back"> = useMemo(() => ({
    head: "front", neck: "back", shoulderBack: "back", chestAbdomen: "front",
    lowBack: "back", upperLimb: "front", hand: "front", lowerLimb: "front", foot: "front",
  }), []);

  const regionFrames = useMemo<Record<string, { center: [number, number, number]; distance: number }> | null>(() => {
    if (!regions) return null;
    const sums = new Map<string, { n: number; sy: number; sz: number }>();
    for (const [code, id] of Object.entries(regions.byPoint)) {
      const p = pointDetails.get(code)?.position;
      if (!p) continue;
      const a = sums.get(id) ?? { n: 0, sy: 0, sz: 0 };
      a.n++; a.sy += p[1]; a.sz += p[2];
      sums.set(id, a);
    }
    const out: Record<string, { center: [number, number, number]; distance: number }> = {};
    for (const r of regions.regions) {
      const a = sums.get(r.id);
      if (!a || !a.n) continue;
      const cy = a.sy / a.n, cz = a.sz / a.n;
      let halfW = 0, halfH = 0, halfD = 0;
      for (const [code, id] of Object.entries(regions.byPoint)) {
        if (id !== r.id) continue;
        const p = pointDetails.get(code)?.position;
        if (!p) continue;
        halfW = Math.max(halfW, Math.abs(p[0]));      // 双侧对称，取单侧 x 即半宽
        halfH = Math.max(halfH, Math.abs(p[1] - cy));
        halfD = Math.max(halfD, Math.abs(p[2] - cz));
      }
      const need = Math.max(halfH / 0.414, halfW / 0.62, (halfD + 0.12) / 0.414);
      out[r.id] = { center: [0, cy, cz], distance: Math.min(2.4, Math.max(0.55, need * 1.18)) };
    }
    return out;
  }, [regions, pointDetails]);

  /** 选中/取消选中一个区域：改过滤 + 取景 + 明示反馈（toast），三者缺一都会像「没反应」 */
  const applyRegion = (id: string | null) => {
    const meta = id ? regions?.regions.find((r) => r.id === id) : null;
    if (!id || id === scopeRegion) {
      setScopeRegion(null);
      sendControl("reset");
      if (id) showToast("已退出区域过滤");
      return;
    }
    setScopeRegion(id);
    const f = regionFrames?.[id];
    if (f) sendControl("frame", f.center, REGION_VIEW[id] ?? "front", f.distance);
    showToast(`只看 ${meta?.name ?? id} · ${regionCounts.get(id) ?? meta?.count ?? 0} 穴`);
  };

  const LENS_NAME: Record<BrowseLens, string> = { symptom: "症状", guideline: "指南", region: "部位", meridian: "经络", point: "穴位" };

  /** 切换浏览视角：跨视角互斥，并把被解除的那一侧说清楚（不静默改状态） */
  const changeLens = (lens: BrowseLens) => {
    if (lens === browseLens) return;
    const cleared: string[] = [];
    if (browseLens === "region" && scopeRegion) {
      setScopeRegion(null);
      sendControl("reset");
      cleared.push("部位过滤");
    }
    if (browseLens === "symptom" && (scopeSymptom || scopeDisease)) {
      setScopeSymptom(null);
      setScopeDisease(null);
      setHighlightedPoints([]);
      cleared.push("症状高亮");
    }
    setBrowseLens(lens);
    showToast(cleared.length ? `已切到「${LENS_NAME[lens]}」· ${cleared.join("、")}已解除` : `已切到「${LENS_NAME[lens]}」`);
  };

  const selectSymptom = (symptom: string) => {
    stopTraceIfAny();
    const pts = relations?.symptoms?.[symptom]?.points ?? [];
    setScopeSymptom(symptom);
    setScopeDisease(null);
    setHighlightedPoints(pts);
    setHighlightedMeridian(null);
    setSoloMeridian(false);
    setShowPoints(true);
    setAiResult(null);
    setCallouts([]);
    showToast(`${symptom} · ${pts.length} 穴`);
    // 选症状就取景：不要等「屏内不足一半」的判定，headless/弱机上判定会因主线程阻塞错过时机
    frameCodes(pts);
  };

  /** 古籍病名：高亮该方全部穴位，并把出处放进 toast（学中医必须知道这条从哪来） */
  const selectDisease = (id: string) => {
    stopTraceIfAny();
    const d = relations?.diseases?.find((x) => x.id === id);
    if (!d) return;
    const pts = d.points.map((p) => p.code);
    setScopeDisease(id);
    setScopeSymptom(null);
    setHighlightedPoints(pts);
    setHighlightedMeridian(null);
    setSoloMeridian(false);
    setShowPoints(true);
    setAiResult(null);
    setCallouts([]);
    showToast(`${d.nameSimp} · ${pts.length} 穴　${d.sourceName ?? ""}`);
    frameCodes(pts);
  };

  // ---- 循行：按穴序依次点亮 ----
  // 顺序不编造：正经取 points.point_index（本经第 N 穴），奇经取 vessel_members.ordinal。
  const traceOrder = useCallback((id: string): string[] => {
    const mer = meridianInfo?.meridians.find((m) => m.id === id);
    if (mer) return mer.points.map((p) => p.code);
    const v = meridianInfo?.vessels.find((x) => x.id === id);
    return v ? v.members.map((m) => m.code) : [];
  }, [meridianInfo]);

  const clearTraceTimer = useCallback(() => {
    if (traceTimerRef.current) {
      window.clearInterval(traceTimerRef.current);
      traceTimerRef.current = null;
    }
  }, []);

  /**
   * 自动推进（620ms/穴）。暂停/单步与自动播放共用同一份 traceRef，
   * 所以「暂停 → 继续」从当前 step 接着走，而不是重头。
   *
   * 按墙钟补齐：3D 渲染在弱 GPU/headless 下会阻塞主线程，setInterval 的回调会被推迟；
   * 若只 `step+1`，一次 3s 的阻塞会让循行落后 4 穴（实测 2s 只走 1 穴）。
   * 这里记录上次推进时间，回调时按 elapsed/620 补步。
   */
  const runTraceTimer = useCallback(() => {
    clearTraceTimer();
    traceTimerLastRef.current = performance.now();
    traceTimerRef.current = window.setInterval(() => {
      const cur = traceRef.current;
      if (!cur || cur.paused) { traceTimerLastRef.current = performance.now(); return; }
      const now = performance.now();
      const steps = Math.floor((now - traceTimerLastRef.current) / 620);
      if (steps <= 0) return;
      traceTimerLastRef.current += steps * 620;

      const last = cur.order.length - 1;
      const next = Math.min(last, cur.step + steps);
      // 累积点亮：走过的穴位保持亮，形成「一条被走完的经」
      setHighlightedPoints(cur.order.slice(0, next + 1));
      if (next >= last) {
        clearTraceTimer();
        // 走完停在最后一穴：保留全亮，给学习者一个「这条经走完了」的状态
        const done = { ...cur, step: last, paused: true };
        traceRef.current = done;
        setTrace(done);
        return;
      }
      const ns = { ...cur, step: next };
      traceRef.current = ns;
      setTrace(ns);
    }, 120);
  }, [clearTraceTimer]);

  /** 真正退出：Esc / 点穴 / 换经 / 关经卷 —— 必须把 trace 清掉，否则粗线与幽灵高亮会留着 */
  const stopTrace = useCallback(() => {
    clearTraceTimer();
    traceRef.current = null;
    setTrace(null);
  }, [clearTraceTimer]);

  /** 暂停：只停定时器，保留进度（再点播放从当前穴继续） */
  const pauseTrace = useCallback(() => {
    const cur = traceRef.current;
    if (!cur) return;
    clearTraceTimer();
    const ns = { ...cur, paused: true };
    traceRef.current = ns;
    setTrace(ns);
  }, [clearTraceTimer]);

  const resumeTrace = useCallback(() => {
    const cur = traceRef.current;
    if (!cur) return;
    const ns = { ...cur, paused: false };
    traceRef.current = ns;
    setTrace(ns);
    runTraceTimer();
  }, [runTraceTimer]);

  /** 单步：手动时自动暂停（学习者要停在某一穴想一想） */
  const stepTrace = useCallback((dir: -1 | 1) => {
    const cur = traceRef.current;
    if (!cur) return;
    clearTraceTimer();
    const step = Math.max(0, Math.min(cur.order.length - 1, cur.step + dir));
    const ns = { ...cur, step, paused: true };
    traceRef.current = ns;
    setTrace(ns);
    setHighlightedPoints(cur.order.slice(0, step + 1));
  }, [clearTraceTimer]);

  /** 有循行在跑才停（避免每次点穴都触发一次 setState） */
  const stopTraceIfAny = useCallback(() => {
    if (traceRef.current) stopTrace();
  }, [stopTrace]);

  const startTrace = useCallback((id: string) => {
    const order = traceOrder(id);
    if (!order.length) {
      showToast("这条经络暂无穴位序列（数据未入库），不能循行");
      return;
    }
    stopTrace();
    const st = { id, order, step: 0, paused: false };
    traceRef.current = st;
    setTrace(st);
    setHighlightedMeridian(id);
    setHighlightedPoints([order[0]]);
    setCallouts([]);
    setScopeRegion(null);
    setScopeSymptom(null);
    setScopeDisease(null);
    showToast(`循行 ${MERIDIAN_NAMES[id] ?? id} · 1/${order.length}`);
    // 开始循行先把整条经放进画面：否则从「聚焦某穴后放大的机位」开始，当前穴可能在屏幕外
    frameCodes(order);
    runTraceTimer();
  }, [traceOrder, stopTrace, runTraceTimer, showToast]);

  // 卸载时清定时器（否则离开面板后还在 setState）
  useEffect(() => () => {
    if (traceTimerRef.current) window.clearInterval(traceTimerRef.current);
  }, []);

  // 奇经没有 3D 经线，选中后必须把它所辖穴位点亮，否则屏幕上「什么都没发生」
  useEffect(() => {
    if (!highlightedMeridian || traceRef.current) return;
    const v = meridianInfo?.vessels.find((x) => x.id === highlightedMeridian);
    if (v && v.members.length) setHighlightedPoints(v.members.map((m) => m.code));
  }, [highlightedMeridian, meridianInfo]);

  // 只认库里存在的 code：服务端/AI 返回的未知编码如果原样上屏，会被当成有效穴位
  const aiKnownCodes = useMemo(
    () => (aiResult?.codes ?? []).filter((c) => pointNameMap.has(c)),
    [aiResult, pointNameMap],
  );
  const aiPointSet = useMemo(() => new Set(aiKnownCodes), [aiKnownCodes]);


  // Esc：优先关最上层的浮层（抽屉 → 对话 → 选中），这是桌面端肌肉记忆
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // 由浅入深：自测 → 面板 → AI 结果 → 循行 → 范围 → 选中
      // 面板要在 AI 结果之前：用户按 Esc 的意图是「关掉我正在看的这个窗口」，
      // 而不是先清掉 3D 上那层结果、把窗口留着。
      if (quiz) { setQuiz(null); return; }
      if (panel) { setPanel(null); return; }
      // 指南卡是右侧文档式浮层，层级与面板相当；漏了这一层时 Esc 关不掉，会一直挡住对话/穴位卡
      if (selectedGuideline) { setSelectedGuideline(null); setHighlightedPoints([]); return; }
      if (aiResult) { setAiResult(null); setPointColors(null); return; }
      if (traceRef.current) { stopTrace(); showToast("已停止循行"); return; }
      if (scopeRegion || scopeSymptom || scopeDisease) {
        setScopeRegion(null); setScopeSymptom(null); setScopeDisease(null); sendControl("reset");
        setHighlightedPoints([]);
        showToast("已退出范围过滤");
        return;
      }
      setCallouts([]); setHighlightedPoints([]); setHighlightedMeridian(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, scopeRegion, scopeSymptom, scopeDisease, aiResult, quiz, selectedGuideline, stopTrace, showToast]);

  // GPU 上下文丢失已久仍未恢复 → 给用户一个明确出口，别让他对着空白发呆
  useEffect(() => {
    if (!gpuLost) { setGpuStuck(false); return; }
    const t = window.setTimeout(() => setGpuStuck(true), 6000);
    return () => window.clearTimeout(t);
  }, [gpuLost]);

  // 首屏引导提示：8 秒后自动淡出
  useEffect(() => {
    if (loadingProgress < 100) return;
    const t = window.setTimeout(() => setHintVisible(false), 8000);
    return () => window.clearTimeout(t);
  }, [loadingProgress]);

  // ---- 定位自测：出题与判分 ----
  const QUIZ_POOL = useMemo(
    () => ["LI4", "LI11", "ST36", "ST44", "SP6", "SP3", "HT7", "SI3", "BL40", "BL60", "KI1", "KI3",
      "PC6", "PC7", "TE5", "GB20", "GB34", "LR3", "LR14", "GV20", "GV14", "CV4", "CV12", "CV17",
      "LU7", "LU5", "BL23", "ST25", "SP9", "GB39"],
    [],
  );

  /**
   * 自测池：跟着「刚才在学什么」走，而不是固定 30 穴。
   * 优先级：当前经络（含奇经成员）> 当前批量高亮（症状/病名/指南/AI 结果）> 部位过滤 > 全库兜底。
   * 必须在进入自测时**快照**到 quizPoolRef：nextQuizTarget 会清 highlightedMeridian，
   * 若每次实时算，第 2 题就退回全库了。
   */
  const buildQuizPool = useCallback((): string[] => {
    let pool: string[] = [];
    if (highlightedMeridian) {
      const mer = meridianInfo?.meridians.find((m) => m.id === highlightedMeridian);
      if (mer) pool = mer.points.map((p) => p.code);
      else {
        const v = meridianInfo?.vessels.find((x) => x.id === highlightedMeridian);
        if (v) pool = v.members.map((m) => m.code);
      }
    }
    if (!pool.length && highlightedPoints.length) pool = [...highlightedPoints];
    if (!pool.length && scopeRegion && regions) {
      pool = Object.keys(regions.byPoint).filter((c) => regions.byPoint[c] === scopeRegion);
    }
    if (!pool.length) pool = QUIZ_POOL;
    return pool.filter((c) => pointDetails.has(c));
  }, [highlightedMeridian, meridianInfo, highlightedPoints, scopeRegion, regions, pointDetails, QUIZ_POOL]);
  const quizPoolRef = useRef<string[] | null>(null);
  /**
   * AI 出题时给的那一个穴。
   *
   * 以前这里直接把 quizPoolRef 钉成 [point_code]，结果「下一题」把该穴排除后池为空，
   * 题型与题库一起失效 → 第 2 题永远退回 3D 定位题（2026-12-01 用户实测）。
   * 现在只记下这个穴，出下一题时按它所属经络展开题池（语义：测这条经）。
   */
  const quizScopeRef = useRef<string | null>(null);
  /** 上一次用的题型：切题型 / 下一题 / 底栏再进都沿用它，别答到一半题型自己跳回去 */
  const quizKindRef = useRef<QuizKind>("location");

  /** 该穴能否出这种题：兼类穴不能出穴类题（另一个正确类别会被判错） */
  const quizKindFits = useCallback((code: string, kind: QuizKind): boolean => {
    const d = pointDetails.get(code);
    if (!d) return false;
    if (kind === "meridian") return !!d.meridianId && (meridianInfo?.meridians.length ?? 0) >= 4;
    if (kind === "category") return (d.categories?.length ?? 0) === 1;
    return true;
  }, [pointDetails, meridianInfo]);

  /**
   * 本地生成选择题（归经 / 穴类）。
   *
   * 题型原本只由 AI 的 start_quiz 产生，学生自己进自测永远只有定位题 —— 这里补上
   * 客户端出题能力：数据都在 pointDetails / meridianInfo 里，不必再问服务端。
   * 返回 null = 数据不够（归经名缺失 / 该穴没有唯一穴类），调用方退回定位题。
   */
  const buildQuizChoice = useCallback((kind: "meridian" | "category", code: string, name: string) => {
    if (kind === "meridian") {
      const merId = pointDetails.get(code)?.meridianId;
      const all = meridianInfo?.meridians ?? [];
      const correct = all.find((m) => m.id === merId);
      if (!merId || !correct || all.length < 4) return null;
      const options = [
        { code: merId, name: correct.name },
        ...all.filter((m) => m.id !== merId).sort(() => Math.random() - 0.5).slice(0, 3)
          .map((m) => ({ code: m.id, name: m.name })),
      ].sort(() => Math.random() - 0.5);
      return {
        question: `穴位「${name}（${code}）」属于哪条经络？`,
        answerCode: merId,
        options,
      };
    }
    // 穴类：选项取库内出现过的全部类别（与服务端 start_quiz 一致，别写死 7 类）
    const cats = pointDetails.get(code)?.categories ?? [];
    if (cats.length !== 1) return null;
    const all = new Set<string>();
    for (const d of pointDetails.values()) for (const c of d.categories ?? []) all.add(c);
    if (all.size < 2) return null;
    return {
      question: `穴位「${name}（${code}）」属于哪个穴类？`,
      answerCode: cats[0],
      options: [...all].sort(() => Math.random() - 0.5).map((c) => ({ code: c, name: c })),
    };
  }, [pointDetails, meridianInfo]);

  const nextQuizTarget = useCallback((prevCode?: string, kind?: QuizKind) => {
    const wantKind = kind ?? quizKindRef.current;
    // 只出「屏幕内、看得见、点得到」的穴：否则用户得先转模型/缩放才能作答
    const pickable = new Set(pickableCodesRef.current?.() ?? []);
    const visible = new Set(visibleCodesRef.current?.() ?? []);
    // 题池：底栏入口的快照 > AI 出题时那个穴所属经络 > 全库
    let pool0: string[] | null = quizPoolRef.current?.length ? quizPoolRef.current : null;
    if (!pool0 && quizScopeRef.current) {
      const mid = pointDetails.get(quizScopeRef.current)?.meridianId;
      const pts = meridianInfo?.meridians.find((m) => m.id === mid)?.points.map((p) => p.code);
      if (pts?.length) pool0 = pts;
    }
    if (!pool0) pool0 = QUIZ_POOL;
    const usable = (c: string) => pointDetails.has(c) && c !== prevCode;
    // 题型优先于题池：池里没有合适题型就扩到全库，而不是把题型降级成定位题
    //（原来的 `!fit.length → 定位` 会让「AI 出的选择题答完第 1 题」直接跳回定位题）
    let cand = pool0.filter((c) => usable(c) && quizKindFits(c, wantKind));
    if (!cand.length) cand = QUIZ_POOL.filter((c) => usable(c) && quizKindFits(c, wantKind));
    if (!cand.length) cand = pool0.filter(usable);
    if (!cand.length) cand = QUIZ_POOL.filter(usable);
    const inView = cand.filter((c) => pickable.has(c));
    const inVis = cand.filter((c) => visible.has(c));
    const pool = inView.length > 0 ? inView : inVis.length > 0 ? inVis : cand;
    // 洗牌后逐个做真实射线校验：少数穴位标记略在皮肤内侧，可见却点不中
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    const verified = shuffled.filter((c) => pickableCodeRef.current?.(c) ?? true).slice(0, 12);
    const pool2 = verified.length > 0 ? verified : shuffled;
    const pick = pool2[Math.floor(Math.random() * pool2.length)] ?? "LI4";
    const d = pointDetails.get(pick);
    const name = d?.name ?? pick;
    // 能不能出选择题看「抽中的这个穴」是否合适，不看池子里还剩几个
    const choice = wantKind !== "location" && quizKindFits(pick, wantKind)
      ? buildQuizChoice(wantKind, pick, name)
      : null;
    quizKindRef.current = choice ? wantKind : "location";
    setQuiz((old) => ({
      targetCode: pick,
      targetName: name,
      asked: old?.asked ?? 0,
      correct: old?.correct ?? 0,
      last: null,
      kind: quizKindRef.current,
      question: choice?.question,
      options: choice?.options,
      answerCode: choice?.answerCode,
    }));
    // 出题时清掉一切高亮，避免「靠名字标签直接看答案」
    setCallouts([]);
    setHighlightedPoints([]);
    setHighlightedMeridian(null);
  }, [pointDetails, QUIZ_POOL, quizKindFits, buildQuizChoice, meridianInfo]);

  // code 为空串 = 点到空白处（quiz 里也要给反馈，否则像卡住了）
  const answerQuiz = useCallback((code: string) => {
    setQuiz((old) => {
      if (!old || old.reveal) return old;
      // 点在空白处不算一次作答：手滑不该被记成错，也不该占掉这题的第一次机会
      if (!code) {
        return { ...old, last: { code: "", name: "空白处", ok: false, dist: 0 } };
      }
      const d = pointDetails.get(code);
      const target = pointDetails.get(old.targetCode);
      // 选择题（归经/穴类）的正确答案不是目标穴位本身
      const ok = old.options?.length ? code === old.answerCode : code === old.targetCode;
      let dist = 0;
      if (!ok && d?.position && target?.position) {
        const dx = d.position[0] - target.position[0];
        const dy = d.position[1] - target.position[1];
        const dz = d.position[2] - target.position[2];
        dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      }
      const firstAnswer = old.last === null;
      const pickedName = old.options?.find((o) => o.code === code)?.name ?? d?.name ?? code;
      return {
        ...old,
        asked: old.asked + (firstAnswer ? 1 : 0),
        correct: old.correct + (firstAnswer && ok ? 1 : 0),
        picked: old.options?.length ? code : old.picked,
        last: { code, name: pickedName, ok, dist },
      };
    });
  }, [pointDetails]);

  /** 答错后「看这个穴」：给出正确位置（聚焦 + 开卡），3D 点击暂不作答 */
  const revealQuiz = useCallback(() => {
    const cur = quizRef.current;
    if (!cur) return;
    const d = pointDetails.get(cur.targetCode);
    if (d?.position) sendControl("focus", d.position);
    setQuiz((old) => (old ? { ...old, reveal: true } : old));
    linkageRef.current?.dispatch({ type: "point_selected", code: cur.targetCode, source: "card", mode: "expanded" });
  }, [pointDetails]);

  // 选择变了（AI / 自测 / 批量 / 关闭）→ 点击侧失效，回退「最正对相机」逻辑
  useEffect(() => {
    if (preferredSide && (highlightedPoints.length !== 1 || highlightedPoints[0] !== preferredSide.code)) {
      setPreferredSide(null);
    }
  }, [highlightedPoints, preferredSide]);

  // 供稳定回调读取最新 quiz / 判分函数
  const visibleCodesRef = useRef<(() => string[]) | null>(null);
  const pickableCodesRef = useRef<(() => string[]) | null>(null);
  /** 某穴此刻是否点得到（真实射线校验，用于自测出题） */
  const pickableCodeRef = useRef<((code: string) => boolean) | null>(null);
  const quizRef = useRef<QuizState | null>(null);
  quizRef.current = quiz;
  const answerQuizRef = useRef(answerQuiz);
  answerQuizRef.current = answerQuiz;

  // 稳定引用，避免教学覆盖层在每次渲染时被销毁重建
  const onPointClick = useCallback((code: string, side: 1 | -1) => {
    clickStartRef.current = performance.now();
    // 自测中点击 = 作答，不弹卡片（否则卡片上有穴名，等于给答案）
    if (quizRef.current) {
      // 揭晓态：已经在看答案了，再点穴位不该继续判分
      if (quizRef.current.reveal) return;
      answerQuizRef.current(code);
      return;
    }
    // 用户主动点穴 = 打断循行：否则 620ms 后定时器会把高亮改回去，看起来像「点了没用」
    stopTraceIfAny();
    // 点中的穴要发光（docs/design/26 §2）：3D 自己触发的点击不再走 highlightPoint
    // （那条路会顺带 focusCamera 把镜头拉过去，点一下就飞镜头很烦），所以这里只补高亮。
    setHighlightedPoints([code]);
    setPreferredSide({ code, side });
    linkageRef.current?.dispatch({ type: "point_selected", code, source: "3d", side });
  }, [stopTraceIfAny]);

  const onEmptyClick = useCallback(() => {
    if (quizRef.current) {
      if (quizRef.current.reveal) return;
      answerQuizRef.current("");
      return;
    }
    stopTraceIfAny();
    setCallouts([]);
    setHighlightedPoints([]);
    setHighlightedMeridian(null);
    setSoloMeridian(false);
  }, [stopTraceIfAny]);

  const linkageRef = useRef<LinkageEngine | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<PerspectiveCamera | null>(null);
  const rendererRef = useRef<WebGLRenderer | null>(null);
  // 按需重绘入口：覆盖层改完 Three 对象后请求补画一帧（渲染是 dirty-flag）
  const invalidateRef = useRef<(() => void) | null>(null);

  /**
   * 浮层坐标的唯一事实源：canvas 的真实矩形。
   *
   * 之前卡片/名牌用 `window.innerWidth/Height` 的 React 快照，射线/标记用 canvas rect；
   * 宿主改 iframe、浏览器缩放、DPR 变化时两者会不同步 → 引线漂移。
   * 这里每帧现读，宽度/高度永远和渲染器一致。
   */
  const getCanvasRect = useCallback(() => {
    const el = rendererRef.current?.domElement;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height };
  }, []);

  const [atlas, setAtlas] = useState<any>(null);
  const [bodyData, setBodyData] = useState<ArrayBuffer | null>(null);
  const [relations, setRelations] = useState<RelationsData | null>(null);
  // AI 回答回填（answer_question 工具经 ontoolinput 回填，供对话浮层显示 + 联动点亮）
  const [aiAnswer, setAiAnswer] = useState<{ question: string; answer: string; points: string[] } | null>(null);

  // 进度单调递增：模型构建完成（100）后，后续数据加载（surface/points）
  // 不得把进度回退，否则会一直卡在「加载中... 95%」。
  const updateProgress = useCallback((p: number) => {
    setLoadingProgress((prev) => (prev >= 100 ? prev : Math.max(prev, p)));
  }, []);

  const callbacks: LinkageCallbacks = {
    highlightPoint: (code) => { stopTraceIfAny(); setHighlightedPoints([code]); },
    highlightPoints: (codes) => {
      stopTraceIfAny();
      setHighlightedPoints(codes);
      if (codes.length > 1) showToast(`已点亮 ${codes.length} 个穴位`);
    },
    highlightMeridian: (id, source) => {
      stopTraceIfAny();
      // 选经即筛选（docs/design/26 §5）：
      // 只有「从浏览列表选十二正经/任督」才自动只显示本经；关系跳转、古籍、AI 结果都不动范围，
      // 否则一次 AI 回答会把画面清空得只剩一条经。
      if (!id) {
        setHighlightedMeridian(null);
        setSoloMeridian(false);
        return;
      }
      const isJing = MERIDIAN_DATA.some((m) => m.id === id);
      if (source === "browse" && highlightedMeridian === id) {
        // 再点同一行 = 取消筛选
        setHighlightedMeridian(null);
        setSoloMeridian(false);
        return;
      }
      setHighlightedMeridian(id);
      if (source === "browse") {
        // 奇经没有 3D 经线，开独显会「全灭但底栏显示独显」，故只在 14 经上生效
        setSoloMeridian(isJing);
      }
    },
    focusCamera: (code) => {
      const d = pointDetails.get(code);
      if (d?.position) sendControl("focus", d.position);
    },
    showCallout: (data) => {
      // 只保留一张卡片：点新穴位时，旧穴位卡片自动关闭
      const rel = relations?.pointRelations?.[data.code] ?? null;
      // 本经序位必须在这里注入：PointCalloutData 声明了 pointIndex/pointTotal，
      // 但 linkage-engine 没有这两个数据（它只持有 pointDetails），漏注入则「第 N 穴」永不显示。
      const seq = pointSeq.get(data.code);
      // 注意：这里必须 ...data 展开——曾因逐字段重建把 classics/aliases/modern 丢掉，
      // 表现是「古籍 tab 空白、主治只剩古那段」。
      setCallouts([{
        ...data,
        code: data.code, name: data.name || "", meridianId: data.meridianId || "",
        meridianName: MERIDIAN_NAMES[data.meridianId || ""] || data.meridianName || "",
        categories: data.categories || [], keyIndications: data.keyIndications || "",
        location: data.location || "", position: data.position || [0, 0, 0],
        // 点击侧显式落位：卡片引线用 anchorWorldOf(code, side) 选同侧实例
        side: data.side,
        pointIndex: seq?.index ?? null, pointTotal: seq?.total,
        mode: data.mode || "compact", activeTab: data.activeTab || "basic",
        relations: rel,
        // 先不可见：CalloutLayer 第一帧算完位置再打开，否则卡片会先在左上角 (0,0) 闪一下
        screenX: 0, screenY: 0, anchorX: 0, anchorY: 0, visible: false, opacity: 1,
      }]);
    },
    closeCallout: (code) => setCallouts((prev) => prev.filter((c) => c.code !== code)),
    setCalloutMode: (code, mode) => setCallouts((prev) => prev.map((c) => c.code === code ? { ...c, mode } : c)),
    setCalloutTab: (code, tab) => setCallouts((prev) => prev.map((c) => c.code === code ? { ...c, activeTab: tab } : c)),
    openBookDrawer: (data) => {
      setBookOpen(true);
      if (data?.anchor) setBookAnchor(data.anchor);
      // 从穴位卡进来时，必须把卷切到该条古籍所在的卷，否则停在默认卷一 → 看起来是空页
      if (data?.bookId && data?.vol != null) setBookSel({ bookId: data.bookId, vol: data.vol });
    },
    scrollBookToPoint: (code) => setBookAnchor(code),
    scrollBookToMeridian: (id) => setBookAnchor(`meridian-${id}`),
    isBookOpen: () => bookOpen,
    traceMeridian: (id) => setHighlightedMeridian(id),
    writeAnalysisCards: (cards, analysisType) => {
      if (analysisType === "annotation") {
        if (cards.length > 0) setBookAnnotation(cards[0].content ?? cards[0].title ?? "");
        return;
      }
      // 卡片已取消「AI 分析」tab（知识不允许 AI 生产）；AI 卡片只用于古籍注释

    },
  };

  /**
   * 本经上一穴 / 下一穴 —— 学习主循环里最高频的动作。
   * 序位来自 meridian-info 的 points[].index（与「第 N 穴 / 共 M 穴」同源）；
   * 保持当前卡片形态（展开卡里翻页不退回紧凑卡）。
   */
  const gotoAdjacentPoint = useCallback((code: string, dir: -1 | 1) => {
    const d = pointDetails.get(code);
    if (!d) return;
    const mer = meridianInfo?.meridians.find((m) => m.id === d.meridianId);
    if (!mer) { showToast("经外奇穴不在本经穴序里"); return; }
    const list = mer.points;
    const i = list.findIndex((p) => p.code === code);
    if (i < 0) return;
    const target = list[i + dir];
    if (!target) { showToast(dir < 0 ? "已是本经第一穴" : "已是本经最后一穴"); return; }
    const mode = callouts[0]?.mode === "expanded" ? "expanded" : "compact";
    stopTraceIfAny();
    linkageRef.current?.dispatch({ type: "point_selected", code: target.code, source: "card", mode });
  }, [pointDetails, meridianInfo, callouts, stopTraceIfAny, showToast]);

  // 键盘 ←/→ 翻本经穴位（输入框里打字时不劫持）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const c = callouts[0];
      if (!c || quizRef.current) return;
      e.preventDefault();
      gotoAdjacentPoint(c.code, e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [callouts, gotoAdjacentPoint]);

  // ---- 工具调用 → 界面（AI→UI 通道）----
  // 两个真实世界的坑，2026-11-27 用户实测复现：
  //   ① App 被 open_acupuncture_app 创建时，ontoolinput 早于 React 副作用执行，
  //      此时 linkageRef 还是 null → 首屏 initial_points 被静默丢掉；
  //   ② hostContext.toolInfo 只描述「实例化 View 的工具」，后续调用不会更新它 →
  //      highlight_points 到达时名字仍是 open_acupuncture_app，switch 全不命中。
  // 对策：早到的输入先入队、引擎与 3D 就绪后补放；工具名以参数形状为准（见 resolveToolName）。
  const pendingToolInputsRef = useRef<Array<{ name?: string; args: Record<string, any> }>>([]);
  const applyToolInputRef = useRef<(name: string | undefined, args: Record<string, any>) => void>(() => {});
  /** 最近一次已点亮的集合：tool-result 兜底路径靠它判断「是否已经亮过」 */
  const highlightedPointsRef = useRef<string[]>(highlightedPoints);
  highlightedPointsRef.current = highlightedPoints;
  /** 最近一次由 tool-input 通道处理过的 show_point 穴码：tool-result 兜底据此去重 */
  const shownByInputRef = useRef<string | null>(null);
  /** 同上，trace_meridian 的经络代码 */
  const shownMeridianByInputRef = useRef<string | null>(null);
  /**
   * 最近一次已回填的 answer_question 答案正文。
   *
   * 同一次调用可能同时经 tool-input（派发给创建视图）与 tool-result（兜底）到达，
   * 也可能两条都落进 pending 队列后各补放一次 —— 只比答案文本就够了：
   * 同一份答案重复回填没有意义（浮层重开、结果条重设）。代价是「原样再问一遍、
   * 答案一字不差」时不会重开浮层，实际几乎不会发生。
   */
  const answeredByInputRef = useRef<string | null>(null);

  /**
   * 展示型工具能不能落地，取决于数据而不是「引擎存不存在」。
   *
   * 2026-12-01 实证（用户：AI 说选中了合谷，屏幕上既没亮也没有卡）：
   * 视图由 show_point 自己创建时，tool-input 在 3D 数据读完之前就到达 —— 此时引擎早就
   * 建好了（首个 commit 就建），于是立刻 dispatch：`pointDetails.get("LI4")` 是空的
   * → 不弹卡；`focusCamera` 拿不到坐标 → 相机不动；合谷在手背，用户在正面视角里
   * 根本看不到那点高亮。更糟的是队列只在 `!linkage` 时才用，之后数据到了也不会补放，
   * 于是一次调用永久失效。判据必须是「穴位/经络/关系数据已就绪」。
   */
  const dataReady = points.length > 0 && pointDetails.size > 0 && !!meridianSurface && !!relations;
  const dataReadyRef = useRef(dataReady);
  dataReadyRef.current = dataReady;

  const applyToolInput = (hintName: string | undefined, args: Record<string, any>): void => {
    const linkage = linkageRef.current;
    if (!linkage || !dataReadyRef.current) {
      // 引擎或数据还没就绪：先存着，别丢（首屏点亮、冷启动直调展示工具都走这条路）
      pendingToolInputsRef.current.push({ name: hintName, args });
      return;
    }
    const name = resolveToolName(hintName, args);
    switch (name) {
      case "highlight_points":
        linkage.dispatch({ type: "points_selected", codes: args.codes || [], source: "ai" });
        // colors 是 AI 用来分组的（如主穴红、配穴青）；之前整包丢弃，等于该参数无效
        setPointColors(args.colors && Object.keys(args.colors).length ? args.colors : null);
        // 与 answer_question 同一套结果条：亮完要能看见亮了哪些、能清、能逐个看
        if (Array.isArray(args.codes) && args.codes.length) {
          setAiResult({ question: "", codes: args.codes });
        }
        break;
      case "trace_meridian": linkage.dispatch({ type: "meridian_selected", id: args.meridian_id, source: "ai" }); shownMeridianByInputRef.current = args.meridian_id; break;
      case "show_point":
        // 展示专用工具：选中该穴 → 高亮标记 + 打开详情卡（mode 控制小卡/展开）
        shownByInputRef.current = args.point_code;
        linkage.dispatch({
          type: "point_selected",
          code: args.point_code,
          source: "ai",
          mode: args.mode === "expanded" ? "expanded" : "compact",
        });
        break;
      case "query_point":
        // 纯查询：定义里已经没有 ui meta，App 不该收到它的 tool-input。
        // 真收到也什么都不做——查询绝不该改动画面（这正是「查一次弹一个窗口」的教训）。
        break;
      case "open_acupuncture_app": {
        if (args.initial_points) linkage.dispatch({ type: "points_selected", codes: args.initial_points, source: "ai" });
        // initial_view 之前被忽略：AI 说「看背面」而画面停在正面，等于工具参数无效
        const v = args.initial_view;
        if (v === "back" || v === "side" || v === "front") {
          sendControl("view", undefined, v === "side" ? "left" : v);
        }
        break;
      }
      case "write_analysis_cards": callbacks.writeAnalysisCards(args.cards || [], args.analysis_type); break;
      case "open_book": {
        const bid = args.book_id ?? args.classic_id;
        if (bid) {
          setClassicId(bid);
          setBookSel((prev) => ({ bookId: bid, vol: args.volume ?? (prev.bookId === bid ? prev.vol : 1) }));
        } else if (args.volume) {
          setBookSel((prev) => ({ ...prev, vol: args.volume }));
        }
        setBookHighlightTerms(Array.isArray(args.highlight_terms) ? args.highlight_terms : []);
        callbacks.openBookDrawer(args);
        break;
      }
      case "answer_question": {
        // AI 回答学生提问：浮层显示回答 + 点亮涉及穴位 + 定位古籍
        const answerText = String(args.answer ?? "");
        // 同一份答案经两条通道到达时只回填一次（详见 answeredByInputRef 注释）
        if (answerText && answeredByInputRef.current === answerText) break;
        answeredByInputRef.current = answerText;
        setAiAnswer({ question: args.question || "", answer: args.answer || "", points: args.points || [] });
        setDialogVisible(true);
        // AI 结果单独一层（粉色），与选中/症状高亮分开；结果条可一键清
        setAiResult({ question: args.question || "", codes: args.points || [] });
        if (args.meridians?.length) {
          linkage.dispatch({ type: "meridian_selected", id: args.meridians[0], source: "ai" });
        }
        break;
      }
    }
  };
  // 每渲染刷新引用：ontoolinput 回调闭包可能比一次渲染活得久，读 ref 才拿得到最新闭包
  applyToolInputRef.current = applyToolInput;

  const { app, error } = useApp({
    appInfo: { name: "TCM Acupuncture App", version: "2.0.0" },
    capabilities: {},
    onAppCreated: (app: App) => {
      app.ontoolinput = async (input: any) => {
        // tool-input 通知只带 arguments，不带工具名；toolInfo 可能一直是实例化它的那个工具
        const hint = (app.getHostContext()?.toolInfo?.tool?.name
          ?? input.toolCall?.name ?? input.name ?? input.toolName) as string | undefined;
        const args = (input.arguments ?? input.toolCall?.arguments ?? {}) as Record<string, any>;
        applyToolInputRef.current(hint, args);
      };
      // AI 出的题在 tool-result 里（tool-input 只有 topic/difficulty），必须在这里接。
      // 之前 ontoolinput 没有 case、ontoolresult 是空实现 → AI 说「做个小测验」，界面不动。
      app.ontoolresult = async (result: any) => {
        // 兜底：规范只保证「创建 View 的那次调用」把 tool-input 推给 App。若宿主对
        // 后续调用只推 tool-result，点亮就会永远不生效 —— 用 structuredContent 补一次。
        // 已经亮过的集合不重复应用（避免重复 toast 与多余渲染）。
        const sh: any = result?.structuredContent;
        if (Array.isArray(sh?.highlighted)) {
          const cur = highlightedPointsRef.current;
          const same = cur.length === sh.highlighted.length && sh.highlighted.every((c: string) => cur.includes(c));
          if (!same) applyToolInputRef.current("highlight_points", { codes: sh.highlighted, colors: sh.colors });
        }
        // show_point 同理：structuredContent = { code, name, mode, found }。
        // 有的宿主只把 tool-result 推给「本次调用创建的视图」，tool-input 反而丢在
        // 握手窗口里 —— 没有这条兜底，展示型工具就静默失效（与 highlight_points 同一个坑）。
        if (typeof sh?.code === "string" && sh.found !== false && typeof sh.mode === "string") {
          if (shownByInputRef.current !== sh.code) {
            applyToolInputRef.current("show_point", { point_code: sh.code, mode: sh.mode });
          }
        }
        // trace_meridian：structuredContent = { meridian_id, route }
        if (typeof sh?.meridian_id === "string" && Array.isArray(sh.route) && shownMeridianByInputRef.current !== sh.meridian_id) {
          applyToolInputRef.current("trace_meridian", { meridian_id: sh.meridian_id });
        }
        // answer_question：structuredContent = { question, answer, points, meridians, classic_id, principle }
        // 与前三个同一个坑，只是更隐蔽：AI 的回答正文本来就写在聊天框里，学生看得见文字，
        // 于是「浮层没弹、穴位没亮」不会被察觉成故障（2026-12-01 用户追问「为何没提交给 App」）。
        // 判据只用必填字段 answer —— 它是这个工具独有的，不会和别的工具返回撞形状。
        if (typeof sh?.answer === "string" && sh.answer) {
          applyToolInputRef.current("answer_question", {
            question: typeof sh.question === "string" ? sh.question : "",
            answer: sh.answer,
            points: Array.isArray(sh.points) ? sh.points : [],
            meridians: Array.isArray(sh.meridians) ? sh.meridians : [],
          });
        }
        // 出题的判据是 structuredContent.quiz，不依赖可能过期的 toolInfo
        const q = result?.structuredContent?.quiz;
        if (!q) return;
        // 选项形状归一化：meridian 是 [{code,name}]，category 是 string[]
        const options: Array<{ code: string; name: string }> = (Array.isArray(q.options) ? q.options : []).map((o: any) =>
          typeof o === "string" ? { code: o, name: o } : { code: o.code, name: o.name ?? o.code });
        setPanel(null);
        sendControl("reset");
        // 题池范围不在这里钉死：只记住这个穴，出下一题时按它所属经络展开（见 nextQuizTarget）
        quizPoolRef.current = null;
        quizScopeRef.current = q.point_code ?? null;
        const qKind: QuizKind = q.type === "meridian" || q.type === "category" ? q.type : "location";
        quizKindRef.current = qKind;
        setQuiz({
          targetCode: q.point_code ?? "",
          targetName: q.point_name ?? q.question ?? "",
          asked: 0, correct: 0, last: null,
          kind: qKind,
          question: q.question,
          options: options.length ? options : undefined,
          answerCode: q.correct_answer,
        });
        setCallouts([]);
        setHighlightedPoints([]);
        setHighlightedMeridian(null);
      };
      app.onerror = console.error;
      // 宿主切换布局 / displayMode 变化时同步（如全屏、pip、用户手动切换）
      app.onhostcontextchanged = (ctx: any) => {
        if (ctx?.displayMode) setDisplayMode(ctx.displayMode);
      };
    },
  });

  // 引擎随数据重建：LinkageEngine 构造时就抓住了 pointDetails，不重建会拿到空表
  useEffect(() => {
    linkageRef.current = new LinkageEngine(app, callbacks, pointDetailsWithClassics);
  }, [app, bookOpen, relations, pointDetailsWithClassics, bodyData]);

  // 补放：数据就绪之前到达的 tool-input（冷启动直调 show_point / highlight_points 走这条）
  // 必须在「引擎 effect 之后」声明，才能保证 dispatch 用的是刚建好的引擎。
  useEffect(() => {
    if (!dataReady || !linkageRef.current) return;
    if (!pendingToolInputsRef.current.length) return;
    const queued = pendingToolInputsRef.current;
    pendingToolInputsRef.current = [];
    queued.forEach((q) => applyToolInputRef.current(q.name, q.args));
  }, [dataReady]);

  // 响应式：窗口 resize 时更新浮层尺寸
  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 读取宿主当前显示模式（inline / fullscreen）
  useEffect(() => {
    if (app) {
      const mode = app.getHostContext()?.displayMode;
      if (mode) setDisplayMode(mode);
    }
  }, [app]);

  // —— 全屏 ——
  // 根因：WorkBuddy 桌面版对 ui/request-display-mode 是「回声式」实现——宿主只把
  // 当前 hostContext.displayMode 原样返回（恒为 inline / 面板模式），并不会真正切换
  // 容器布局；因此 requestDisplayMode 既不报错也不生效，界面上就是「点了没反应」。
  // 但宿主 sandbox iframe 的 allow 白名单里放行了 fullscreen（专供 App 内
  // Element.requestFullscreen），所以这里改为「浏览器原生全屏优先、协议请求兜底」。
  const [isDomFullscreen, setIsDomFullscreen] = useState(false);
  // 宿主既不支持协议全屏、浏览器全屏又被拒时的兜底：App 内沉浸布局（隐藏多余 chrome）
  const [immersive, setImmersive] = useState(false);
  // 经络卡（横版经卷）：选中任一经络/奇经即出现；自测与沉浸模式让位
  const meridianScrollVisible = !!highlightedMeridian && !immersive && !quiz && !!meridianInfo;
  /** 选中了经络但经络数据没加载成功：给出明确提示，而不是「点了什么都不发生」 */
  const meridianDataMissing = !!highlightedMeridian && !meridianInfo;
  // 底栏在窄窗口会折成两行（58px），56 会让经卷压住底栏 → 固定留 78
  const scrollBottom = immersive ? 16 : 78;
  /** 经卷实际高度：与 meridian-scroll 同源；只有开穴位卡时让位（循行不缩：经卷在右侧，不压人体） */
  const scrollHeight = meridianScrollVisible
    ? meridianScrollHeight(viewport.height, callouts.length > 0)
    : 0;
  /** 经卷宽度（右下角），卡片/名牌据此避让右侧 */
  const meridianWidth = meridianScrollVisible ? meridianScrollWidth(viewport.width) : 0;
  /** 浮层右侧避让：书架优先（更宽），其次经卷 */
  const overlayRightInset = Math.max(
    bookOpen ? Math.round(viewport.width * bookWidth) : 0,
    meridianWidth ? meridianWidth + 12 : 0,
  );

  /**
   * 名牌去重：穴卡已经打开的那个穴不再出 hover 名牌。
   *
   * 3D 层只在「状态变化」时推名牌，点开卡的动作里 3D 状态先变、`suppressedTagCodes`
   * 后到，于是悬停名牌会留在卡片旁边（"点击后名牌消失，只剩详情卡" 一直是红的）。
   * 在渲染这里按当前卡片集合过滤，时序就不重要了。
   */
  const openCalloutCodes = new Set(callouts.map((c) => c.code));
  const visibleNameTags = nameTags.filter((t) => !(t.kind === "hover" && t.code && openCalloutCodes.has(t.code)));


  useEffect(() => {
    const sync = () => setIsDomFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const toggleDisplayMode = async () => {
    const isFull = isDomFullscreen || displayMode === "fullscreen";

    // ---- 退出 ----
    if (isFull) {
      let exited = false;
      if (document.fullscreenElement) {
        try { await document.exitFullscreen(); exited = true; } catch (e) { console.warn("[fullscreen] exit failed:", e); }
      }
      if (displayMode === "fullscreen" && app) {
        try {
          const res = await app.requestDisplayMode({ mode: "inline" }, { timeout: 1500 });
          setDisplayMode(res.mode);
          if (res.mode === "inline") exited = true;
        } catch (e) { console.warn("[fullscreen] host restore inline failed:", e); }
      }
      showToast(exited ? "已退出全屏" : "退出全屏失败，请按 Esc 重试");
      return;
    }
    if (immersive) {
      setImmersive(false);
      showToast("已退出沉浸模式");
      return;
    }

    // ---- 进入 ----
    // ① 宿主协议（Claude Desktop 等真实现的宿主会返回 fullscreen）
    let hostMode: string | undefined;
    if (app) {
      const available = app.getHostContext()?.availableDisplayModes ?? [];
      if (available.length === 0 || available.includes("fullscreen")) {
        try {
          const res = await app.requestDisplayMode({ mode: "fullscreen" }, { timeout: 1500 });
          hostMode = res?.mode;
          if (res?.mode === "fullscreen") {
            setDisplayMode("fullscreen");
            showToast("已进入全屏");
            return;
          }
        } catch (e) {
          hostMode = "err";
          console.info("[fullscreen] host requestDisplayMode unavailable:", e);
        }
      }
    }

    // ② 浏览器原生全屏（WorkBuddy 桌面版走这条；宿主 iframe 的 allow 已放行 fullscreen）
    let fsError = "";
    if (document.fullscreenEnabled) {
      try {
        await (document.documentElement as any).requestFullscreen({ navigationUI: "hide" });
        if (document.fullscreenElement) {
          showToast("已进入全屏（按 Esc 退出）");
          return;
        }
        fsError = "noElement";
      } catch (e: any) {
        fsError = `${e?.name ?? "Error"}`;
        console.warn("[fullscreen] requestFullscreen rejected:", e);
      }
    } else {
      fsError = "disabled";
    }

    // ③ 兜底：沉浸布局（至少把界面 chrome 收起来，露出最大视野）
    setImmersive(true);
    showToast(`窗口全屏不可用（fs=${document.fullscreenEnabled ? 1 : 0} host=${hostMode ?? "-"} ${fsError}），已切换沉浸模式`);
    console.warn("[fullscreen] fallback immersive", { hostMode, fsError, enabled: document.fullscreenEnabled });
  };

  // 当前上下文（用户提问时随消息提交；浮层打开期间状态变化也会增量推送）
  // 只拼「界面已知」的事实，不推断、不总结——模型据此知道用户在看什么。
  const selectionContext = useMemo(() => {
    const bits: string[] = [];
    const c = callouts[0];
    if (c) {
      const tabName = c.activeTab === "indications" ? "主治" : c.activeTab === "classics" ? "古籍" : c.activeTab === "relations" ? "关系" : "详情";
      bits.push(`当前选中穴位：${c.name}（${c.code}，${c.meridianName}）${c.pointIndex ? `，本经第 ${c.pointIndex} 穴` : ""}${c.activeTab !== "basic" ? `，正在看「${tabName}」页` : ""}。`);
    }
    if (highlightedMeridian) bits.push(`当前经络：${MERIDIAN_NAMES[highlightedMeridian] ?? highlightedMeridian}。`);
    if (scopeRegion) bits.push(`范围：只看${regions?.regions.find((r) => r.id === scopeRegion)?.name ?? scopeRegion}。`);
    if (scopeSymptom) bits.push(`范围：症状「${scopeSymptom}」相关穴位。`);
    if (scopeDisease) {
      const d = relations?.diseases?.find((x) => x.id === scopeDisease);
      bits.push(`范围：古籍病名「${d?.nameSimp ?? scopeDisease}」的配穴${d?.sourceName ? `（${d.sourceName}）` : ""}。`);
    }
    if (selectedGuideline) {
      const g = guidelines?.guides.find((x) => x.id === selectedGuideline);
      bits.push(`范围：循证指南「${g?.diseaseModern ?? ""}${g?.intervention ? ` · ${g.intervention}` : ""}」。`);
    }
    if (bookOpen) {
      const b = books.find((x) => x.id === bookSel.bookId);
      bits.push(`正在读《${b?.name ?? bookSel.bookId}》第 ${bookSel.vol} 卷${bookAnchor ? `，定位在 ${bookAnchor}` : ""}。`);
    }
    if (quiz) bits.push(`自测中：已答 ${quiz.asked} 题，答对 ${quiz.correct}。`);
    return bits.join("");
  }, [callouts, highlightedMeridian, scopeRegion, scopeSymptom, scopeDisease, selectedGuideline, bookOpen, bookSel, bookAnchor, quiz, regions, relations, guidelines, books]);

  // 状态即上下文：浮层开着时，选中/范围/古卷变化后增量推给模型（只保留最后一次，不打扰用户）。
  // 之前只在按下发送那一刻推一次，用户换了穴，模型还以为在看上一个。
  useEffect(() => {
    if (!app || !dialogVisible || !selectionContext) return;
    const t = window.setTimeout(() => {
      app.updateModelContext({ content: [{ type: "text", text: selectionContext }] })
        .catch(() => { /* 宿主不支持或超时：静默，不影响交互 */ });
    }, 250);
    return () => window.clearTimeout(t);
  }, [app, dialogVisible, selectionContext]);

  // Load data via readServerResource（免授权；callServerTool 会触发 WorkBuddy 授权弹窗）
  // 2026-11-28 性能：manifest/atlas 并行；body 16 块按 6 并发；穴位/关系/古籍等资源与 body 同时读。
  // 旧版是「16 块串行 → 再 9 个资源串行」，首屏实测 15.9s（headless），串行 round-trip 是主因之一。
  useEffect(() => {
    if (!app) return;
    let cancelled = false;
    const perf: any = ((window as any).__perf ||= {});
    perf.load ||= {};
    const tAll = performance.now();
    perf.load._start = Math.round(tAll);

    const base64ToBytes = (base64: string): Uint8Array =>
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const readJson = async (uri: string, fallback: string) => {
      const r: any = await app.readServerResource({ uri });
      const raw = r?.contents?.[0]?.text;
      try { return raw ? JSON.parse(raw) : JSON.parse(fallback); } catch { return JSON.parse(fallback); }
    };

    (async () => {
      try {
        updateProgress(5);
        const tBoot = performance.now();
        const manifest = await readJson("data://manifest", "{}");
        const atlasJson = await readJson(manifest.skin ? "data://model/integumentary/atlas" : "data://atlas", "{}");
        manifestRef.current = manifest;
        if (!cancelled) setAtlas(atlasJson);
        updateProgress(10);
        perf.load.manifestAtlas = Math.round(performance.now() - tBoot);

        // 只加载皮肤系统（integumentary）；骨骼在用户点「骨骼」时再拉
        const skinMeta = manifest.skin;
        const totalChunks: number = skinMeta?.totalChunks ?? manifest.body?.totalChunks ?? 0;
        const bodyUri = (c: number) => skinMeta
          ? `data://model/integumentary/${c}`
          : `data://body/${c}`;
        const chunkBytes: Uint8Array[] = new Array(totalChunks);
        let done = 0;
        const tBody = performance.now();
        const bodyPromise = (async () => {
          const CONC = Math.min(6, Math.max(1, totalChunks));
          const worker = async (start: number) => {
            for (let c = start; c < totalChunks; c += CONC) {
              const r: any = await app.readServerResource({ uri: bodyUri(c) });
              const raw = r?.contents?.[0]?.text;
              let base64: string | null = null;
              if (typeof raw === "string") {
                try { base64 = JSON.parse(raw).base64; } catch { base64 = raw; }
              }
              if (base64) chunkBytes[c] = base64ToBytes(base64);
              done++;
              // 10..55：body 进度；与下方资源进度取 max，不会回退
              updateProgress(10 + Math.round((done / Math.max(1, totalChunks)) * 45));
            }
          };
          await Promise.all(Array.from({ length: CONC }, (_, i) => worker(i)));
          let totalBytes = 0;
          for (const a of chunkBytes) totalBytes += a?.length ?? 0;
          const bytes = new Uint8Array(totalBytes);
          let offset = 0;
          for (const a of chunkBytes) { if (a) { bytes.set(a, offset); offset += a.length; } }
          if (!cancelled) { setBodyData(bytes.buffer); updateProgress(70); }
          perf.load.body = Math.round(performance.now() - tBody);
          return bytes;
        })();

        // 与 body 同时读「首屏就要用」的资源。书目/条文/指南是二级页面数据，
        // 拆到首屏之后再拉，避免大 JSON 拖慢穴位与经络出现。
        const [ms, es, ptsData, relData, regData, miData] = await Promise.all([
          readJson("data://meridian-surface", '{"points":[],"paths":[]}'),
          readJson("data://extra-surface", '{"points":[]}'),
          readJson("data://points", '{"points":[]}'),
          readJson("data://relations", '{"symptoms":{},"principles":{},"pointRelations":{}}'),
          readJson("data://regions", '{"regions":[],"byPoint":{}}'),
          readJson("data://meridian-info", "null"),
        ]);
        if (!cancelled) {
          setMeridianSurface({
            points: [...(ms.points || []), ...(es.points || [])],
            paths: ms.paths || [],
          });
          updateProgress(78);

          if (ptsData.points) {
            // 重复登记项不进 3D：EX-HN3 印堂 与 GV24+ 相差 17cm，两个点同时出现在额头
            setPoints(ptsData.points.filter((p: any) => !p.duplicateOf));
            setPointNames(ptsData.points.map((p: any) => [p.code, p.name]));
            registerMarkdownNames(ptsData.points.map((p: any) => [p.code, p.name]));
            const details = new Map<string, PointDetail>();
            for (const p of ptsData.points) {
              details.set(p.code, {
                code: p.code,
                name: p.name,
                pinyin: p.pinyin,
                meridianId: p.meridianId,
                categories: p.categories ?? [],
                region: p.region,
                location: p.location,
                keyIndications: p.keyIndications ?? "",
                position: p.position,
                aliases: p.aliases ?? [],
                standardClause: p.standardClause ?? "",
                standardPage: p.standardPage ?? null,
                locationClause: p.locationClause ?? "",
                locationRelations: p.locationRelations ?? [],
                postureNote: p.postureNote ?? "",
                locationSteps: p.locationSteps ?? [],
                locationSource: p.locationSource ?? "",
                locationPdfPage: p.locationPdfPage ?? null,
                indicationsModern: p.indicationsModern ?? "",
                indicationsModernPage: p.indicationsModernPage ?? null,
                indicationsModernSource: p.indicationsModernSource ?? "",
                technique: p.technique ?? null,
                confluent: p.confluent ?? null,
                luo: p.luo ?? null,
                catalog: p.catalog ?? "standard",
                duplicateOf: p.duplicateOf ?? null,
              });
            }
            setPointDetails(details);
          }
          updateProgress(88);
          setRelations(relData);
          setRegions(regData);
          setMeridianInfo(miData);
          updateProgress(92);
        }
        perf.load.otherResources = Math.round(performance.now() - tBoot);
        await bodyPromise;
        perf.load.total = Math.round(performance.now() - tAll);

        // 二级页面数据：首屏之后后台加载，不阻塞穴位/经络交互
        const tDeferred = performance.now();
        Promise.all([
          readJson("data://books", '{"books":[]}'),
          readJson("data://point-classics", '{"byPoint":{}}'),
          readJson("data://clinical-guidelines", "null"),
        ]).then(([booksData, clsData, glData]) => {
          if (cancelled) return;
          setBooks(booksData.books ?? []);
          setPointClassics(new Map(Object.entries(clsData.byPoint ?? {})));
          setGuidelines(glData?.guides ? { count: glData.count, diseases: glData.diseases ?? [], guides: glData.guides } : null);
          perf.load.deferred = Math.round(performance.now() - tDeferred);
        }).catch((e) => console.error("deferred data failed:", e));
      } catch (e) {
        console.error("load data via resource failed:", e);
        setLoadError(e instanceof Error ? `${e.message}` : String(e));
        setLoadingProgress(-1); // 出错标记
      }
    })();

    return () => { cancelled = true; };
  }, [app, reloadNonce]);

  /** 骨骼按需加载：皮肤加载完成后再拉 skeletal 系统（约 6.6MB） */
  const loadSkeleton = useCallback(async () => {
    if (!app || skeletonModel || skeletonLoadingRef.current) return;
    skeletonLoadingRef.current = true;
    setSkeletonLoading(true);
    showToast("骨骼加载中…");
    try {
      const meta = manifestRef.current?.skeleton;
      if (!meta?.totalChunks) throw new Error("manifest 缺少 skeleton");
      const readJson = async (uri: string, fallback: string) => {
        const r: any = await app.readServerResource({ uri });
        const raw = r?.contents?.[0]?.text;
        try { return raw ? JSON.parse(raw) : JSON.parse(fallback); } catch { return JSON.parse(fallback); }
      };
      const [atlas, ...parts] = await Promise.all([
        readJson("data://model/skeletal/atlas", "{}"),
        ...Array.from({ length: meta.totalChunks }, (_, i) => readJson(`data://model/skeletal/${i}`, "{}")),
      ]);
      const chunks: Uint8Array[] = parts.map((p: any) => {
        let b64 = p?.base64;
        if (typeof b64 !== "string") b64 = "";
        return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      });
      const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let offset = 0;
      for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
      setSkeletonModel({ atlas, data: bytes.buffer });
      showToast("骨骼已加载");
    } catch (e) {
      console.error("skeleton load failed:", e);
      setShowSkeleton(false);
      showToast("骨骼模型加载失败");
    } finally {
      skeletonLoadingRef.current = false;
      setSkeletonLoading(false);
    }
  }, [app, skeletonModel, showToast]);

  // 古籍正文：有新书目就读「某书某卷」的原文；否则退回旧摘录页
  useEffect(() => {
    if (!bookOpen || !app) return;
    if (books.length === 0) {
      app.readServerResource({ uri: `data://book/${classicId}` })
        .then((r: any) => {
          const data = JSON.parse(r?.contents?.[0]?.text ?? "{}");
          setBookContent(data.content || "# 古籍\n\n加载失败");
          if (data.name) setClassicName(data.name);
        })
        .catch(() => setBookContent("# 古籍\n\n加载失败"));
      return;
    }
    let cancelled = false;
    app.readServerResource({ uri: `data://book/${bookSel.bookId}/${bookSel.vol}` })
      .then((r: any) => {
        if (cancelled) return;
        try {
          const v = JSON.parse(r?.contents?.[0]?.text ?? "null");
          if (v?.sections) { setBookVolume(v); setClassicName(v.bookName); }
          else setBookVolume(null);
        } catch { setBookVolume(null); }
      })
      .catch(() => setBookVolume(null));
    return () => { cancelled = true; };
  }, [bookOpen, app, books.length, bookSel.bookId, bookSel.vol, classicId]);

  // Teaching overlay
  const traceProp = useMemo(
    () => (trace
      ? {
        id: trace.id,
        progress: trace.order.length <= 1 ? 1 : (trace.step + 1) / trace.order.length,
        // 循行到哪一穴：progress 不可逆，必须显式给，否则名牌不知道该显示谁
        currentCode: trace.order[Math.min(trace.step, trace.order.length - 1)] ?? null,
      }
      : null),
    [trace],
  );
  const overlayApi = useTeachingOverlay({
    scene: sceneRef.current!, camera: cameraRef.current!, renderer: rendererRef.current!,
    points, meridians: MERIDIAN_DATA, meridianSurfaceData: meridianSurface,
    highlightedPoints, highlightedMeridian, showPoints, showMeridians,
    soloMeridian, invalidateRef,
    scopeCodes, aiPoints: aiPointSet, pointColors,
    trace: traceProp,
    preferredSide,
    suppressedTagCodes: callouts.map((c) => c.code),
    onPointClick: onPointClick,
    onEmptyClick: onEmptyClick,
    onTags: setNameTags,
  });
  visibleCodesRef.current = overlayApi.getVisibleCodes;
  pickableCodesRef.current = overlayApi.getPickableCodes;
  pickableCodeRef.current = overlayApi.isPickable;

  if (error) return <div style={{ padding: 20, color: "#ff6b6b" }}>错误: {error.message}</div>;
  if (!app) return <div style={{ color: "#65d9eb", padding: 20 }}>Connecting...</div>;

  return (
    <div style={{ width: "100vw", height: "100vh", background: "#1a1a2e", position: "relative" }}>
      {/* Markdown 渲染样式（标注卡 parchment 浅色 + 对话浮层 dark 深色） */}
      <style>{`
        .md { line-height: 1.7; word-break: break-word; }
        .md p { margin: 0 0 6px; }
        .md h1, .md h2, .md h3, .md h4 { margin: 0 0 4px; font-weight: 700; color: #8b2500; }
        .md h2 { font-size: 15px; } .md h3 { font-size: 14px; }
        .md ul, .md ol { margin: 0 0 6px; padding-left: 18px; }
        .md li { margin: 2px 0; }
        .md blockquote { margin: 0 0 6px; padding: 3px 10px; border-left: 3px solid #b8860b; background: rgba(184,134,11,0.06); color: #5a4a30; }
        .md strong { color: #8b2500; font-weight: 700; }
        .md a { color: #8b6a20; text-decoration: underline; cursor: pointer; }
        .md code { font-family: ui-monospace, SFMono-Regular, monospace; background: rgba(0,0,0,0.06); padding: 0 3px; border-radius: 3px; }
        .md hr { border: none; border-top: 1px solid rgba(184,134,11,0.25); margin: 8px 0; }
        .md table { border-collapse: collapse; margin: 0 0 6px; }
        .md th, .md td { border: 1px solid rgba(184,134,11,0.25); padding: 3px 8px; font-size: 12px; }

        .md-dark { line-height: 1.7; word-break: break-word; color: #ddd; }
        .md-dark p { margin: 0 0 6px; }
        .md-dark h1, .md-dark h2, .md-dark h3, .md-dark h4 { margin: 0 0 4px; font-weight: 700; color: #65d9eb; }
        .md-dark ul, .md-dark ol { margin: 0 0 6px; padding-left: 18px; }
        .md-dark li { margin: 2px 0; }
        .md-dark blockquote { margin: 0 0 6px; padding: 3px 10px; border-left: 3px solid #65d9eb; background: rgba(101,217,235,0.06); color: #9fe8f5; }
        .md-dark strong { color: #9fe8f5; font-weight: 700; }
        .md-dark a { color: #65d9eb; text-decoration: underline; }
        .md-dark code { font-family: ui-monospace, SFMono-Regular, monospace; background: rgba(255,255,255,0.08); padding: 0 3px; border-radius: 3px; }

        /* 按钮基元（press.tsx）：命中区、按下形变、选中形状、焦点环 —— 内联样式写不了伪类 */
        ${PRESS_CSS}
      `}</style>
      <BodyViewer3D
        atlas={atlas}
        bodyData={bodyData}
        onReady={() => {
          updateProgress(100);
          const p = (window as any).__perf?.load;
          if (p?._start) p.firstReady = Math.round(performance.now() - p._start);
        }}
        onError={(msg) => console.error(msg)}
        sceneRef={sceneRef} cameraRef={cameraRef} rendererRef={rendererRef}
        showSkeleton={showSkeleton}
        skeleton={skeletonModel}
        controlCmd={controlCmd}
        invalidateRef={invalidateRef}
        onContextChange={setGpuLost}
      />

      <CalloutLayer
        callouts={callouts}
        camera={cameraRef.current}
        canvasWidth={viewport.width}
        canvasHeight={viewport.height}
        getCanvasRect={getCanvasRect}
        anchorWorldOf={overlayApi.anchorWorldOf}
        leftInset={browseOpen ? 272 : 0}
        rightInset={overlayRightInset}
        pointSeq={pointSeq}
        onNav={gotoAdjacentPoint}
        topInset={quiz ? 96 : (scopeRegion || aiResult ? 84 : 50)}
        bottomInset={scrollBottom + scrollHeight}
        pointNames={pointNameMap}
        onDetail={(code) => callbacks.setCalloutMode(code, "expanded")}
        onClose={(code) => callbacks.closeCallout(code)}
        onClassic={(code, book) => linkageRef.current?.dispatch({ type: "book_requested", pointCode: code, book })}
        onTabChange={(code, tab) => callbacks.setCalloutTab(code, tab)}
        onRelationPoint={(code, keep) => linkageRef.current?.dispatch({ type: "point_selected", code, source: "card", keepHighlight: keep })}
        onRelationCombo={(codes) => linkageRef.current?.dispatch({ type: "points_selected", codes, source: "ai" })}
        onAsk={(code) => {
          const d = pointDetails.get(code);
          setDialogSeed({
            q: `请讲讲${d?.name ?? code}（${code}）：它在哪、治什么、古籍里怎么说？`,
            nonce: Date.now(),
          });
          setDialogVisible(true);
        }}
        onRelationSymptom={(symptom) => {
          const pts = relations?.symptoms?.[symptom]?.points ?? [];
          if (pts.length) linkageRef.current?.dispatch({ type: "points_selected", codes: pts, source: "ai" });
        }}
        onRelationMeridian={(id) => linkageRef.current?.dispatch({ type: "meridian_selected", id, source: "relations" })}
        onRelationPrinciple={(principle) => {
          const pts = relations?.principles?.[principle]?.points ?? [];
          if (pts.length) linkageRef.current?.dispatch({ type: "points_selected", codes: pts, source: "ai" });
        }}
      />

      {/* DOM 名牌层：hover 穴名 / 循行当前穴 / 起·止。永远停靠在屏幕边缘 + 引线，不压穴位。
          bottomInset 只让底部工具条：经卷在右侧，已由 rightInset 横向排除；
          把经卷高度也算进来会整屏抬升停靠位，底部的穴名牌被钳到 356px 外。 */}
      <NameTagLayer
        tags={visibleNameTags}
        camera={cameraRef.current}
        canvasWidth={viewport.width}
        canvasHeight={viewport.height}
        getCanvasRect={getCanvasRect}
        anchorWorldOf={overlayApi.anchorWorldOf}
        leftInset={browseOpen ? 272 : 0}
        rightInset={overlayRightInset}
        topInset={quiz ? 96 : (scopeRegion || aiResult ? 84 : 50)}
        bottomInset={scrollBottom}
      />

      {meridianDataMissing && (
        <div style={{
          position: "absolute", left: browseOpen ? 284 : 56, bottom: scrollBottom, zIndex: 10,
          padding: "8px 12px", borderRadius: 8, fontSize: 12,
          background: "rgba(120,40,40,0.9)", color: "#ffd7d7",
          border: "1px solid rgba(255,120,120,0.5)",
        }} data-meridian-error="">
          经络数据未加载（data://meridian-info），请刷新或检查服务端
        </div>
      )}

      <GuidelineCard
        data={guidelines?.guides.find((g) => g.id === selectedGuideline) ?? null}
        pointNames={pointNameMap}
        leftInset={browseOpen ? 284 : 56}
        onClose={() => { setSelectedGuideline(null); setHighlightedPoints([]); }}
        onSelectPoint={(code) => linkageRef.current?.dispatch({ type: "point_selected", code, source: "card" })}
      />

      <MeridianScroll
        selectedId={highlightedMeridian}
        data={meridianInfo}
        height={meridianScrollVisible ? scrollHeight : undefined}
        width={meridianScrollVisible ? meridianWidth : undefined}
        leftInset={browseOpen ? 284 : 56}
        bottomInset={scrollBottom}
        tracing={!!trace}
        paused={!!trace?.paused}
        traceStep={trace?.step ?? 0}
        traceTotal={trace?.order.length ?? 0}
        onToggleTrace={() => {
          if (!trace) {
            if (highlightedMeridian) startTrace(highlightedMeridian);
            return;
          }
          if (trace.paused) resumeTrace(); else pauseTrace();
        }}
        onStep={stepTrace}
        onStop={() => { stopTrace(); showToast("已停止循行"); }}
        onClose={() => { stopTrace(); setHighlightedMeridian(null); setSoloMeridian(false); sendControl("reset"); }}
        onSelectPoint={(code) => {
          stopTraceIfAny();
          setPanel(null);
          linkageRef.current?.dispatch({ type: "point_selected", code, source: "card" });
        }}
        onSelectMeridian={(id) => linkageRef.current?.dispatch({ type: "meridian_selected", id, source: "relations" })}
      />

      {loadingProgress >= 0 && loadingProgress < 100 && (
        <div style={{ position: "absolute", top: 52, left: 10, padding: "8px 16px", background: "rgba(0,0,0,0.7)", color: "#65d9eb", borderRadius: 4, fontSize: 14 }}>
          加载中... {loadingProgress}%
        </div>
      )}
      {loadingProgress < 0 && (
        <div style={{ position: "absolute", top: 52, left: 10, padding: "8px 16px", background: "rgba(120,30,30,0.85)", color: "#ff8a8a", borderRadius: 4, fontSize: 13, maxWidth: "80%", zIndex: 9 }}>
          数据加载失败：{loadError || "未知错误"}
          <button
            onClick={() => {
              setLoadError(null);
              setLoadingProgress(0);
              setReloadNonce((n) => n + 1);
            }}
            style={{
              marginLeft: 10, padding: "2px 10px", borderRadius: 4, cursor: "pointer",
              border: "1px solid rgba(255,138,138,0.5)", background: "transparent",
              color: "#ffb3b3", fontSize: 12, fontFamily: "system-ui",
            }}
          >重试</button>
        </div>
      )}

      {/* GPU 上下文丢失遮罩：three 会自动恢复，但 dirty-flag 渲染需要补画才出画面 */}
      {gpuLost && (
        <div style={{
          position: "absolute", inset: 0, zIndex: 25, display: "flex",
          alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12,
          background: "rgba(12,12,24,0.72)", backdropFilter: "blur(2px)",
        }} data-gpu-lost="1">
          <div style={{ color: "#9fe8f5", fontSize: 14 }}>渲染上下文中断，正在恢复…</div>
          {gpuStuck && (
            <>
              <div style={{ color: "#8a93a8", fontSize: 12 }}>
                如果画面仍未恢复，请重新加载（已选中/已点亮的穴位会重置）
              </div>
              <button
                onClick={() => window.location.reload()}
                style={{
                  padding: "6px 16px", borderRadius: 6, cursor: "pointer", fontSize: 13,
                  border: "1px solid rgba(101,217,235,0.5)", background: "rgba(101,217,235,0.15)",
                  color: "#65d9eb", fontFamily: "system-ui",
                }}
              >重新加载</button>
            </>
          )}
        </div>
      )}

      {quiz && (
        <QuizBar
          quiz={quiz}
          onNext={() => nextQuizTarget(quiz.targetCode, quiz.kind)}
          onExit={() => { setQuiz(null); quizPoolRef.current = null; quizScopeRef.current = null; }}
          onAnswerOption={(code) => answerQuiz(code)}
          onReveal={revealQuiz}
          onKindChange={(kind) => nextQuizTarget(quiz.targetCode, kind)}
        />
      )}

      {/* 批量点亮提示 toast */}
      {toast && (
        <div data-toast="" style={{
          position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)",
          padding: "8px 18px", background: "rgba(20,20,36,0.92)", color: "#efb36a",
          borderRadius: 8, fontSize: 13, pointerEvents: "none", zIndex: 30,
          border: "1px solid rgba(233,174,88,0.4)", backdropFilter: "blur(8px)",
        }}>
          {toast}
        </div>
      )}

      {!immersive && <BottomBar
        onBrowse={() => setPanel("browse")}
        onQuiz={() => {
          if (quiz) { setQuiz(null); quizPoolRef.current = null; quizScopeRef.current = null; return; }
          // 先按「当前在学什么」快照出题池，再复位相机：
          // nextQuizTarget 会清掉 highlightedMeridian，实时算池会让第 2 题退回全库
          quizPoolRef.current = buildQuizPool();
          quizScopeRef.current = null;
          setPanel(null);
          sendControl("reset");
          window.setTimeout(() => nextQuizTarget(), 420);
        }}
        quizActive={!!quiz}
        onLibrary={() => linkageRef.current?.dispatch({ type: "book_requested" })}
        onAsk={() => setDialogVisible(true)}
        browseOpen={browseOpen}
      />}

      {/* 浏览抽屉：症状 / 部位 / 经络 / 穴位（四视角互斥，搜索跨视角） */}
      <BrowsePanel
        visible={browseOpen}
        lens={browseLens}
        onLens={changeLens}
        onClose={() => setPanel(null)}
        relations={relations}
        pointNames={pointNameMap}
        onSelectSymptom={selectSymptom}
        scopeSymptom={scopeSymptom}
        onSelectDisease={selectDisease}
        scopeDisease={scopeDisease}
        guidelines={guidelines?.guides ?? null}
        guidelineDiseases={guidelines?.diseases ?? []}
        scopeGuideline={selectedGuideline}
        onSelectGuideline={(id) => {
          stopTraceIfAny();
          const g = guidelines?.guides.find((x) => x.id === id);
          setSelectedGuideline(id);
          // 联动 3D：点亮该指南推荐的穴位（走「选中」通道，snapshot.selected 可断言）
          const codes = (g?.points ?? []).map((p) => p.code);
          setHighlightedPoints(codes);
          setHighlightedMeridian(null);
          setSoloMeridian(false);
          setShowPoints(true);
          setAiResult(null);
          setCallouts([]);
          if (codes.length) {
            showToast(`指南推荐 ${codes.length} 穴已点亮`);
            frameCodes(codes);
          }
        }}
        regions={regions}
        regionCounts={regionCounts}
        scopeRegion={scopeRegion}
        onSelectRegion={(id) => applyRegion(id)}
        meridians={MERIDIAN_DATA}
        vessels={meridianInfo?.vessels ?? []}
        luoVessels={meridianInfo?.luoVessels ?? []}
        highlightedMeridian={highlightedMeridian}
        onSelectMeridian={(id) => linkageRef.current?.dispatch({ type: "meridian_selected", id, source: "browse" })}
        points={navPoints}
        onSelectPoint={(code) => {
          setPanel(null);
          linkageRef.current?.dispatch({ type: "point_selected", code, source: "card" });
        }}
        locked={!!quiz}
      />

      {/* 右上角视图区：皮肤/全屏 ｜ 四机位（同属「整体视图」语义，合并成一行）
          自测进行时让位给顶部答题条，避免互相压盖 */}
      {!quiz && (
        <div style={{
          position: "absolute", top: 8, right: 8, zIndex: 8,
          display: "flex", alignItems: "center", gap: 4, padding: 4,
          background: "rgba(20,20,36,0.82)", borderRadius: 8,
          border: "1px solid rgba(101,217,235,0.14)", backdropFilter: "blur(10px)",
        }}>
          <button
            onClick={() => {
              if (showSkeleton) { setShowSkeleton(false); return; }
              setShowSkeleton(true);
              if (!skeletonModel) void loadSkeleton();
            }}
            title={showSkeleton ? "切回皮肤" : "切到骨骼（皮肤半透明；首次切换按需加载）"}
            style={viewBtn(showSkeleton)}
          >{skeletonLoading ? "骨骼…" : showSkeleton ? "骨骼" : "皮肤"}</button>
          <button onClick={toggleDisplayMode} title="全屏 / 退出全屏" style={viewBtn(false)}>
            {isDomFullscreen || immersive || displayMode === "fullscreen" ? "退全屏" : "全屏"}
          </button>
          {/* 图层属于「视图」，不属于导航：从底栏挪到这里，避免「经络」被误当成入口 */}
          <button onClick={() => setShowPoints(!showPoints)} title="显示/隐藏穴位标记" style={viewBtn(showPoints)} data-layer="points">穴标</button>
          <button onClick={() => setShowMeridians(!showMeridians)} title="显示/隐藏经络线" style={viewBtn(showMeridians)} data-layer="meridians">经线</button>
          <div style={{ width: 1, alignSelf: "stretch", background: "rgba(255,255,255,0.12)", margin: "2px 2px" }} />
          {([["正", "front"], ["背", "back"], ["左", "left"], ["右", "right"]] as const).map(([label, v]) => (
            <button key={v} onClick={() => sendControl("view", undefined, v)} title={`转到${label}面`} style={presetBtn} data-view={v}>
              {label}
            </button>
          ))}
        </div>
      )}

      {/* 左下角视角控制按钮 */}
      <div style={{
        position: "absolute", bottom: (immersive ? 16 : 78) + scrollHeight, left: browseOpen ? 284 : 12,
        display: "flex", flexDirection: "column", gap: 4,
        background: "rgba(20,20,36,0.8)", borderRadius: 8, padding: 6,
        backdropFilter: "blur(12px)",
      }}>
        <button onClick={() => sendControl("zoomIn")} style={ctrlBtn}>＋</button>
        <button onClick={() => sendControl("zoomOut")} style={ctrlBtn}>－</button>
        <button onClick={() => sendControl("reset")} style={ctrlBtn}>⟲</button>
        <div style={{ height: 1, background: "rgba(255,255,255,0.1)", margin: "2px 0" }} />
        <button onClick={() => sendControl("rotateLeft")} style={ctrlBtn}>↺</button>
        <button onClick={() => sendControl("rotateRight")} style={ctrlBtn}>↻</button>
      </div>

      {/* 顶部状态槽：范围条 / AI 结果条（同槽位垂直堆叠，互不遮挡） */}
      <div style={{
        position: "absolute", top: 10, left: "50%", transform: "translateX(-50%)",
        display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
        zIndex: 11, pointerEvents: "none",
      }}>
        {scopeRegion && (
          <div style={statusChip("range")} data-scope-bar="">
            <span>只看：{regions?.regions.find((r) => r.id === scopeRegion)?.name ?? scopeRegion}</span>
            <button onClick={() => applyRegion(null)} style={statusClose} aria-label="清除范围过滤">×</button>
          </div>
        )}
        {scopeSymptom && (
          <div style={statusChip("symptom")} data-scope-bar="" data-scope-kind="symptom">
            <span>症状：{scopeSymptom} · {highlightedPoints.length} 穴</span>
            <button
              onClick={() => { setScopeSymptom(null); setHighlightedPoints([]); }}
              style={statusClose} aria-label="清除症状高亮"
            >×</button>
          </div>
        )}
        {scopeDisease && (
          <div style={statusChip("disease")} data-scope-bar="" data-scope-kind="disease">
            <span>病名：{relations?.diseases?.find((d) => d.id === scopeDisease)?.nameSimp ?? scopeDisease} · {highlightedPoints.length} 穴</span>
            <button
              onClick={() => { setScopeDisease(null); setHighlightedPoints([]); }}
              style={statusClose} aria-label="清除病名高亮"
            >×</button>
          </div>
        )}
        {aiResult && (
          <div style={statusChip("ai")} data-ai-bar="">
            <span>AI 结果</span>
            {/* × 必须排在第一个：既有测试与用户习惯都是「点条上的第一个 × 清除」 */}
            <button onClick={() => { setAiResult(null); setPointColors(null); }} style={statusClose} aria-label="清除 AI 结果">×</button>
            {aiKnownCodes.length > 0 ? (
              aiKnownCodes.map((c) => (
                <button
                  key={c}
                  data-ai-point={c}
                  title={`查看 ${c}`}
                  onClick={() => linkageRef.current?.dispatch({ type: "point_selected", code: c, source: "ai" })}
                  style={aiPointBtn}
                >
                  {pointNameMap.get(c) ?? c}
                </button>
              ))
            ) : (
              <span style={{ opacity: 0.85 }}>
                {aiResult.codes.length ? `未识别穴位（原样 ${aiResult.codes.length} 个编码）` : "无穴位"}
              </span>
            )}
          </div>
        )}
      </div>

      {/* 首屏引导 */}
      {loadingProgress >= 100 && hintVisible && (
        <div style={{
          position: "absolute", left: "50%", bottom: immersive ? 72 : 106,
          transform: "translateX(-50%)", padding: "7px 16px",
          background: "rgba(20,20,36,0.86)", border: "1px solid rgba(101,217,235,0.25)",
          borderRadius: 20, color: "#9fe8f5", fontSize: 12.5, pointerEvents: "none", zIndex: 7,
        }}>
          拖拽旋转 · 滚轮缩放 · 点击穴位看详情 · 悬停显示穴名
        </div>
      )}

      {/* 构建标记（排查「是否加载到最新前端代码」用；确认后可删） */}
      <div style={{
        position: "absolute", right: 8, bottom: 4, zIndex: 6, pointerEvents: "none",
        fontSize: 10, letterSpacing: 0.3, color: "rgba(150,220,235,0.75)",
        fontFamily: "ui-monospace, SFMono-Regular, monospace",
      }}>
        build {BUILD_TAG} · fs{document.fullscreenEnabled ? 1 : 0} · {displayMode}{isDomFullscreen ? " · full" : ""}{immersive ? " · imm" : ""}
      </div>

      <DialogFloat app={app} visible={dialogVisible} onClose={() => setDialogVisible(false)}
        relations={relations} aiAnswer={aiAnswer}
        pointNames={pointNameMap}
        selectionContext={selectionContext}
        seed={dialogSeed}
        onSymptomSelect={(symptom) => {
          // 点症状 chip → 批量点亮该症状的全部穴位
          const pts = relations?.symptoms?.[symptom]?.points ?? [];
          if (pts.length) {
            setHighlightedPoints(pts);
            linkageRef.current?.dispatch({ type: "points_selected", codes: pts, source: "ai" });
            frameCodes(pts);
          }
        }}
        onAnswerPointClick={(code) => {
          linkageRef.current?.dispatch({ type: "point_selected", code, source: "ai" });
        }}
      />

      <BookDrawer
        visible={bookOpen} app={app} content={bookContent} classicId={classicId} classicName={classicName}
        anchor={bookAnchor} highlightTerms={bookHighlightTerms} pointNames={pointNames}
        books={books}
        volume={bookVolume}
        onPickVolume={(bookId, vol) => setBookSel({ bookId, vol })}
        onWidthChange={setBookWidth}
        meridianNames={MERIDIAN_DATA.map((m) => [m.id, m.name])}
        annotation={bookAnnotation}
        onRequestAnnotation={(text) => {
          setBookAnnotation("正在请求 AI 注释...");
          app?.updateModelContext({
            content: [{ type: "text", text: `用户选中古籍文字，请求白话注释：\n「${text}」` }],
          }).catch(() => setBookAnnotation("注释请求失败"));
        }}
        onClose={() => setBookOpen(false)}
        onPointLink={(code) => linkageRef.current?.dispatch({ type: "point_selected", code, source: "book" })}
        onMeridianLink={(id) => linkageRef.current?.dispatch({ type: "meridian_selected", id, source: "book" })}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><TcmApp /></StrictMode>);

const ctrlBtn: React.CSSProperties = {
  width: 32, height: 32, border: "1px solid rgba(101,217,235,0.2)",
  borderRadius: 6, background: "rgba(30,30,46,0.9)", color: "#65d9eb",
  cursor: "pointer", fontSize: 16, display: "flex",
  alignItems: "center", justifyContent: "center", fontFamily: "system-ui",
};

const viewBtn = (active: boolean): React.CSSProperties => ({
  padding: "4px 10px", border: "1px solid rgba(101,217,235,0.25)", borderRadius: 5,
  background: active ? "rgba(101,217,235,0.2)" : "rgba(30,30,46,0.9)",
  color: active ? "#65d9eb" : "#9aa4b6", cursor: "pointer", fontSize: 12,
  fontFamily: "system-ui", backdropFilter: "blur(8px)",
});

const presetBtn: React.CSSProperties = {
  width: 30, height: 30, border: "1px solid rgba(101,217,235,0.15)",
  borderRadius: 5, background: "rgba(30,30,46,0.9)", color: "#9fe8f5",
  cursor: "pointer", fontSize: 12, fontFamily: "system-ui", padding: 0,
};

const statusChip = (kind: "range" | "ai" | "symptom" | "disease"): React.CSSProperties => {
  const ai = kind === "ai";
  const warm = kind === "symptom" || kind === "disease";
  return {
    display: "flex", alignItems: "center", gap: 8, pointerEvents: "auto",
    padding: "5px 8px 5px 14px", borderRadius: 16, fontSize: 12.5, fontFamily: "system-ui",
    background: ai ? "rgba(120,60,96,0.88)" : warm ? "rgba(92,62,28,0.9)" : "rgba(20,20,36,0.9)",
    color: ai ? "#ffd7e6" : warm ? "#f4dfb8" : "#9fe8f5",
    border: `1px solid ${ai ? "rgba(229,143,176,0.55)" : warm ? "rgba(200,168,107,0.6)" : "rgba(101,217,235,0.3)"}`,
    backdropFilter: "blur(10px)",
  };
};
const statusClose: React.CSSProperties = {
  border: "none", background: "transparent", color: "inherit", cursor: "pointer",
  fontSize: 15, lineHeight: 1, padding: "0 2px", opacity: 0.75,
};
/** 结果条上的穴位：点一下就到那个穴（说了 4 个穴，得能一个个看） */
const aiPointBtn: React.CSSProperties = {
  border: "1px solid rgba(255,215,230,0.45)", background: "rgba(255,255,255,0.12)",
  color: "#fff0f6", cursor: "pointer", borderRadius: 10, padding: "1px 8px",
  fontSize: 12, fontFamily: "system-ui", lineHeight: 1.6,
};

const chipBtn = (active: boolean): React.CSSProperties => ({
  padding: "5px 10px", borderRadius: 14, cursor: "pointer", fontSize: 12.5,
  fontFamily: "system-ui",
  border: `1px solid ${active ? "rgba(101,217,235,0.6)" : "rgba(255,255,255,0.12)"}`,
  background: active ? "rgba(101,217,235,0.2)" : "rgba(255,255,255,0.04)",
  color: active ? "#65d9eb" : "#b9c2d0",
});
