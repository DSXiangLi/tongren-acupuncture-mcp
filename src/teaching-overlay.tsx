/**
 * teaching-overlay.tsx — 穴位标记 + 经络线 + 经络动点流 + 拾取/悬停
 *
 * 性能：785 个穴位点用单个 InstancedMesh 渲染，每实例的颜色/可见性/缩放走
 *       instanceColor + instanceMatrix。
 *
 * 2026-11-26（docs/design/26 九项优化）：
 *   - 3D 里不再有任何文字：hover 名字、循行"当前穴"、起/止 全部改由 `onTags` 上报，
 *     React 侧用 DOM 名牌层（停靠 + 引线）渲染 —— 名字永远不压在穴位上（Rule-Label）。
 *   - 选中不再用大白圈：改「点本身发光」（软晕），位置判断回到点本身（Rule-Signal）。
 *   - 经络管贴合体表：数据顶点已重投影到皮肤，运行时按 `P + N × 0.55r` 顶出，半埋半露。
 *   - 默认只画十二正经：任督二脉在聚焦/循行时才出现（Rule-Scale / 默认精简）。
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, ConeGeometry, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Material, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, Points, PointsMaterial, Raycaster, SRGBColorSpace, Scene, SphereGeometry, Sprite, SpriteMaterial, TubeGeometry, Vector2, Vector3, WebGLRenderer } from "three";
import { useEffect, useRef } from "react";

export interface PointData {
  code: string;
  name: string;
  meridianId: string;
  position: [number, number, number];
  normal: [number, number, number];
  midline: boolean;
}

export interface MeridianData {
  id: string;
  name: string;
  color: string;
}

/** 名牌（DOM 渲染）：世界坐标 + 文案 + 颜色，位置由名牌层每帧投影 */
export interface NameTag {
  key: string;
  label: string;
  color: string;
  position: [number, number, number];
  /** hover / 循行当前穴 / 批量高亮 / 起止：名牌层据此决定字号与停靠距离 */
  kind?: "hover" | "trace" | "batch" | "end";
  /** 批量高亮时带上穴码，便于测试与点击扩展 */
  code?: string;
}

export interface TeachingOverlayProps {
  scene: Scene;
  camera: PerspectiveCamera;
  renderer: WebGLRenderer;
  points: PointData[];
  meridians: MeridianData[];
  meridianSurfaceData?: any;
  highlightedPoints: string[];
  highlightedMeridian: string | null;
  showPoints: boolean;
  showMeridians: boolean;
  /** 聚焦某经时独显，其余经络与穴位淡出/隐藏（默认 true） */
  soloMeridian?: boolean;
  /** 区域过滤：仅显示集合内的穴位；null = 不过滤 */
  scopeCodes?: Set<string> | null;
  /** 用户点中的是左/右哪一侧；选中穴优先显示这一侧（AI/程序化高亮无此值） */
  preferredSide?: { code: string; side: 1 | -1 } | null;
  /** AI 回答点亮的结果（与「选中/症状高亮」分开存，颜色也不同） */
  aiPoints?: Set<string> | null;
  /** AI 通过 highlight_points 指定的逐穴颜色（如按「主穴/配穴」分色） */
  pointColors?: Record<string, string> | null;
  /** 循行模式：某经按穴序逐个点亮时的进度（0..1）+ 当前穴编码；null = 不在循行 */
  trace?: { id: string; progress: number; currentCode?: string | null } | null;
  /** 已有详情卡的穴：批量名牌不再为它出牌，避免「卡 + 牌」重复 */
  suppressedTagCodes?: string[];
  /** 请求补画一帧（dirty-flag 渲染循环用） */
  invalidateRef?: React.MutableRefObject<(() => void) | null>;
  onPointClick?: (code: string, side: 1 | -1) => void;
  onEmptyClick?: () => void;
  /** 需要显示的 DOM 名牌（hover / 循行当前穴 / 起止）；内容变化时才回调 */
  onTags?: (tags: NameTag[]) => void;
}

/** 穴位球半径：0.0047 在默认机位下直径约 4.2px（原 0.0036≈3.2px，×1.3） */
const MARKER_RADIUS = 0.0047;
/** 经管半径：0.0022 ≈ 直径 2.0px */
const LINE_RADIUS = 0.0022;
/** 聚焦/循行时加粗（≈3.1px / 循行 4.1px）——循行要比「只是选中」明显粗一圈 */
const LINE_RADIUS_FOCUS = 0.0034;
const LINE_RADIUS_TRACE = 0.0046;
/** 折线切段阈值：超过这个跳变视为支脉断点（LI/ST/SI/KI/BL 都有） */
const POLYLINE_BREAK = 0.03;

/** 管子沿法线外推的比例：中心 = 皮肤 + 0.55r → 内沿埋入 0.45r、外沿露出 1.55r */
const TUBE_LIFT_RATIO = 0.55;
/** 管段数：96 个控制点已经足够平滑，原来 ×2 是过采样（多 40% 三角形，肉眼无差） */
const tubularSegments = (n: number) => Math.min(160, Math.max(16, Math.round(n * 1.2)));
/** 动点流/粒子所在的抬升量（要盖过最粗的管子，粒子才不会被管壁挡） */
const FLOW_LIFT = 0.0062;

/** 发光晕尺寸（世界单位，直径）：hover / 选中 / 循行当前穴 */
const GLOW_HOVER = 0.0118;
const GLOW_SELECTED = 0.0141;
const GLOW_TRACE = 0.0169;

/** 默认显示的经线：十二正经 + 任督二脉（用户反馈「任督没有连线」——默认就画） */
const DEFAULT_LINE_IDS = new Set(["LU", "LI", "ST", "SP", "HT", "SI", "BL", "KI", "PC", "TE", "GB", "LR", "CV", "GV"]);

/** 模型大致中心（缺失法线时的兜底朝向用） */
const BODY_CENTER = new Vector3(0, 0.95, 0);

/** 选中发光贴图：软径向渐变、无描边（原来那圈白描边是最早「看不清点在哪」的来源） */
function makeGlowTexture(): CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const r = size / 2;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, "rgba(255,255,255,0.95)");
  g.addColorStop(0.28, "rgba(255,255,255,0.72)");
  g.addColorStop(0.5, "rgba(255,255,255,0.28)");
  g.addColorStop(0.78, "rgba(255,255,255,0.06)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.fill();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** 一个路径节点：位置 + 该处皮肤法线（法线来自 scripts/snap-meridian-surface.ts） */
interface PNode {
  p: Vector3;
  n: Vector3;
}

/** 一条经的管状几何（按「(id, 半径)」缓存，聚焦/循行只重建这一段） */
interface TubeEntry {
  id: string;
  /** 已抽稀的节点（位置 + 法线），半径变化时据此重建 */
  nodes: PNode[];
  mesh: Mesh;
  /** 两端端帽：支脉断点处看起来是「收口」而不是「断管」 */
  caps: Mesh[];
  radius: number;
  curve: CatmullRomCurve3;
}

interface MarkerInfo {
  code: string;
  name: string;
  side: 1 | -1;
  meridianId: string;
  pos: Vector3;
  normal: Vector3;
}

interface FlowEntry {
  curve: CatmullRomCurve3;
  geo: BufferGeometry;
  count: number;
  /** 随流推进的方向箭头 */
  cones: Array<{ mesh: Mesh; offset: number }>;
}

const UP = new Vector3(0, 1, 0);

/** 把 LineSegments 顶点对去重成有序折线（位置与法线同步去重） */
function toNodes(vertices: number[], normals?: number[]): PNode[] {
  const out: PNode[] = [];
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    const p = new Vector3(vertices[i], vertices[i + 1], vertices[i + 2]);
    const last = out[out.length - 1];
    if (last && last.p.distanceToSquared(p) <= 1e-10) continue;
    const n = normals
      ? new Vector3(normals[i], normals[i + 1], normals[i + 2])
      : p.clone().sub(BODY_CENTER);
    if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
    out.push({ p, n: n.normalize() });
  }
  return out;
}

/** 按跳变把折线切成连续段（支脉会直接跳到别处，整条当曲线会拉出穿身的长条） */
function splitNodes(nodes: PNode[], maxJump = POLYLINE_BREAK): PNode[][] {
  const out: PNode[][] = [];
  let cur: PNode[] = [];
  for (const node of nodes) {
    if (cur.length > 0 && cur[cur.length - 1].p.distanceTo(node.p) > maxJump) {
      if (cur.length >= 2) out.push(cur);
      cur = [];
    }
    cur.push(node);
  }
  if (cur.length >= 2) out.push(cur);
  return out;
}

/** 抽稀：管状几何不需要每 1px 一个点，直段保留首尾即可（位置与法线成对保留） */
function decimateNodes(nodes: PNode[], max = 96): PNode[] {
  if (nodes.length <= max) return nodes;
  const step = Math.ceil(nodes.length / max);
  const out: PNode[] = [];
  for (let i = 0; i < nodes.length; i += step) out.push(nodes[i]);
  if (out[out.length - 1] !== nodes[nodes.length - 1]) out.push(nodes[nodes.length - 1]);
  return out;
}

/**
 * 由节点造曲线：控制点沿法线外推 `radius × 0.55`。
 * 皮肤是"拱"的，管子中心如果正好在皮肤上，半个管体埋进去会被深度测试切掉，线看起来变细；
 * 外推 0.55r 后内沿沉入 0.45r、外沿露出 1.55r，视觉上就是"长在体表的一条筋"。
 */
function curveFromNodes(nodes: PNode[], radius: number, liftRatio = TUBE_LIFT_RATIO): CatmullRomCurve3 {
  const pts = nodes.map(({ p, n }) => p.clone().addScaledVector(n, radius * liftRatio));
  return new CatmullRomCurve3(pts, false, "catmullrom", 0.2);
}

/** 由节点造曲线，固定抬升量（粒子流/箭头/彗星用：要盖过最粗的管子） */
function curveLifted(nodes: PNode[], lift: number): CatmullRomCurve3 {
  const pts = nodes.map(({ p, n }) => p.clone().addScaledVector(n, lift));
  return new CatmullRomCurve3(pts, false, "catmullrom", 0.2);
}

export function useTeachingOverlay(props: TeachingOverlayProps) {
  const {
    scene, camera, renderer, points, meridians,
    meridianSurfaceData, highlightedPoints, highlightedMeridian,
    showPoints, showMeridians, soloMeridian = true,
    scopeCodes = null, aiPoints = null, pointColors = null, trace = null, preferredSide = null,
    suppressedTagCodes = [],
    invalidateRef, onPointClick, onEmptyClick,
  } = props;

  const rootRef = useRef<Group | null>(null);
  const instRef = useRef<InstancedMesh | null>(null);
  const infoRef = useRef<MarkerInfo[]>([]);
  const visRef = useRef<Uint8Array>(new Uint8Array(0));
  const hoveredRef = useRef<number>(-1);
  /** 最近一次 hover 处理耗时（射线 + 状态写回；不含 3D 重绘），供测试断言不再退回重路径 */
  const lastHoverMsRef = useRef(0);
  const meridianRootRef = useRef<Group | null>(null);
  const curveMapRef = useRef<Map<string, CatmullRomCurve3[]>>(new Map());
  const tubeEntriesRef = useRef<TubeEntry[]>([]);
  const haloGroupRef = useRef<Group | null>(null);
  const haloKeyRef = useRef<string>("");
  const glowGroupRef = useRef<Group | null>(null);
  const glowMapRef = useRef<Map<string, Sprite>>(new Map());
  const glowTexRef = useRef<CanvasTexture | null>(null);
  const applyRef = useRef<(() => void) | null>(null);
  const applyLinesRef = useRef<(() => void) | null>(null);
  const flowRootRef = useRef<Group | null>(null);
  const flowEntriesRef = useRef<FlowEntry[]>([]);
  const flowDisposablesRef = useRef<Array<{ dispose(): void }>>([]);
  const flowTRef = useRef(0);
  /** 循行起点/终点（世界坐标）与当前经色，供 DOM 名牌「起/止」用 */
  const traceEndsRef = useRef<Array<{ key: string; label: string; color: string; position: [number, number, number] }>>([]);
  /** 新点亮穴位的脉冲 */
  const pulseRef = useRef<{ code: string | null; start: number }>({ code: null, start: 0 });
  /** 批量点亮的整组脉冲（症状/病名/指南/AI）：600ms 内共同呼吸一次 */
  const batchPulseRef = useRef<{ codes: Set<string>; start: number }>({ codes: new Set(), start: 0 });
  /** 已有详情卡的穴：不重复出名牌 */
  const suppressedTagsRef = useRef<Set<string>>(new Set(suppressedTagCodes));
  suppressedTagsRef.current = new Set(suppressedTagCodes);
  /** 上次已上报的名牌签名，避免每帧都把数组抛给 React */
  const tagsSigRef = useRef<string>("");
  /** 批量名牌的兜底刷新时间：相机停住但 applyPointState 没再跑时，也要把名牌补出来 */
  const lastTagEmitTsRef = useRef(0);
  const lastTagsRef = useRef<NameTag[]>([]);
  const onTagsRef = useRef<((tags: NameTag[]) => void) | undefined>(undefined);
  onTagsRef.current = props.onTags;
  /** 离肤距离（一次性算完缓存，绝不在每次 snapshot 重算） */
  const skinDistRef = useRef<{ med: number; p90: number; max: number } | null | undefined>(undefined);
  /** 真实射线可点校验（effect 内定义，供出题逻辑调用） */
  const pickableCheckRef = useRef<((code: string) => boolean) | null>(null);
  /** 某个实例是否真的能被射线点中（effect 内定义；screenOf 用来避开「看见但点不中」的实例） */
  const pickAtRef = useRef<((i: number) => boolean) | null>(null);
  /** 引线锚点（effect 内定义，供卡片/名牌层每帧调用） */
  const anchorWorldRef = useRef<((code: string, side?: 1 | -1) => [number, number, number] | null) | null>(null);

  const stateRef = useRef({
    highlightedPoints, highlightedMeridian, showPoints, showMeridians,
    soloMeridian, scopeCodes, aiPoints, pointColors, trace, preferredSide,
  });
  stateRef.current = {
    highlightedPoints, highlightedMeridian, showPoints, showMeridians,
    soloMeridian, scopeCodes, aiPoints, pointColors, trace, preferredSide,
  };

  const invalidate = () => invalidateRef?.current?.();

  // ---- 构建场景对象 ----
  useEffect(() => {
    if (!scene) return;

    const root = new Group();
    root.name = "teaching-overlay";
    scene.add(root);
    rootRef.current = root;

    // 烘焙坐标查询表
    const bakedPositions = new Map<string, { position: number[]; normal: number[] }>();
    if (meridianSurfaceData?.points) {
      for (const bp of meridianSurfaceData.points) {
        if (bp.target?.position) {
          bakedPositions.set(bp.key, {
            position: bp.target.position,
            normal: bp.target.normal || [0, 0, 1],
          });
        }
      }
    }

    // ---- 收集实例数据 ----
    const info: MarkerInfo[] = [];
    for (const point of points) {
      const sides: (1 | -1)[] = point.midline ? [1] : [1, -1];
      for (const side of sides) {
        const bakeKey = `${point.code}:${point.midline ? 1 : side}`;
        const baked = bakedPositions.get(bakeKey);
        const pos = baked ? baked.position : point.position;

        let nx: number, ny: number, nz: number;
        if (baked) {
          [nx, ny, nz] = baked.normal;
        } else {
          [nx, ny, nz] = point.normal;
          if (side === -1) nx = -nx;
        }

        const v = new Vector3(pos[0], pos[1], pos[2]);
        if (baked) v.addScaledVector(new Vector3(nx, ny, nz).normalize(), 0.003);
        info.push({
          code: point.code,
          name: point.name,
          side,
          meridianId: point.meridianId,
          pos: v,
          normal: new Vector3(nx, ny, nz).normalize(),
        });
      }
    }
    infoRef.current = info;
    visRef.current = new Uint8Array(info.length);

    // ---- InstancedMesh：一个 draw call 画完全部穴位点 ----
    // 785 × 160 tris = 12.6 万三角形；8×6 在 4px 屏幕上肉眼无差，省 40% 顶点/光栅
    const sphere = new SphereGeometry(MARKER_RADIUS, 6, 4);
    const pointMat = new MeshStandardMaterial({
      color: 0xffffff, roughness: 0.35, emissive: new Color("#1b2f2a"),
      emissiveIntensity: 0.3, transparent: true,
    });
    const inst = new InstancedMesh(sphere, pointMat, Math.max(info.length, 1));
    inst.instanceMatrix.setUsage(DynamicDrawUsage);
    inst.instanceColor = new InstancedBufferAttribute(new Float32Array(Math.max(info.length, 1) * 3), 3);
    inst.frustumCulled = false;
    inst.name = "point-markers";
    root.add(inst);
    instRef.current = inst;

    const mtx = new Matrix4();
    const color = new Color();

    const setInstance = (i: number, shown: boolean, scale: number) => {
      const p = info[i].pos;
      const s = shown ? scale : 0.0001;
      mtx.makeScale(s, s, s);
      mtx.setPosition(p);
      inst.setMatrixAt(i, mtx);
    };

    // ---- 经络线（管状几何，真实宽度，沿皮肤法线顶出）----
    // 为什么不是 LineSegments：WebGL 忽略 LineBasicMaterial.linewidth，线恒为 1 设备像素，
    // 与直径 4.2px 的穴位标记不成比例。管子的半径是几何量，缩放/远近都成比例。
    const meridianRoot = new Group();
    meridianRoot.name = "meridian-paths";
    root.add(meridianRoot);
    meridianRootRef.current = meridianRoot;

    const haloGroup = new Group();
    haloGroup.name = "meridian-halo";
    root.add(haloGroup);
    haloGroupRef.current = haloGroup;

    const curveMap = new Map<string, CatmullRomCurve3[]>();
    const tubeEntries: TubeEntry[] = [];
    // 端帽共用一颗单位球，按管半径缩放；支脉断点处收口，不再是平口断管
    const capGeo = new SphereGeometry(1, 8, 6);

    if (meridianSurfaceData?.paths) {
      for (const path of meridianSurfaceData.paths) {
        const meridian = meridians.find((m) => m.id === path.id);
        if (!meridian || !path.vertices) continue;

        const nodes = toNodes(path.vertices, path.normals);
        if (nodes.length < 2) continue;

        const list = curveMap.get(path.id) ?? [];
        for (const seg of splitNodes(nodes)) {
          const dec = decimateNodes(seg);
          const curve = curveFromNodes(dec, LINE_RADIUS);
          // 粒子流/箭头/彗星用的曲线：固定抬到 FLOW_LIFT（高于最粗的管子，不会被管壁挡住）
          list.push(curveLifted(dec, FLOW_LIFT));

          const mat = new MeshBasicMaterial({
            color: meridian.color, transparent: true, opacity: 0.5, depthWrite: false,
            // 管子只抬 0.55r，内沿埋进皮肤 0.45r；不加深度偏移时，凹陷处皮肤会切掉下半管，
            // 同一根线看起来忽粗忽细（用户报的「粗细不一」）。polygonOffset 把管面从
            // 皮肤深度竞争里抬出来，不改变几何位置。
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
          });
          const geo = new TubeGeometry(curve, tubularSegments(dec.length), LINE_RADIUS, 6, false);
          const mesh = new Mesh(geo, mat);
          mesh.userData.meridian = path.id;
          mesh.frustumCulled = false;
          meridianRoot.add(mesh);

          const caps: Mesh[] = [];
          for (const u of [0, 1]) {
            const cap = new Mesh(capGeo, mat);
            cap.position.copy(curve.getPointAt(u));
            cap.scale.setScalar(LINE_RADIUS);
            cap.frustumCulled = false;
            meridianRoot.add(cap);
            caps.push(cap);
          }

          tubeEntries.push({ id: path.id, nodes: dec, mesh, caps, radius: LINE_RADIUS, curve });
        }
        curveMap.set(path.id, list);
      }
    }
    curveMapRef.current = curveMap;
    tubeEntriesRef.current = tubeEntries;

    // ---- 选中发光：不换色也能一眼看出「点中的是哪个」，且发光以点为中心（不盖位置）----
    const glowGroup = new Group();
    glowGroup.name = "selection-glows";
    root.add(glowGroup);
    glowGroupRef.current = glowGroup;

    // ---- 可见性 / 配色 ----
    const tmpV = new Vector3();
    const tmpCam = new Vector3();
    /** 穴位与经络共用一套色板 */
    const MERIDIAN_COLOR = new Map(meridians.map((m) => [m.id, m.color] as [string, string]));
    const EXTRA_POINT_COLOR = "#d8c9a3"; // 经外奇穴：中性象牙色
    const WHITE = new Color("#ffffff");
    const INK_DIM = new Color("#33333d");
    const TRACE_GOLD = "#f0c98a";

    /** 名牌签名 → 只在内容变化时回调 React */
    const emitTags = () => {
      const s = stateRef.current;
      const tags: NameTag[] = [];
      if (s.trace) {
        const cur = s.trace.currentCode;
        if (cur) {
          const i = bestVisibleIndex(cur);
          if (i >= 0) {
            tags.push({
              key: "trace-current",
              label: info[i].name,
              color: TRACE_GOLD,
              position: [info[i].pos.x, info[i].pos.y, info[i].pos.z],
              kind: "trace",
              code: cur,
            });
          }
        }
        for (const t of traceEndsRef.current) tags.push({ ...t, kind: "end" });
      } else {
        if (hoveredRef.current >= 0) {
          const m = info[hoveredRef.current];
          tags.push({
            key: "hover",
            label: m.name,
            color: MERIDIAN_COLOR.get(m.meridianId) ?? EXTRA_POINT_COLOR,
            position: [m.pos.x, m.pos.y, m.pos.z],
            kind: "hover",
            code: m.code,
          });
        }
        if (s.highlightedPoints.length >= 2) {
          // 批量高亮（症状/病名/指南/AI）：没有名字，用户只看到几个 6px 光点，
          // 在 500+ 个可见穴里读不出「这 7 个是一组」。这里为每组出近场名牌，
          // 取当前最正对相机的实例，按屏幕 y 排序，最多 8 张（再多会糊屏）。
          // 与 hover 并存（不再 else-if）：鼠标停在画布上时也必须能看到整组名字。
          const seen = new Set<string>();
          const suppressed = suppressedTagsRef.current;
          const hoveredCode = hoveredRef.current >= 0 ? info[hoveredRef.current].code : "";
          const cand: Array<{ idx: number; code: string; sy: number }> = [];
          for (const code of s.highlightedPoints) {
            if (seen.has(code) || suppressed.has(code) || code === hoveredCode) continue;
            seen.add(code);
            const ps = s.preferredSide;
            const i = bestVisibleIndex(code, ps && ps.code === code ? ps.side : undefined);
            if (i < 0) continue;
            // 背对相机的实例不出名牌：它的标记会被皮肤挡在身后，引线的 DOM 圆点会落在
            // 身体轮廓上（看起来「连不到穴位」）。宁可少一张牌，也不制造指向空气的引线。
            // 头部点更严：发/耳位于标记外侧，轮廓附近（百会、率谷、太阳、四神聪）即使
            // 法线·视线为正也会被挡；0.5 能挡住它们，同时保留正面可见的额头/眼周/后脑穴。
            tmpCam.copy(camera.position).sub(info[i].pos).normalize();
            const minDot = info[i].pos.y > 1.58 ? 0.5 : -0.15;
            if (info[i].normal.dot(tmpCam) < minDot) continue;
            cand.push({ idx: i, code, sy: info[i].pos.clone().project(camera).y });
          }
          cand.sort((a, b) => b.sy - a.sy); // 屏幕从上到下
          for (const { idx, code } of cand.slice(0, 8)) {
            const m = info[idx];
            tags.push({
              key: `batch:${code}`,
              label: m.name,
              color: MERIDIAN_COLOR.get(m.meridianId) ?? EXTRA_POINT_COLOR,
              position: [m.pos.x, m.pos.y, m.pos.z],
              kind: "batch",
              code,
            });
          }
        }
      }
      const sig = tags.map((t) => `${t.key}:${t.label}:${t.kind ?? ""}:${t.position.map((n) => n.toFixed(3)).join(",")}`).join("|");
      if (sig === tagsSigRef.current) return;
      tagsSigRef.current = sig;
      lastTagsRef.current = tags;
      onTagsRef.current?.(tags);
    };

    /**
     * 相机所在的横向侧（+1/-1），接近正面/背面时为 0。
     *
     * 内侧穴（三阴交/血海/内关）的法线本来朝身体内侧；只按「法线·视线」投票，
     * 会把另一条腿上的镜像实例判成「最正对相机」——它其实在躯干/对侧肢体后面，
     * 标记被皮肤挡住，名牌/卡片引线就指向看不见的穴位（用户报的「连线偏一点」）。
     * 侧视时给相机同侧的实例一个强优先项，保证锚点落在离用户最近的那一侧。
     */
    const lateralCameraSide = (): 1 | -1 | 0 => {
      tmpCam.copy(camera.position).sub(BODY_CENTER);
      if (Math.abs(tmpCam.x) <= Math.abs(tmpCam.z) * 0.8) return 0;
      return tmpCam.x >= 0 ? 1 : -1;
    };

    /** 某穴当前「最正对相机」的可见实例下标（双侧穴/被遮挡时的兜底） */
    const bestVisibleIndex = (code: string, side?: 1 | -1): number => {
      const vis = visRef.current;
      const camSide = lateralCameraSide();
      let best = -1;
      let bestScore = -Infinity;
      let preferred = -1;
      for (let i = 0; i < info.length; i++) {
        if (info[i].code !== code) continue;
        if (side !== undefined && info[i].side === side) {
          if (vis[i]) return i;
          preferred = i;
          continue;
        }
        if (!vis[i]) continue;
        tmpCam.copy(camera.position).sub(info[i].pos).normalize();
        const dot = info[i].normal.dot(tmpCam);
        // 只看法线会在「法线朝下/朝后」的穴上选错侧（合谷 LI4 实测：选中了 -x 镜像实例，
        // 锚点被投到屏幕外，卡片因 visible=false 不渲染）。加入距离与屏内惩罚。
        const dist = camera.position.distanceTo(info[i].pos);
        tmpV.copy(info[i].pos).project(camera);
        const onScreen = tmpV.z < 1 && Math.abs(tmpV.x) <= 1.05 && Math.abs(tmpV.y) <= 1.05;
        // 侧视时相机同侧的实例优先：2.5 足以压过内侧穴约 1.9 的法线差，又低于出屏惩罚 4
        const sideBonus = camSide !== 0 && Math.sign(info[i].pos.x) === camSide ? 2.5 : 0;
        const score = sideBonus + (onScreen ? 0 : -4) + dot - dist * 0.35;
        if (score > bestScore) { bestScore = score; best = i; }
      }
      // 指定侧即使还没被 applyPointState 置 vis，也用它的世界坐标做锚点（避免卡片先锚到另一侧再跳）
      return preferred >= 0 ? preferred : best;
    };

    /** 引线锚点：最正对相机的可见实例（与发光/hover 共用同一选例，避免指向背面/另一侧） */
    const anchorWorldOf = (code: string, side?: 1 | -1): [number, number, number] | null => {
      const i = bestVisibleIndex(code, side);
      if (i < 0) return null;
      const p = info[i].pos;
      return [p.x, p.y, p.z];
    };
    anchorWorldRef.current = anchorWorldOf;

    const applyPointState = () => {
      const s = stateRef.current;
      const vis = visRef.current;
      const highlighted = new Set(s.highlightedPoints);
      const aiSet = s.aiPoints ?? new Set<string>();
      const hovered = hoveredRef.current;
      // 独显只对 14 正经成立：把奇经/奇穴池的 id 传进来时不能让 420 穴全灭
      const soloId = s.highlightedMeridian && meridians.some((mm) => mm.id === s.highlightedMeridian)
        ? s.highlightedMeridian : null;
      const dotArr = new Float32Array(info.length);
      const traceCode = s.trace?.currentCode ?? null;
      // 批量高亮脉冲（600ms 一次呼吸）：标记与光晕一起放大，用户才看得出「这是一组」
      const pulseNow = performance.now();
      const bp = batchPulseRef.current;
      const bpActive = !s.trace && bp.codes.size > 0 && pulseNow - bp.start < 650;
      const bpK = bpActive ? 1 + 0.35 * Math.sin(Math.PI * ((pulseNow - bp.start) / 650)) : 1;

      // 双侧穴只显示「最正对相机的那一侧」。否则左右两个镜像点同时亮，
      // 而名牌/卡片引线只能连一侧——用户会觉得「连线端点和穴位对不上」。
      const bestSel = new Map<string, { idx: number; score: number }>();
      const pref = s.preferredSide;
      const camSide = lateralCameraSide();
      for (let i = 0; i < info.length; i++) {
        const m = info[i];
        if (!highlighted.has(m.code) && !aiSet.has(m.code)) continue;
        if (pref && pref.code === m.code && pref.side === m.side) {
          bestSel.set(m.code, { idx: i, score: Infinity });
          continue;
        }
        tmpCam.copy(camera.position).sub(m.pos).normalize();
        const dot = m.normal.dot(tmpCam);
        const dist = camera.position.distanceTo(m.pos);
        tmpV.copy(m.pos).project(camera);
        const onScreen = tmpV.z < 1 && Math.abs(tmpV.x) <= 1.05 && Math.abs(tmpV.y) <= 1.05;
        // 与 bestVisibleIndex 同一判据：侧视时相机同侧实例优先（内侧穴的法线朝内，
        // 只看 dot 会把对侧腿上的镜像点选中，标记落在躯干后面）
        const sideBonus = camSide !== 0 && Math.sign(m.pos.x) === camSide ? 2.5 : 0;
        const score = sideBonus + (onScreen ? 0 : -4) + dot - dist * 0.35;
        const prev = bestSel.get(m.code);
        if (!prev || score > prev.score) bestSel.set(m.code, { idx: i, score });
      }

      for (let i = 0; i < info.length; i++) {
        const m = info[i];
        const isSelected = highlighted.has(m.code);
        const isFocusedMeridian = !!soloId && soloId === m.meridianId;
        const hiddenBySolo = !!soloId && s.soloMeridian && !isFocusedMeridian;
        const hiddenByScope = !!s.scopeCodes && !s.scopeCodes.has(m.code);

        // 法线 · 视线：标记用宽松阈值
        tmpCam.copy(camera.position).sub(m.pos).normalize();
        const dot = m.normal.dot(tmpCam);
        dotArr[i] = dot;

        let facing = true;
        // 朝向剔除恒开：默认就是「人体哪面朝相机，就显示哪面的穴位」。
        // 聚焦经络时不剔除——要看整条经的走向。
        if (!s.highlightedMeridian) {
          // -0.35 而不是 0.12：头顶穴（GV20）法线朝上，水平机位点积约 -0.25，
          // 严格按 0.12 会被误判成背面而消失。真正被挡住的点由深度测试兜底。
          facing = dot > -0.35;
        }

        // 选中/AI 的穴：只显示 bestSel 那一侧（绕过 solo/scope/朝向），避免两个镜像点 + 一条引线。
        // 普通穴：按朝向剔除；solo/scope 照常生效。
        const isSelLike = isSelected || aiSet.has(m.code);
        const best = isSelLike ? bestSel.get(m.code) : undefined;
        const isBestSide = !best || best.idx === i;
        const shown = s.showPoints && (isSelLike ? isBestSide : (!hiddenBySolo && !hiddenByScope && facing));
        vis[i] = shown ? 1 : 0;

        // 循行当前穴：脉冲一次（1.9 → 1.4，320ms），让「刚走到」看得见
        let scale = isSelected ? 1.4 : i === hovered ? 1.3 : 1;
        if (bpActive && bp.codes.has(m.code)) scale = Math.max(scale, 1.08 + 0.22 * bpK);
        if (traceCode && m.code === traceCode) {
          const dt = performance.now() - pulseRef.current.start;
          if (pulseRef.current.code === traceCode && dt < 320) {
            scale = 1.9 - 0.5 * (dt / 320);
          } else {
            scale = 1.8;
          }
        }
        setInstance(i, shown, scale);

        // 穴位与经络同一套配色：按本经色上色，选中不换色（换色会丢掉「这是哪条经」的信息）
        const mColor = MERIDIAN_COLOR.get(m.meridianId) ?? EXTRA_POINT_COLOR;
        if (s.pointColors?.[m.code]) color.set(s.pointColors[m.code]);
        else if (aiSet.has(m.code)) color.set("#e58fb0");
        else if (i === hovered) color.set(mColor).lerp(WHITE, 0.55);
        else if (isSelected) color.set(mColor).lerp(WHITE, 0.28);
        else if (!!soloId && s.soloMeridian && !isFocusedMeridian) color.set(mColor).lerp(INK_DIM, 0.62);
        else color.set(mColor);
        inst.setColorAt(i, color);
      }

      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;

      // ---- 发光晕：选中/AI/循行当前穴，一个穴位一枚 ----
      const glowIdx = new Map<string, number>();
      if (s.showPoints) {
        for (let i = 0; i < info.length; i++) {
          const code = info[i].code;
          const want = highlighted.has(code) || aiSet.has(code) || code === traceCode;
          if (!want || !vis[i]) continue;
          const cur = glowIdx.get(code);
          if (cur === undefined || dotArr[i] > dotArr[cur]) glowIdx.set(code, i);
        }
      }

      const glowGroup = glowGroupRef.current;
      const glows = glowMapRef.current;
      if (glowGroup) {
        for (const [code, sp] of Array.from(glows)) {
          if (!glowIdx.has(code)) {
            glowGroup.remove(sp);
            (sp.material as SpriteMaterial).dispose();
            glows.delete(code);
          }
        }
        if (!glowTexRef.current) glowTexRef.current = makeGlowTexture();
        for (const [code, idx] of glowIdx) {
          const m = info[idx];
          let sp = glows.get(code);
          if (!sp) {
            const mat = new SpriteMaterial({
              map: glowTexRef.current, transparent: true, depthTest: true, depthWrite: false,
              blending: AdditiveBlending, opacity: 0.85,
            });
            sp = new Sprite(mat);
            sp.renderOrder = 998;
            glowGroup.add(sp);
            glows.set(code, sp);
          }
          const isTraceCurrent = !!traceCode && code === traceCode;
          // AI 结果的晕用粉色，与「选中」的金色区分；AI 分色仍最高优先
          const fallback = isTraceCurrent ? TRACE_GOLD
            : (!highlighted.has(code) && aiSet.has(code) ? "#e58fb0" : "#e9ae58");
          (sp.material as SpriteMaterial).color.set(s.pointColors?.[code] ?? fallback);
          sp.position.copy(m.pos).addScaledVector(m.normal, 0.001);
          const base = isTraceCurrent ? GLOW_TRACE : GLOW_SELECTED;
          const gs = base * (bpActive && bp.codes.has(code) ? bpK : 1);
          sp.scale.set(gs, gs, 1);
          sp.visible = true;
        }
      }

      emitTags();
    };

    const applyLineState = () => {
      const s = stateRef.current;
      if (!meridianRootRef.current) return;
      const focusId = s.trace?.id ?? s.highlightedMeridian;

      for (const entry of tubeEntriesRef.current) {
        const mat = entry.mesh.material as MeshBasicMaterial;
        // 默认只画十二正经；任督二脉在聚焦/循行时才出现
        const inDefault = DEFAULT_LINE_IDS.has(entry.id);
        const focused = entry.id === focusId;
        entry.mesh.visible = s.showMeridians && (inDefault || focused);

        if (s.trace?.id === entry.id) mat.opacity = 1;
        else if (s.highlightedMeridian) {
          // solo 时其余经**真隐藏**（原来只降到 0.05，画面还是花的）
          if (entry.id !== focusId && s.soloMeridian) {
            entry.mesh.visible = false;
          }
          mat.opacity = entry.id === focusId ? 1 : 0.26;
        } else if (s.scopeCodes) {
          // 看局部时经络线退为背景，避免横穿屏幕的彩线干扰
          mat.opacity = 0.1;
        } else {
          mat.opacity = 0.55;
        }
        for (const cap of entry.caps) cap.visible = entry.mesh.visible;

        // 聚焦/循行时加粗：半径是几何量，必须重建这一段管子（按需，只动这一条经）
        const wantRadius = s.trace?.id === entry.id ? LINE_RADIUS_TRACE
          : entry.id === focusId ? LINE_RADIUS_FOCUS : LINE_RADIUS;
        if (Math.abs(entry.radius - wantRadius) > 1e-6) {
          const curve = curveFromNodes(entry.nodes, wantRadius);
          const geo = new TubeGeometry(
            curve, tubularSegments(entry.nodes.length), wantRadius, 6, false,
          );
          entry.mesh.geometry.dispose();
          entry.mesh.geometry = geo;
          entry.radius = wantRadius;
          entry.curve = curve;
          for (const [i, cap] of entry.caps.entries()) {
            cap.position.copy(curve.getPointAt(i === 0 ? 0 : 1));
            cap.scale.setScalar(wantRadius);
          }
        }
      }

      // 光晕管：只给当前聚焦的那一条，作为静态「流光底」。
      // **循行时不建**：加色叠加在浅肤色上会读成一条白粗线（用户报的「白色静脉」）。
      const halo = haloGroupRef.current;
      if (halo) {
        const haloKey = focusId && !s.trace ? focusId : "";
        if (haloKeyRef.current !== haloKey) {
          haloKeyRef.current = haloKey;
          for (const o of halo.children as Mesh[]) {
            o.geometry.dispose();
            (o.material as Material).dispose();
          }
          halo.clear();
          if (haloKey) {
            const haloColor = MERIDIAN_COLOR.get(haloKey) ?? "#e9ae58";
            for (const entry of tubeEntriesRef.current) {
              if (entry.id !== haloKey) continue;
              const g = new TubeGeometry(entry.curve, tubularSegments(entry.nodes.length),
                LINE_RADIUS_FOCUS * 2.2, 6, false);
              const m = new Mesh(g, new MeshBasicMaterial({
                color: haloColor, transparent: true, opacity: 0.14, depthWrite: false,
                blending: AdditiveBlending,
              }));
              m.frustumCulled = false;
              halo.add(m);
            }
          }
        }
        halo.visible = s.showMeridians && !!haloKey;
      }
    };

    applyRef.current = applyPointState;
    applyLinesRef.current = applyLineState;
    applyPointState();
    applyLineState();

    /**
     * 离肤距离：用**数据自带的法线**从体外 5cm 打射线到皮肤，量「管中线离皮肤多远」。
     * 期望值 ≈ 0.55 × 管半径（管子被顶出的那一截），远小于改前的 0.004（恒定 4mm 悬空）。
     * 一次性算完即缓存——每次 snapshot 重算会拖死测试（几万次三角面求交）。
     */
    const skinDistance = () => {
      if (skinDistRef.current !== undefined) return skinDistRef.current;
      const skin = scene.getObjectByName("body-skin");
      if (!skin) return null; // 模型还没加载好，下次再算（不缓存 null）
      const ray = new Raycaster();
      const ds: number[] = [];
      for (const entry of tubeEntriesRef.current) {
        const step = Math.max(1, Math.floor(entry.nodes.length / 10));
        for (let i = 0; i < entry.nodes.length; i += step) {
          const { p, n } = entry.nodes[i];
          ray.set(p.clone().addScaledVector(n, 0.05), n.clone().negate());
          const hit = ray.intersectObject(skin, false)[0];
          // 只取「从外面打进去」的合理命中：凹处（腋下/腹股沟）射线可能先碰到别的部位，
          // 距离趋近 0 的那些样本没有诊断价值，剔除掉
          if (hit && hit.distance > 0.005 && hit.distance < 0.2) ds.push(Math.abs(0.05 - hit.distance));
        }
      }
      if (!ds.length) return null;
      ds.sort((a, b) => a - b);
      const r = {
        med: +ds[ds.length >> 1].toFixed(4),
        p90: +ds[Math.floor(ds.length * 0.9)].toFixed(4),
        max: +ds[ds.length - 1].toFixed(4),
      };
      skinDistRef.current = r;
      return r;
    };

    // 只读快照：端到端测试与线上排查的唯一出口（不提供任何修改能力）
    (window as any).__tcm = {
      snapshot: () => {
        const s = stateRef.current;
        let visible = 0;
        const vis = visRef.current;
        for (let i = 0; i < vis.length; i++) if (vis[i]) visible++;
        const hovered = hoveredRef.current;
        return {
          total: infoRef.current.length,
          /** 场景里实际存在标记的穴位编码（去重）；用于断言「某穴是否被排除出 3D」 */
          codes: Array.from(new Set(infoRef.current.map((m) => m.code))),
          visible,
          hovered,
          hoveredCode: hovered >= 0 ? infoRef.current[hovered]?.code ?? null : null,
          /** 最近一次 hover 处理耗时（纯 JS；不含 3D 软件渲染），用于抓「退回 skin/bone 重路径」 */
          hoverHandleMs: +lastHoverMsRef.current.toFixed(2),
          focusedMeridian: s.highlightedMeridian,
          selected: s.highlightedPoints.slice(),
          aiSelected: s.aiPoints ? Array.from(s.aiPoints) : [],
          pointColors: s.pointColors ?? {},
          /** 标记球半径 / 当前经络管半径（世界单位） */
          markerRadius: MARKER_RADIUS,
          lineRadius: tubeEntriesRef.current.length
            ? +Math.min(...tubeEntriesRef.current.map((e) => e.radius)).toFixed(4) : 0,
          lineRadiusMax: tubeEntriesRef.current.length
            ? +Math.max(...tubeEntriesRef.current.map((e) => e.radius)).toFixed(4) : 0,
          /** 连续段数 / 端帽数（= 段数 × 2）：用于断言「断管都收口」 */
          lineSegments: tubeEntriesRef.current.length,
          tubeCaps: tubeEntriesRef.current.reduce((n, e) => n + e.caps.length, 0),
          /** 发光晕数（= 屏幕上被点亮的穴位个数）与晕的世界直径 */
          rings: glowMapRef.current.size,
          glowSize: !glowMapRef.current.size ? 0
            : (s.trace?.currentCode ? GLOW_TRACE : GLOW_SELECTED),
          /** 当前要显示的 DOM 名牌（hover / 循行当前穴 / 起止） */
          nameTags: lastTagsRef.current.map((t) => t.key),
          /** 名牌用的世界坐标（诊断：与 anchorWorldOf 不一致说明实例选错/未刷新） */
          nameTagWorld: lastTagsRef.current.map((t) => ({ key: t.key, code: t.code, pos: t.position.map((n) => +n.toFixed(3)) })),
          hoverTag: hovered >= 0 ? "hover" : (s.trace?.currentCode ? "trace-current" : null),
          /** 当前可见的经线 id（默认应只有十二正经） */
          visiblePathIds: Array.from(new Set(
            tubeEntriesRef.current.filter((e) => e.mesh.visible).map((e) => e.id),
          )),
          traceId: s.trace?.id ?? null,
          traceProgress: s.trace ? +s.trace.progress.toFixed(3) : null,
          traceCode: s.trace?.currentCode ?? null,
          /** 当前聚焦经的管材质颜色：用于断言「循行不是白色粗线，而是本经色」 */
          lineColor: (() => {
            const fid = s.trace?.id ?? s.highlightedMeridian;
            if (!fid) return null;
            const e = tubeEntriesRef.current.find((x) => x.id === fid);
            if (!e) return null;
            return "#" + (e.mesh.material as MeshBasicMaterial).color.getHexString();
          })(),
          scopeSize: s.scopeCodes ? s.scopeCodes.size : null,
          flowPaths: flowEntriesRef.current.length,
          particles: flowEntriesRef.current.reduce((n, e) => n + e.count, 0),
          showPoints: s.showPoints,
          showMeridians: s.showMeridians,
          soloMeridian: s.soloMeridian,
          camera: camera.position.toArray().map((n) => +n.toFixed(2)),
          geometries: renderer.info.memory.geometries,
          skinDistance: skinDistance(),
        };
      },
      /** 某穴当前的实际显示颜色（hex）：用于断言「穴位与经络同一套配色」 */
      colorOf: (code: string) => {
        const list = infoRef.current;
        for (let i = 0; i < list.length; i++) {
          if (list[i].code !== code || !visRef.current[i]) continue;
          const c = new Color();
          inst.getColorAt(i, c);
          return "#" + c.getHexString();
        }
        return null;
      },
      /** 某穴当前可见（任一侧），用于断言「区域过滤/朝向剔除」是否符合预期 */
      isVisible: (code: string) => {
        const vis = visRef.current;
        const list = infoRef.current;
        for (let i = 0; i < list.length; i++) {
          if (list[i].code === code && vis[i]) return true;
        }
        return false;
      },
      /** 某穴当前可见的侧别（左右点击不串侧的测试钩子） */
      visibleSides: (code: string) => {
        const vis = visRef.current;
        const list = infoRef.current;
        const out: Array<1 | -1> = [];
        for (let i = 0; i < list.length; i++) if (list[i].code === code && vis[i]) out.push(list[i].side);
        return out;
      },
      /** 当前用户点中的侧别（无点击侧时为 null） */
      selectedSide: () => stateRef.current.preferredSide ?? null,
      /** 某穴指定侧别的屏幕坐标（测试「点左侧不串右」用；不要求当前可见） */
      screenOfSide: (code: string, side: 1 | -1) => {
        const rect = renderer.domElement.getBoundingClientRect();
        for (let i = 0; i < info.length; i++) {
          if (info[i].code !== code || info[i].side !== side) continue;
          const v = info[i].pos.clone().project(camera);
          return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height, z: v.z };
        }
        return null;
      },
      /** 某穴当前可见的实例数（双侧穴应 ≤1：只显示最正对相机的一侧） */
      visibleInstances: (code: string) => {
        const vis = visRef.current;
        const list = infoRef.current;
        let n = 0;
        for (let i = 0; i < list.length; i++) if (list[i].code === code && vis[i]) n++;
        return n;
      },
      /** 当前可见的穴位总数（按实例） */
      visibleCount: () => {
        const vis = visRef.current;
        let n = 0;
        for (let i = 0; i < vis.length; i++) if (vis[i]) n++;
        return n;
      },
      /**
       * 某穴此刻是否真的「点得到」：用与 hover/click 完全相同的射线判据验证。
       * 只按 vis 判断会出问题——腹部/头顶有少数穴位的标记中心略在皮肤内侧，
       * 看得见但点不中，自测抽到它就成了死题（实测 CV4、GV20）。
       */
      isPickable: (code: string) => pickableCheckRef.current?.(code) ?? false,
      /** 某穴在屏幕上的像素坐标；优先返回「真的点得中」的实例（看见但点不中会让自测死题） */
      screenOf: (code: string) => {
        const rect = renderer.domElement.getBoundingClientRect();
        const toScreen = (i: number) => {
          const v = info[i].pos.clone().project(camera);
          return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height, z: v.z };
        };
        for (let i = 0; i < info.length; i++) {
          if (info[i].code !== code || !visRef.current[i]) continue;
          if (pickAtRef.current?.(i)) return toScreen(i);
        }
        const i = bestVisibleIndex(code);
        return i < 0 ? null : toScreen(i);
      },
      /**
       * 某穴「当前最正对相机的可见实例」的世界坐标。
       * 卡片/名牌的引线必须用它，而不是数据库原始坐标：
       * 双侧穴在侧视时屏幕上的可见实例可能是镜像的那一侧。
       */
      anchorWorldOf,
      /** 同上的屏幕投影（与 screenOf 的区别：这里按「最正对相机」选例） */
      anchorOf: (code: string) => {
        const i = bestVisibleIndex(code);
        if (i < 0) return null;
        const v = info[i].pos.clone().project(camera);
        const rect = renderer.domElement.getBoundingClientRect();
        return {
          x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
          y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
          z: v.z,
        };
      },
    };

    // ---- 射线拾取（皮肤/骨骼参与遮挡）+ hover ----
    const raycaster = new Raycaster();
    const pointer = new Vector2();
    let downX = 0, downY = 0;

    const setPointerFromEvent = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(pointer, camera);
    };

    /**
     * 点击判据：命中最近的「可见」实例；先撞到皮肤就算没命中。
     * click 保留完整遮挡（皮肤/骨骼参与），准确性优先；hover 走上面的快路径。
     */
    const pickInstance = (): number => {
      const candidates: Object3D[] = [inst];
      const skin = scene.getObjectByName("body-skin");
      const bone = scene.getObjectByName("body-bone");
      if (skin && skin.visible) candidates.push(skin);
      // 骨骼默认隐藏（290k tris）；隐藏时绝不能让它参与射线，否则每次点击白算 29 万三角形
      if (bone && bone.visible) candidates.push(bone);

      const hits = raycaster.intersectObjects(candidates, false);
      for (const h of hits) {
        if (h.object !== inst) return -1; // 先撞到身体 → 视为没命中
        const id = h.instanceId ?? -1;
        if (id >= 0 && visRef.current[id]) return id;
      }
      return -1;
    };

    /** 与 hover/click 同一套判据：某穴此刻是否真的点得到 */
    const isPickableNow = (code: string): boolean => {
      const list = infoRef.current;
      const vis = visRef.current;
      for (let i = 0; i < list.length; i++) {
        if (list[i].code !== code || !vis[i]) continue;
        const v = list[i].pos.clone().project(camera);
        pointer.set(v.x, v.y);
        raycaster.setFromCamera(pointer, camera);
        const id = pickInstance();
        return id >= 0 && infoRef.current[id]?.code === code;
      }
      return false;
    };
    pickableCheckRef.current = isPickableNow;

    /** 单个实例的真实射线可点性（screenOf 优先选它） */
    const isInstancePickable = (i: number): boolean => {
      const m = infoRef.current[i];
      if (!m) return false;
      const v = m.pos.clone().project(camera);
      pointer.set(v.x, v.y);
      raycaster.setFromCamera(pointer, camera);
      const id = pickInstance();
      return id >= 0 && infoRef.current[id]?.code === m.code;
    };
    pickAtRef.current = isInstancePickable;

    /**
     * hover 快路径：只打 InstancedMesh（785 个球）。
     *
     * 为什么不再打 skin/bone：`intersectObjects([inst, skin, bone])` 每次 pointermove 都要遍历
     * 整具皮肤/骨骼网格（31 万三角形），再加 100ms 节流，快速移动时事件排队——实测名字要 4s 才出现。
     * hover 的门槛比 click 低：visRef 已经做朝向剔除，背面点不会命中；真被肢体挡住的点，
     * 点击时仍走 `pickInstance()` 的完整遮挡判据。准确性优先留给 click。
     */
    const pickHoverInstance = (): number => {
      const hits = raycaster.intersectObject(inst, false);
      for (const h of hits) {
        const id = h.instanceId ?? -1;
        if (id >= 0 && visRef.current[id]) return id;
      }
      return -1;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      if (dx * dx + dy * dy > 36) return; // 拖拽

      setPointerFromEvent(e);

      // 身体也参与检测：先撞到皮肤 = 点到身体，不是点到背面的穴位
      const candidates: Object3D[] = [inst];
      const skin = scene.getObjectByName("body-skin");
      const bone = scene.getObjectByName("body-bone");
      if (skin && skin.visible) candidates.push(skin);
      if (bone && bone.visible) candidates.push(bone);

      const tRay = performance.now();
      const hits = raycaster.intersectObjects(candidates, false);
      const perf: any = ((window as any).__perf ||= {});
      perf.lastClickRayMs = +(performance.now() - tRay).toFixed(2);
      for (const h of hits) {
        if (h.object === inst) {
          const id = h.instanceId ?? -1;
          if (id >= 0 && visRef.current[id]) {
            // 点击 = 收掉 hover 名牌（用户要的是「点完只剩详情卡」）。
            // 鼠标不动就不会再触发 hover，所以这里清零即可；动了自然会重新出现。
            hoveredRef.current = -1;
            el.style.cursor = "default";
            applyPointState();
            invalidate();
            onPointClick?.(info[id].code, info[id].side);
            return;
          }
          continue; // 命中了隐藏实例（缩放趋零），跳过继续找
        }
        break; // 先撞到身体 → 空白
      }
      onEmptyClick?.();
    };

    // hover 检查按帧合并：快速移动时不再把每个 pointermove 都排进射线队列。
    let hoverEvent: PointerEvent | null = null;
    let hoverScheduled = false;
    const processHover = () => {
      hoverScheduled = false;
      const e = hoverEvent;
      hoverEvent = null;
      if (!e) return;
      const t0 = performance.now();
      setPointerFromEvent(e);
      const id = pickHoverInstance();
      const el = renderer.domElement;
      if (id === hoveredRef.current) return;
      hoveredRef.current = id;
      el.style.cursor = id >= 0 ? "pointer" : "default";
      applyPointState();
      invalidate();
      lastHoverMsRef.current = performance.now() - t0;
      const hp: any = ((window as any).__perf ||= {});
      hp.hoverCount = (hp.hoverCount || 0) + 1;
      hp.hoverTotalMs = +((hp.hoverTotalMs || 0) + lastHoverMsRef.current).toFixed(2);
    };
    const onPointerMove = (e: PointerEvent) => {
      hoverEvent = e;
      if (hoverScheduled) return;
      hoverScheduled = true;
      requestAnimationFrame(processHover);
    };

    const onPointerLeave = () => {
      if (hoveredRef.current === -1) return;
      hoveredRef.current = -1;
      renderer.domElement.style.cursor = "default";
      applyPointState();
      invalidate();
    };

    const el = renderer.domElement;
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerleave", onPointerLeave);

    let lastTs = 0;
    let raf = 0;
    const lastPos = camera.position.clone();
    const lastQuat = camera.quaternion.clone();
    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
      if (!lastTs) lastTs = ts;
      const dt = Math.min((ts - lastTs) / 1000, 0.1);
      lastTs = ts;

      const moved =
        camera.position.distanceToSquared(lastPos) > 1e-8 ||
        1 - Math.abs(camera.quaternion.dot(lastQuat)) > 1e-7;

      if (moved) {
        lastPos.copy(camera.position);
        lastQuat.copy(camera.quaternion);
        applyPointState();
        invalidate();
      }

      // 新点亮穴位的脉冲（只在 320ms 内驱动重绘）
      const pulse = pulseRef.current;
      if (pulse.code) {
        if (ts - pulse.start < 320) {
          applyPointState();
          invalidate();
        } else {
          pulseRef.current = { code: null, start: 0 };
          applyPointState();
          invalidate();
        }
      }

      // 批量脉冲：整组呼吸一次（600ms）
      const bp = batchPulseRef.current;
      if (bp.codes.size > 0) {
        if (ts - bp.start < 650) {
          applyPointState();
          invalidate();
        } else {
          batchPulseRef.current = { codes: new Set(), start: 0 };
          applyPointState();
          invalidate();
        }
      }

      const flowEntries = flowEntriesRef.current;
      if (flowEntries.length > 0) {
        // 循行时粒子加快，让「气在走」这件事更明显
        flowTRef.current = (flowTRef.current + dt * (stateRef.current.trace ? 0.34 : 0.18)) % 1;
        const t = flowTRef.current;
        for (const entry of flowEntries) {
          const attr = entry.geo.getAttribute("position") as BufferAttribute;
          for (let i = 0; i < entry.count; i++) {
            const u = (t + i / entry.count) % 1;
            entry.curve.getPointAt(u, tmpV);
            attr.setXYZ(i, tmpV.x, tmpV.y, tmpV.z);
          }
          attr.needsUpdate = true;
          // 方向箭头跟着流走（原来钉死在 u=k/7，看不出往哪去）
          for (const c of entry.cones) {
            const u = (t + c.offset) % 1;
            entry.curve.getPointAt(u, tmpV);
            c.mesh.position.copy(tmpV);
            entry.curve.getTangentAt(u, tmpV).normalize();
            c.mesh.quaternion.setFromUnitVectors(UP, tmpV);
          }
        }
        invalidate();
      }

      // 选中发光：只在循行时呼吸。常态保持静止——每帧重绘会让 Chromium 的输入管线一直忙，
      // Playwright 的 locator.click 会卡在 actionability 上。发光本身已足够说明「点中的是哪个」。
      const tr = stateRef.current.trace;
      // 批量高亮：每 400ms 复核一次名牌（相机停住后最后几帧可能没触发 applyPointState）
      if (!tr && hoveredRef.current < 0 && stateRef.current.highlightedPoints.length >= 2
        && ts - lastTagEmitTsRef.current > 400) {
        lastTagEmitTsRef.current = ts;
        emitTags();
      }
      if (glowMapRef.current.size > 0 && tr) {
        const pulseK = 1 + 0.1 * Math.sin(ts * 0.0035);
        const code = tr.currentCode;
        for (const [c, sp] of glowMapRef.current) {
          const base = code && c === code ? GLOW_TRACE : GLOW_SELECTED;
          sp.scale.set(base * pulseK, base * pulseK, 1);
        }
        invalidate();
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerleave", onPointerLeave);
      el.style.cursor = "default";

      inst.dispose();
      sphere.dispose();
      pointMat.dispose();
      meridianRoot.children.forEach((o) => {
        const mesh = o as Mesh;
        mesh.geometry?.dispose();
        (mesh.material as Material)?.dispose();
      });
      haloGroup.children.forEach((o) => {
        const mesh = o as Mesh;
        mesh.geometry?.dispose();
        (mesh.material as Material)?.dispose();
      });
      haloGroup.clear();
      for (const sp of glowMapRef.current.values()) (sp.material as SpriteMaterial).dispose();
      glowMapRef.current.clear();
      glowGroup.clear();
      glowTexRef.current?.dispose();
      glowTexRef.current = null;
      traceEndsRef.current = [];
      tagsSigRef.current = "";
      onTagsRef.current?.([]);
      haloKeyRef.current = "";
      tubeEntriesRef.current = [];
      curveMapRef.current = new Map();
      pickableCheckRef.current = null;
      pickAtRef.current = null;
      anchorWorldRef.current = null;
      applyRef.current = null;
      applyLinesRef.current = null;
      pulseRef.current = { code: null, start: 0 };
      hoveredRef.current = -1;
      instRef.current = null;
      infoRef.current = [];
      delete (window as any).__tcm;
      scene.remove(root);
    };
  }, [scene, camera, renderer, points, meridians, meridianSurfaceData, onPointClick, onEmptyClick]);

  // ---- 状态变化 → 立即重算并补画 ----
  // 依赖里带 points / meridianSurfaceData：构建 effect 要等场景与数据就绪，
  // 少了它们，首帧（scene 还是 null）算完就再也不会重算。
  useEffect(() => {
    applyRef.current?.();
    applyLinesRef.current?.();
    invalidate();
  }, [highlightedPoints, highlightedMeridian, showPoints, showMeridians, soloMeridian, scopeCodes, aiPoints, pointColors, meridians, points, meridianSurfaceData, trace, preferredSide]);

  // ---- 批量点亮：整组脉冲；循行：新点亮的穴单穴脉冲 ----
  const prevHighlightedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const cur = new Set(highlightedPoints);
    if (trace) {
      for (const c of cur) {
        if (!prevHighlightedRef.current.has(c)) {
          pulseRef.current = { code: c, start: performance.now() };
          break;
        }
      }
    } else if (cur.size >= 2) {
      // 症状/病名/指南/AI：让整组一起呼吸一次，用户才看得出「它们是一组」
      batchPulseRef.current = { codes: cur, start: performance.now() };
    }
    prevHighlightedRef.current = cur;
  }, [highlightedPoints, trace]);

  // ---- 经络动点流：聚焦的经 → 建/销毁 ----
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!flowRootRef.current) {
      const g = new Group();
      g.name = "meridian-flow";
      root.add(g);
      flowRootRef.current = g;
    }
    const flowRoot = flowRootRef.current;

    flowEntriesRef.current = [];
    for (const d of flowDisposablesRef.current) d.dispose();
    flowDisposablesRef.current = [];
    flowRoot.clear();
    flowTRef.current = 0;
    traceEndsRef.current = [];

    if (!highlightedMeridian || !showMeridians) {
      invalidate();
      return;
    }

    const curves = curveMapRef.current.get(highlightedMeridian) ?? [];
    const color = meridians.find((m) => m.id === highlightedMeridian)?.color ?? "#e9ae58";
    if (curves.length === 0) {
      invalidate();
      return;
    }

    const coneGeo = new ConeGeometry(0.004, 0.014, 6);
    flowDisposablesRef.current.push(coneGeo);

    for (const curve of curves) {
      const count = 48;
      const geo = new BufferGeometry();
      geo.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
      const mat = new PointsMaterial({
        color, size: 0.010, sizeAttenuation: true, transparent: true,
        opacity: 0.95, depthWrite: false, blending: AdditiveBlending,
      });
      const pts = new Points(geo, mat);
      pts.frustumCulled = false;
      flowRoot.add(pts);
      flowEntriesRef.current.push({ curve, geo, count, cones: [] });
      flowDisposablesRef.current.push(geo, mat);

      // 方向箭头：随流推进（tick 里按 flowT + offset 定位）
      const entry = flowEntriesRef.current[flowEntriesRef.current.length - 1];
      for (let k = 0; k < 6; k++) {
        const coneMat = new MeshBasicMaterial({ color, transparent: true, opacity: 0.9 });
        const cone = new Mesh(coneGeo, coneMat);
        cone.frustumCulled = false;
        flowRoot.add(cone);
        flowDisposablesRef.current.push(coneMat);
        entry.cones.push({ mesh: cone, offset: k / 6 });
      }
    }

    // 起/止名牌（DOM，不再用 3D sprite）
    const primary = flowEntriesRef.current[0]?.curve;
    if (primary) {
      const a = primary.getPointAt(0);
      const b = primary.getPointAt(1);
      traceEndsRef.current = [
        { key: "trace-start", label: "起", color, position: [a.x, a.y, a.z] },
        { key: "trace-end", label: "止", color, position: [b.x, b.y, b.z] },
      ];
    }

    // 让名牌随状态更新（trace 开/关、聚焦换经）
    applyRef.current?.();
    invalidate();
  }, [highlightedMeridian, showMeridians, meridians, points, meridianSurfaceData]);

  /** 当前视角下可见（且可点）的穴位 code 列表 —— 自测出题只从这里选，避免出到背面点不到的穴 */
  const getVisibleCodes = (): string[] => {
    const vis = visRef.current;
    const list = infoRef.current;
    const out: string[] = [];
    for (let i = 0; i < list.length; i++) if (vis[i]) out.push(list[i].code);
    return out;
  };

  /**
   * 当前「可见且在屏幕安全区内」的穴位 code。
   * 自测出题用：避开顶栏/底栏遮挡区和屏幕外，保证用户真的点得到。
   */
  const getPickableCodes = (): string[] => {
    const vis = visRef.current;
    const list = infoRef.current;
    const rect = renderer.domElement.getBoundingClientRect();
    const v = new Vector3();
    const out: string[] = [];
    for (let i = 0; i < list.length; i++) {
      if (!vis[i]) continue;
      v.copy(list[i].pos).project(camera);
      if (v.z >= 1) continue;
      const x = (v.x * 0.5 + 0.5) * rect.width;
      const y = (-v.y * 0.5 + 0.5) * rect.height;
      if (x < 28 || x > rect.width - 28 || y < 74 || y > rect.height - 110) continue;
      out.push(list[i].code);
    }
    return out;
  };

  return {
    rootRef, instRef, getVisibleCodes, getPickableCodes,
    /** 真实射线校验（自测出题用：排除看得见却点不中的穴） */
    isPickable: (code: string) => pickableCheckRef.current?.(code) ?? false,
    /** 引线锚点（世界坐标，最正对相机的可见实例）；卡片/名牌层每帧用它投影 */
    anchorWorldOf: (code: string, side?: 1 | -1) => anchorWorldRef.current?.(code, side) ?? null,
  };
}
