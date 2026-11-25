/**
 * teaching-overlay.tsx — 穴位标记 + 经络线 + 经络动点流 + 拾取/悬停
 *
 * 性能：787 个穴位点用单个 InstancedMesh 渲染（原先是 787 个 Mesh + 787 份材质），
 *       每实例的颜色/可见性/缩放走 instanceColor + instanceMatrix。
 *
 * P0：拾取遮挡、朝向剔除、经络独显、动点流、按需重绘
 * P1：区域过滤（scopeCodes）、hover 反馈（手型 + 放大 + 浮名）
 */
import * as T from "three";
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

export interface TeachingOverlayProps {
  scene: T.Scene;
  camera: T.PerspectiveCamera;
  renderer: T.WebGLRenderer;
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
  /** AI 回答点亮的结果（与「选中/症状高亮」分开存，颜色也不同） */
  aiPoints?: Set<string> | null;
  /** AI 通过 highlight_points 指定的逐穴颜色（如按「主穴/配穴」分色） */
  pointColors?: Record<string, string> | null;
  /** 循行模式：某经按穴序逐个点亮时的进度（0..1）；null = 不在循行 */
  trace?: { id: string; progress: number } | null;
  /** 请求补画一帧（dirty-flag 渲染循环用） */
  invalidateRef?: React.MutableRefObject<(() => void) | null>;
  onPointClick?: (code: string, side: 1 | -1) => void;
  onEmptyClick?: () => void;
}

/** 球半径：0.007 在默认机位下直径约 6.3px，比 1px 经线重太多 → 减半到 0.0036（≈3.2px） */
const MARKER_RADIUS = 0.0036;
/** 经管半径：0.0022 在默认机位下约 2px（≈旧 1px 线的两倍宽） */
const LINE_RADIUS = 0.0022;
/** 聚焦/循行时加粗（≈3.2px / 循行 4.3px）——循行要比「只是选中」明显粗一圈 */
const LINE_RADIUS_FOCUS = 0.0034;
const LINE_RADIUS_TRACE = 0.0046;
/** 折线切段阈值：超过这个跳变视为支脉断点（LI/ST/SI/KI/BL 都有） */
const POLYLINE_BREAK = 0.03;

/** 绘制圆角矩形路径（兼容不支持 ctx.roundRect 的环境） */
function roundRectPath(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

/** 标签门控：法线与视线夹角要比标记更严（标记可靠深度测试兜底，标签是浮起来的） */
const LABEL_MIN_DOT = 0.15;
/** 模型大致中心，用于判断相机远近（标签缩放、后续可能的剔除策略） */
const BODY_CENTER = new T.Vector3(0, 0.95, 0);

const LABEL_FONT = `56px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;

/** 把文本画进 canvas（居中、深底金字），返回文本宽度 */
function paintLabel(c: CanvasRenderingContext2D, text: string, w: number, h: number) {
  c.clearRect(0, 0, w, h);
  c.font = LABEL_FONT;
  c.textBaseline = "middle";
  c.fillStyle = "rgba(20,20,36,0.92)";
  c.beginPath();
  roundRectPath(c, 1, 1, w - 2, h - 2, 14);
  c.fill();
  c.strokeStyle = "rgba(233,174,88,0.85)";
  c.lineWidth = 2;
  c.stroke();
  c.fillStyle = "#e9ae58";
  c.textAlign = "center";
  c.fillText(text, w / 2, h / 2 + 2);
}

/** 生成固定文本标签 sprite（穴位名，随选中集合重建） */
function makeLabelSprite(text: string): T.Sprite {
  const fontSize = 56;
  const canvas = document.createElement("canvas");
  const measure = canvas.getContext("2d")!;
  measure.font = `${fontSize}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
  const textW = Math.ceil(measure.measureText(text).width);
  const padX = 24, padY = 16;
  canvas.width = textW + padX * 2;
  canvas.height = fontSize + padY * 2;

  const c = canvas.getContext("2d")!;
  paintLabel(c, text, canvas.width, canvas.height);

  const tex = new T.CanvasTexture(canvas);
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
  const sprite = new T.Sprite(mat);
  const h = 0.09;
  sprite.scale.set(h * (canvas.width / canvas.height), h, 1);
  sprite.renderOrder = 999;
  return sprite;
}

/** 可复用的单张动态标签（hover 用，避免每次 hover 建纹理） */
function makeDynamicLabel() {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 108;
  const tex = new T.CanvasTexture(canvas);
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false });
  const sprite = new T.Sprite(mat);
  sprite.renderOrder = 1000;
  sprite.visible = false;
  return { sprite, canvas, tex };
}

function disposeSpriteGroup(group: T.Group) {
  for (const o of group.children) {
    const s = o as T.Sprite;
    (s.material as T.SpriteMaterial).map?.dispose();
    (s.material as T.SpriteMaterial).dispose();
  }
  group.clear();
}

/** 把 LineSegments 顶点对去重成有序折线 */
function toPolyline(verts: number[]): T.Vector3[] {
  const pts: T.Vector3[] = [];
  for (let i = 0; i + 2 < verts.length; i += 3) {
    const v = new T.Vector3(verts[i], verts[i + 1], verts[i + 2]);
    const last = pts[pts.length - 1];
    if (!last || last.distanceToSquared(v) > 1e-10) pts.push(v);
  }
  return pts;
}

/**
 * 按跳变把折线切成连续段。
 * 原数据是「皮肤投影线段表」，支脉会直接跳到别处（BL 甚至有 0.96 的回跳）；
 * 拿整条当一条曲线做管子，会在人体上拉出穿过躯干的长条。
 */
function splitPolyline(pts: T.Vector3[], maxJump = POLYLINE_BREAK): T.Vector3[][] {
  const out: T.Vector3[][] = [];
  let cur: T.Vector3[] = [];
  for (const p of pts) {
    if (cur.length > 0 && cur[cur.length - 1].distanceTo(p) > maxJump) {
      if (cur.length >= 2) out.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length >= 2) out.push(cur);
  return out;
}

/** 抽稀：管状几何不需要每 1px 一个点，直段保留首尾即可，避免 26 条路径的三角面数爆掉 */
function decimate(pts: T.Vector3[], max = 96): T.Vector3[] {
  if (pts.length <= max) return pts;
  const step = Math.ceil(pts.length / max);
  const out: T.Vector3[] = [];
  for (let i = 0; i < pts.length; i += step) out.push(pts[i]);
  if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
  return out;
}

/** 选中光环贴图（环形 + 外发光），只生成一次，按需改 material.color */
function makeRingTexture(): T.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const r = size / 2;
  const g = ctx.createRadialGradient(r, r, r * 0.42, r, r, r * 0.98);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.55, "rgba(255,255,255,0.85)");
  g.addColorStop(0.75, "rgba(255,255,255,0.35)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.98, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.62, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

/** 一条经的管状几何（按「(id, 半径)」缓存，聚焦/循行只重建这一条） */
interface TubeEntry {
  id: string;
  curve: T.CatmullRomCurve3;
  mesh: T.Mesh;
  radius: number;
}

interface MarkerInfo {
  code: string;
  name: string;
  side: 1 | -1;
  meridianId: string;
  pos: T.Vector3;
  normal: T.Vector3;
}

interface FlowEntry {
  curve: T.CatmullRomCurve3;
  geo: T.BufferGeometry;
  count: number;
}

export function useTeachingOverlay(props: TeachingOverlayProps) {
  const {
    scene, camera, renderer, points, meridians,
    meridianSurfaceData, highlightedPoints, highlightedMeridian,
    showPoints, showMeridians, soloMeridian = true,
    scopeCodes = null, aiPoints = null, pointColors = null, trace = null,
    invalidateRef, onPointClick, onEmptyClick,
  } = props;

  const rootRef = useRef<T.Group | null>(null);
  const instRef = useRef<T.InstancedMesh | null>(null);
  const infoRef = useRef<MarkerInfo[]>([]);
  const visRef = useRef<Uint8Array>(new Uint8Array(0));
  const hoveredRef = useRef<number>(-1);
  const labelGroupRef = useRef<T.Group | null>(null);
  const labelMapRef = useRef<Map<string, T.Sprite>>(new Map());
  const meridianRootRef = useRef<T.Group | null>(null);
  const curveMapRef = useRef<Map<string, T.CatmullRomCurve3[]>>(new Map());
  const tubeEntriesRef = useRef<TubeEntry[]>([]);
  const haloGroupRef = useRef<T.Group | null>(null);
  const haloKeyRef = useRef<string>("");
  const ringGroupRef = useRef<T.Group | null>(null);
  const ringMapRef = useRef<Map<string, T.Sprite>>(new Map());
  const ringTexRef = useRef<T.CanvasTexture | null>(null);
  const traceCometRef = useRef<T.Mesh | null>(null);
  const traceCurveRef = useRef<T.CatmullRomCurve3 | null>(null);
  const applyRef = useRef<(() => void) | null>(null);
  const applyLinesRef = useRef<(() => void) | null>(null);
  const labelSigRef = useRef<string>("");
  const flowRootRef = useRef<T.Group | null>(null);
  const flowEntriesRef = useRef<FlowEntry[]>([]);
  const flowDisposablesRef = useRef<Array<{ dispose(): void }>>([]);
  const flowTRef = useRef(0);
  /** 真实射线可点校验（effect 内定义，供出题逻辑调用） */
  const pickableCheckRef = useRef<((code: string) => boolean) | null>(null);

  const stateRef = useRef({
    highlightedPoints, highlightedMeridian, showPoints, showMeridians,
    soloMeridian, scopeCodes, aiPoints, pointColors, trace,
  });
  stateRef.current = {
    highlightedPoints, highlightedMeridian, showPoints, showMeridians,
    soloMeridian, scopeCodes, aiPoints, pointColors, trace,
  };

  const invalidate = () => invalidateRef?.current?.();

  // ---- 构建场景对象 ----
  useEffect(() => {
    if (!scene) return;

    const root = new T.Group();
    root.name = "teaching-overlay";
    scene.add(root);
    rootRef.current = root;

    const labelGroup = new T.Group();
    labelGroup.name = "labels";
    root.add(labelGroup);
    labelGroupRef.current = labelGroup;

    const hoverLabel = makeDynamicLabel();
    root.add(hoverLabel.sprite);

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

        const x = !baked && side === -1 ? -pos[0] : pos[0];
        let nx: number, ny: number, nz: number;
        if (baked) {
          [nx, ny, nz] = baked.normal;
        } else {
          [nx, ny, nz] = point.normal;
          if (side === -1) nx = -nx;
        }

        const v = new T.Vector3(x, pos[1], pos[2]);
        if (baked) v.addScaledVector(new T.Vector3(nx, ny, nz).normalize(), 0.003);
        info.push({
          code: point.code,
          name: point.name,
          side,
          meridianId: point.meridianId,
          pos: v,
          normal: new T.Vector3(nx, ny, nz).normalize(),
        });
      }
    }
    infoRef.current = info;
    visRef.current = new Uint8Array(info.length);

    // ---- InstancedMesh：一个 draw call 画完全部穴位点 ----
    const sphere = new T.SphereGeometry(MARKER_RADIUS, 10, 8);
    const pointMat = new T.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.35, emissive: new T.Color("#1b2f2a"),
      emissiveIntensity: 0.3, transparent: true,
    });
    const inst = new T.InstancedMesh(sphere, pointMat, Math.max(info.length, 1));
    inst.instanceMatrix.setUsage(T.DynamicDrawUsage);
    inst.instanceColor = new T.InstancedBufferAttribute(new Float32Array(Math.max(info.length, 1) * 3), 3);
    inst.frustumCulled = false;
    inst.name = "point-markers";
    root.add(inst);
    instRef.current = inst;

    const mtx = new T.Matrix4();
    const color = new T.Color();

    const setInstance = (i: number, shown: boolean, scale: number) => {
      const p = info[i].pos;
      const s = shown ? scale : 0.0001;
      mtx.makeScale(s, s, s);
      mtx.setPosition(p);
      inst.setMatrixAt(i, mtx);
    };

    // ---- 经络线（管状几何，真实宽度）----
    // 为什么不是 LineSegments：WebGL 忽略 LineBasicMaterial.linewidth，线恒为 1 设备像素，
    // 与直径 3.2px 的穴位标记不成比例。管子的半径是几何量，缩放/远近都成比例。
    const meridianRoot = new T.Group();
    meridianRoot.name = "meridian-paths";
    root.add(meridianRoot);
    meridianRootRef.current = meridianRoot;

    const haloGroup = new T.Group();
    haloGroup.name = "meridian-halo";
    root.add(haloGroup);
    haloGroupRef.current = haloGroup;

    const curveMap = new Map<string, T.CatmullRomCurve3[]>();
    const tubeEntries: TubeEntry[] = [];
    const tubeGeo = (curve: T.CatmullRomCurve3, radius: number) =>
      new T.TubeGeometry(curve, Math.min(200, Math.max(16, curve.points.length * 2)), radius, 5, false);

    if (meridianSurfaceData?.paths) {
      for (const path of meridianSurfaceData.paths) {
        const meridian = meridians.find((m) => m.id === path.id);
        if (!meridian || !path.vertices) continue;

        const pts = toPolyline(path.vertices);
        if (pts.length < 2) continue;

        // 整条（含支脉）作为粒子流的曲线：与旧实现保持一致（flow 2 路径 / 96 粒子）
        const whole = new T.CatmullRomCurve3(pts, false, "catmullrom", 0.2);
        const list = curveMap.get(path.id) ?? [];
        list.push(whole);
        curveMap.set(path.id, list);

        // 管子按连续段分别建，支脉跳变处不断成一条穿身长条
        for (const seg of splitPolyline(pts)) {
          const curve = new T.CatmullRomCurve3(decimate(seg), false, "catmullrom", 0.2);
          const mat = new T.MeshBasicMaterial({
            color: meridian.color, transparent: true, opacity: 0.5, depthWrite: false,
          });
          const mesh = new T.Mesh(tubeGeo(curve, LINE_RADIUS), mat);
          mesh.userData.meridian = path.id;
          mesh.frustumCulled = false;
          meridianRoot.add(mesh);
          tubeEntries.push({ id: path.id, curve, mesh, radius: LINE_RADIUS });
        }
      }
    }
    curveMapRef.current = curveMap;
    tubeEntriesRef.current = tubeEntries;

    // ---- 选中光环：不靠换色，靠「贴身的金色环」表达选中 ----
    const ringGroup = new T.Group();
    ringGroup.name = "selection-rings";
    root.add(ringGroup);
    ringGroupRef.current = ringGroup;

    // ---- 循行彗星：沿本经主曲线前进的光点（进度由 trace.progress 驱动）----
    const cometGeo = new T.SphereGeometry(0.0095, 12, 10);
    const cometMat = new T.MeshBasicMaterial({
      color: "#fff3d0", transparent: true, opacity: 0.95,
      blending: T.AdditiveBlending, depthWrite: false,
    });
    const comet = new T.Mesh(cometGeo, cometMat);
    comet.name = "trace-comet";
    comet.frustumCulled = false;
    comet.visible = false;
    root.add(comet);
    traceCometRef.current = comet;

    // ---- 可见性 / 配色 ----
    const tmpV = new T.Vector3();
    const tmpCam = new T.Vector3();
    /** 穴位与经络共用一套色板 */
    const MERIDIAN_COLOR = new Map(meridians.map((m) => [m.id, m.color] as [string, string]));
    const EXTRA_POINT_COLOR = "#d8c9a3"; // 经外奇穴：中性象牙色
    const WHITE = new T.Color("#ffffff");
    const INK_DIM = new T.Color("#33333d");
    /** 标签沿屏幕向上的偏移系数（乘标签缩放 k）：保证底边离穴位 ≥8px 且不随缩放跑太远 */
    const LABEL_LIFT = 0.075;
    /** 光环直径（世界单位）：0.024 ≈ 11px，扣在 3.2px 的标记外面 */
    const RING_SIZE = 0.024;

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

      for (let i = 0; i < info.length; i++) {
        const m = info[i];
        const isSelected = highlighted.has(m.code);
        const isFocusedMeridian = !!soloId && soloId === m.meridianId;
        const hiddenBySolo = !!soloId && s.soloMeridian && !isFocusedMeridian;
        const hiddenByScope = !!s.scopeCodes && !s.scopeCodes.has(m.code);

        // 法线 · 视线：标记用宽松阈值，标签用更严的阈值
        tmpCam.copy(camera.position).sub(m.pos).normalize();
        const dot = m.normal.dot(tmpCam);
        dotArr[i] = dot;

        let facing = true;
        // 朝向剔除恒开（不再提供手动开关）：默认就是「人体哪面朝相机，就显示哪面的穴位」。
        // 聚焦经络时不剔除——要看整条经的走向。
        if (!s.highlightedMeridian) {
          // -0.35 而不是 0.12：头顶穴（GV20）法线朝上，水平机位点积约 -0.25，
          // 严格按 0.12 会被误判成背面而消失。真正被挡住的点由深度测试兜底。
          facing = dot > -0.35;
        }

        // 选中的穴永远显示：被 scope 藏掉会出现「卡片在、引线指向空气」
        // AI 结果的穴允许绕过朝向剔除（否则 AI 说「取这 4 穴」而画面上一半在背面看不见），
        // 但**不能绕过 scope**：用户说「只看头面」时，别处的穴位就该消失。
        const shown = s.showPoints && !hiddenBySolo && (isSelected || (!hiddenByScope && (facing || aiSet.has(m.code))));
        vis[i] = shown ? 1 : 0;

        setInstance(i, shown, isSelected ? 1.45 : i === hovered ? 1.3 : 1);

        // 穴位与经络同一套配色：按本经色上色，选中不再换色（换色会丢掉「这是哪条经」的信息），
        // 选中效果交给下面的光环 + 放大。AI 的逐穴分色优先级最高（主穴/配穴语义）。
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

      // 选中穴位的名字标签
      // 1) 一个穴只养一个 sprite：位置指到「当前可见实例里最正对相机」的那一个，
      //    否则双侧穴转 180° 后标签会留在旧的正面坐标（这正是「背面穿透」的来源）
      // 2) 门控比标记更严（LABEL_MIN_DOT）：标记可以靠深度测试兜底，标签是浮起来的
      const labels = labelMapRef.current;
      const bestIdx = new Map<string, number>();
      if (s.showPoints) {
        for (let i = 0; i < info.length; i++) {
          const code = info[i].code;
          if (!highlighted.has(code) || !vis[i]) continue;
          // 被选中的穴强制出标签（背面会被深度测试挡住，不会穿透）；其余要求正对相机
          if (dotArr[i] <= LABEL_MIN_DOT && !highlighted.has(code)) continue;
          const cur = bestIdx.get(code);
          if (cur === undefined || dotArr[i] > dotArr[cur]) bestIdx.set(code, i);
        }
      }

      // AI 结果的穴位也要有光环：3.2px 的淡粉点撒在 420 个点里等于没亮。
      // 单独建索引（不给它们名字标签，否则 AI 一次点亮 10 个会糊满屏）。
      const ringIdx = new Map<string, number>();
      if (s.showPoints) {
        for (let i = 0; i < info.length; i++) {
          const code = info[i].code;
          if (!(highlighted.has(code) || aiSet.has(code)) || !vis[i]) continue;
          const cur = ringIdx.get(code);
          if (cur === undefined || dotArr[i] > dotArr[cur]) ringIdx.set(code, i);
        }
      }

      for (const [code, sprite] of Array.from(labels)) {
        if (!bestIdx.has(code)) {
          labelGroup.remove(sprite);
          (sprite.material as T.SpriteMaterial).map?.dispose();
          (sprite.material as T.SpriteMaterial).dispose();
          labels.delete(code);
        }
      }

      const camDist = camera.position.distanceTo(BODY_CENTER);
      const k = Math.min(1, Math.max(0.55, camDist / 2.2)) * 0.83; // focus 拉近时别让标签糊满屏

      // 标签必须「在屏幕上」离开穴位，而不是「沿法线」离开：法线朝向相机时投影位置不变，
      // 40px 高的标签会以穴位为中心盖住它（用户报的「点中后名称卡片遮住穴位」）。
      // 用相机 up 向量偏移 = 屏幕向上；偏移 0.062 ≈ 27px，标签半高 0.037 ≈ 17px → 底边离点约 10px。
      const camUp = new T.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

      for (const [code, idx] of bestIdx) {
        const m = info[idx];
        let sprite = labels.get(code);
        if (!sprite) {
          sprite = makeLabelSprite(m.name);
          const base = sprite.scale.clone();
          sprite.userData.base = base;
          labelGroup.add(sprite);
          labels.set(code, sprite);
        }
        const base = (sprite.userData.base as T.Vector3 | undefined) ?? new T.Vector3(0.09, 0.09, 1);
        sprite.position.copy(m.pos)
          .addScaledVector(m.normal, 0.006)
          .addScaledVector(camUp, LABEL_LIFT * k);
        sprite.scale.set(base.x * k, base.y * k, 1);
        sprite.visible = true;
      }

      // ---- 选中光环：不换色也能一眼看出「点中的是哪个」----
      const ringGroup = ringGroupRef.current;
      const rings = ringMapRef.current;
      if (ringGroup) {
        for (const [code, sp] of Array.from(rings)) {
          if (!ringIdx.has(code)) {
            ringGroup.remove(sp);
            (sp.material as T.SpriteMaterial).dispose();
            rings.delete(code);
          }
        }
        if (!ringTexRef.current) ringTexRef.current = makeRingTexture();
        for (const [code, idx] of ringIdx) {
          const m = info[idx];
          let sp = rings.get(code);
          if (!sp) {
            const mat = new T.SpriteMaterial({
              map: ringTexRef.current, transparent: true, depthTest: true, depthWrite: false,
              blending: T.AdditiveBlending,
            });
            sp = new T.Sprite(mat);
            sp.renderOrder = 998;
            ringGroup.add(sp);
            rings.set(code, sp);
          }
          // AI 结果的环用粉色，与「选中」的金环区分；AI 分色仍最高优先
          const fallback = !highlighted.has(code) && aiSet.has(code) ? "#e58fb0" : "#e9ae58";
          (sp.material as T.SpriteMaterial).color.set(s.pointColors?.[code] ?? fallback);
          sp.position.copy(m.pos).addScaledVector(m.normal, 0.0045);
          sp.scale.set(RING_SIZE, RING_SIZE, 1);
          sp.visible = true;
        }
      }
    };

    const applyLineState = () => {
      const s = stateRef.current;
      if (!meridianRootRef.current) return;
      const focusId = s.trace?.id ?? s.highlightedMeridian;
      // 彗星走本经的第一条连续曲线（主支）
      traceCurveRef.current = s.trace ? curveMapRef.current.get(s.trace.id)?.[0] ?? null : null;
      for (const entry of tubeEntriesRef.current) {
        const mat = entry.mesh.material as T.MeshBasicMaterial;
        entry.mesh.visible = s.showMeridians;
        if (s.trace?.id === entry.id) mat.opacity = 1;
        else if (s.highlightedMeridian) {
          mat.opacity = entry.id === focusId ? 1 : (s.soloMeridian ? 0.05 : 0.26);
        } else if (s.scopeCodes) {
          // 看局部时经络线退为背景，避免横穿屏幕的彩线干扰
          mat.opacity = 0.1;
        } else {
          mat.opacity = 0.55;
        }

        // 聚焦/循行时加粗：半径是几何量，必须重建这一段管子（按需，只动这一条经）
        const wantRadius = s.trace?.id === entry.id ? LINE_RADIUS_TRACE
          : entry.id === focusId ? LINE_RADIUS_FOCUS : LINE_RADIUS;
        if (Math.abs(entry.radius - wantRadius) > 1e-6) {
          const geo = tubeGeo(entry.curve, wantRadius);
          entry.mesh.geometry.dispose();
          entry.mesh.geometry = geo;
          entry.radius = wantRadius;
        }
      }

      // 光晕管：只给当前聚焦/循行的那一条，additive 叠一层就算「流光」的静态底
      const halo = haloGroupRef.current;
      if (halo) {
        // key 里带状态：聚焦 → 循行 时同一条经的光晕要重建（更粗、更亮）
        const key = focusId ? `${focusId}:${s.trace?.id === focusId ? "trace" : "focus"}` : "";
        if (haloKeyRef.current !== key) {
          haloKeyRef.current = key;
          for (const o of halo.children as T.Mesh[]) {
            o.geometry.dispose();
            (o.material as T.Material).dispose();
          }
          halo.clear();
          if (focusId) {
            const color = MERIDIAN_COLOR.get(focusId) ?? "#e9ae58";
            const tracing = s.trace?.id === focusId;
            for (const entry of tubeEntriesRef.current) {
              if (entry.id !== focusId) continue;
              const g = new T.TubeGeometry(entry.curve, Math.min(200, Math.max(16, entry.curve.points.length * 2)),
                (tracing ? LINE_RADIUS_TRACE : LINE_RADIUS_FOCUS) * 2.4, 5, false);
              const m = new T.Mesh(g, new T.MeshBasicMaterial({
                // 循行时光晕更亮：用户要的「加粗 + 流光」里，流光是这条光晕 + 粒子 + 彗星
                color, transparent: true, opacity: tracing ? 0.3 : 0.16, depthWrite: false,
                blending: T.AdditiveBlending,
              }));
              m.frustumCulled = false;
              halo.add(m);
            }
          }
        }
        halo.visible = s.showMeridians && !!focusId;
      }
    };

    applyRef.current = applyPointState;
    applyLinesRef.current = applyLineState;
    applyPointState();
    applyLineState();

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
          focusedMeridian: s.highlightedMeridian,
          selected: s.highlightedPoints.slice(),
          aiSelected: s.aiPoints ? Array.from(s.aiPoints) : [],
          pointColors: s.pointColors ?? {},
          /** 标记球半径 / 当前经络管半径（世界单位）：用于断言「点缩小、线加粗」 */
          markerRadius: MARKER_RADIUS,
          lineRadius: tubeEntriesRef.current.length
            ? +Math.min(...tubeEntriesRef.current.map((e) => e.radius)).toFixed(4) : 0,
          lineRadiusMax: tubeEntriesRef.current.length
            ? +Math.max(...tubeEntriesRef.current.map((e) => e.radius)).toFixed(4) : 0,
          /** 选中光环数（= 屏幕上被点亮的穴位个数） */
          rings: ringMapRef.current.size,
          traceId: s.trace?.id ?? null,
          traceProgress: s.trace ? +s.trace.progress.toFixed(3) : null,
          /** 名字标签中心相对穴位的屏幕 y 偏移（正数 = 在穴位上方），用于断言不遮挡 */
          labelOffsetPx: (() => {
            const first = labelMapRef.current.entries().next();
            if (first.done) return null;
            const idx = infoRef.current.findIndex((m) => m.code === first.value[0]);
            if (idx < 0) return null;
            const a = infoRef.current[idx].pos.clone().project(camera);
            const b = first.value[1].position.clone().project(camera);
            const rect = renderer.domElement.getBoundingClientRect();
            return Math.round(((-a.y * 0.5 + 0.5) - (-b.y * 0.5 + 0.5)) * rect.height);
          })(),
          scopeSize: s.scopeCodes ? s.scopeCodes.size : null,
          flowPaths: flowEntriesRef.current.length,
          particles: flowEntriesRef.current.reduce((n, e) => n + e.count, 0),
          showPoints: s.showPoints,
          showMeridians: s.showMeridians,
          soloMeridian: s.soloMeridian,
          camera: camera.position.toArray().map((n) => +n.toFixed(2)),
        };
      },
      /** 某穴当前的实际显示颜色（hex）：用于断言「穴位与经络同一套配色」 */
      colorOf: (code: string) => {
        const list = infoRef.current;
        for (let i = 0; i < list.length; i++) {
          if (list[i].code !== code || !visRef.current[i]) continue;
          const c = new T.Color();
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
      /** 当前可见的穴位名标签（code 列表），用于断言「双侧穴不会建两个标签」 */
      labels: () => Array.from(labelMapRef.current.entries())
        .filter(([, sp]) => sp.visible)
        .map(([code]) => code),
      /**
       * 某穴此刻是否真的「点得到」：用与 hover/click 完全相同的射线判据验证。
       * 只按 vis 判断会出问题——腹部/头顶有少数穴位的标记中心略在皮肤内侧，
       * 看得见但点不中，自测抽到它就成了死题（实测 CV4、GV20）。
       */
      isPickable: (code: string) => pickableCheckRef.current?.(code) ?? false,
      /** 某穴（取第一个可见实例）在屏幕上的像素坐标，供测试点击用；不可见返回 null */
      screenOf: (code: string) => {
        const vis = visRef.current;
        const list = infoRef.current;
        for (let i = 0; i < list.length; i++) {
          if (list[i].code !== code || !vis[i]) continue;
          const v = list[i].pos.clone().project(camera);
          const rect = renderer.domElement.getBoundingClientRect();
          return {
            x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
            y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
            z: v.z,
          };
        }
        return null;
      },
    };

    // ---- 射线拾取（皮肤/骨骼参与遮挡）+ hover ----
    const raycaster = new T.Raycaster();
    const pointer = new T.Vector2();
    let downX = 0, downY = 0;
    let lastHoverCheck = 0;

    const setPointerFromEvent = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(pointer, camera);
    };

    /**
     * 命中最近的「可见」实例；先撞到皮肤就算没命中。
     * hover 与 click 必须用同一套判据，否则会出现「光标变手型、点下去却是空白」。
     */
    const pickInstance = (): number => {
      const candidates: T.Object3D[] = [inst];
      const skin = scene.getObjectByName("body-skin");
      const bone = scene.getObjectByName("body-bone");
      if (skin) candidates.push(skin);
      if (bone) candidates.push(bone);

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
      const candidates: T.Object3D[] = [inst];
      const skin = scene.getObjectByName("body-skin");
      const bone = scene.getObjectByName("body-bone");
      if (skin) candidates.push(skin);
      if (bone) candidates.push(bone);

      const hits = raycaster.intersectObjects(candidates, false);
      for (const h of hits) {
        if (h.object === inst) {
          const id = h.instanceId ?? -1;
          if (id >= 0 && visRef.current[id]) {
            onPointClick?.(info[id].code, info[id].side);
            return;
          }
          continue; // 命中了隐藏实例（缩放趋零），跳过继续找
        }
        break; // 先撞到身体 → 空白
      }
      onEmptyClick?.();
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 100) return;
      lastHoverCheck = now;

      setPointerFromEvent(e);
      const id = pickInstance();
      const el = renderer.domElement;
      if (id === hoveredRef.current) return;

      hoveredRef.current = id;
      el.style.cursor = id >= 0 ? "pointer" : "default";

      if (id >= 0) {
        const m = info[id];
        const c = hoverLabel.canvas;
        const cx = c.getContext("2d")!;
        cx.font = LABEL_FONT;
        const textW = Math.ceil(cx.measureText(m.name).width);
        const w = textW + 48, h = 88;
        if (c.width !== w) c.width = w;
        paintLabel(cx, m.name, w, h);
        hoverLabel.tex.needsUpdate = true;
        hoverLabel.sprite.scale.set(0.09 * (w / h), 0.09, 1);
        hoverLabel.sprite.position.copy(m.pos).addScaledVector(m.normal, 0.03);
        hoverLabel.sprite.visible = true;
      } else {
        hoverLabel.sprite.visible = false;
      }

      applyPointState();
      invalidate();
    };

    const onPointerLeave = () => {
      if (hoveredRef.current === -1) return;
      hoveredRef.current = -1;
      hoverLabel.sprite.visible = false;
      renderer.domElement.style.cursor = "default";
      applyPointState();
      invalidate();
    };

    const el = renderer.domElement;
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerleave", onPointerLeave);

    // ---- 每帧循环：相机变化 → 重算朝向；动点流 → 推进 ----
    let raf = 0;
    let lastTs = performance.now();
    const lastPos = camera.position.clone();
    const lastQuat = camera.quaternion.clone();

    const tick = (ts: number) => {
      raf = requestAnimationFrame(tick);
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

      const flowEntries = flowEntriesRef.current;
      if (flowEntries.length > 0) {
        // 循行时粒子加快，让「气在走」这件事更明显
        flowTRef.current = (flowTRef.current + dt * (stateRef.current.trace ? 0.34 : 0.18)) % 1;
        for (const entry of flowEntries) {
          const attr = entry.geo.getAttribute("position") as T.BufferAttribute;
          for (let i = 0; i < entry.count; i++) {
            const u = (flowTRef.current + i / entry.count) % 1;
            entry.curve.getPointAt(u, tmpV);
            attr.setXYZ(i, tmpV.x, tmpV.y, tmpV.z);
          }
          attr.needsUpdate = true;
        }
        invalidate();
      }

      // 选中光环：只在循行时呼吸。常态保持静止——每帧重绘会让 Chromium 的输入管线一直忙，
      // Playwright 的 locator.click 会卡在 actionability 上（实测：有环时点任何按钮 30s 超时，
      // 关掉「穴标」后立刻正常）。光环本身已经足够说明「点中的是哪个」。
      const t = stateRef.current.trace;
      if (ringMapRef.current.size > 0) {
        if (t) {
          const pulse = 1 + 0.12 * Math.sin(ts * 0.0035);
          for (const sp of ringMapRef.current.values()) sp.scale.set(RING_SIZE * pulse, RING_SIZE * pulse, 1);
          invalidate();
        } else {
          for (const sp of ringMapRef.current.values()) {
            if (sp.scale.x !== RING_SIZE) sp.scale.set(RING_SIZE, RING_SIZE, 1);
          }
        }
      }
      const comet = traceCometRef.current;
      if (comet) {
        const curve = traceCurveRef.current;
        if (t && curve) {
          const p = curve.getPointAt(Math.min(0.999, Math.max(0.001, t.progress)));
          comet.position.copy(p);
          comet.visible = true;
          invalidate();
        } else {
          comet.visible = false;
        }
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
        const mesh = o as T.Mesh;
        mesh.geometry?.dispose();
        (mesh.material as T.Material)?.dispose();
      });
      haloGroup.children.forEach((o) => {
        const mesh = o as T.Mesh;
        mesh.geometry?.dispose();
        (mesh.material as T.Material)?.dispose();
      });
      haloGroup.clear();
      cometGeo.dispose();
      cometMat.dispose();
      for (const sp of ringMapRef.current.values()) (sp.material as T.SpriteMaterial).dispose();
      ringMapRef.current.clear();
      ringGroup.clear();
      ringTexRef.current?.dispose();
      ringTexRef.current = null;
      traceCometRef.current = null;
      traceCurveRef.current = null;
      haloKeyRef.current = "";
      tubeEntriesRef.current = [];
      for (const sprite of labelMapRef.current.values()) {
        (sprite.material as T.SpriteMaterial).map?.dispose();
        (sprite.material as T.SpriteMaterial).dispose();
      }
      labelMapRef.current.clear();
      labelGroup.clear();
      hoverLabel.tex.dispose();
      (hoverLabel.sprite.material as T.SpriteMaterial).dispose();

      curveMapRef.current = new Map();
      pickableCheckRef.current = null;
      applyRef.current = null;
      applyLinesRef.current = null;
      labelSigRef.current = "";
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
  }, [highlightedPoints, highlightedMeridian, showPoints, showMeridians, soloMeridian, scopeCodes, aiPoints, pointColors, meridians, points, meridianSurfaceData, trace]);

  // ---- 经络动点流：聚焦的经 → 建/销毁 ----
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (!flowRootRef.current) {
      const g = new T.Group();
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

    if (!highlightedMeridian || !showMeridians) {
      invalidate();
      return;
    }

    const curves = curveMapRef.current.get(highlightedMeridian) ?? [];
    const color = meridians.find((m) => m.id === highlightedMeridian)?.color ?? "#e9ae58";
    if (curves.length === 0) return;

    const coneGeo = new T.ConeGeometry(0.005, 0.018, 6);
    flowDisposablesRef.current.push(coneGeo);
    const up = new T.Vector3(0, 1, 0);

    for (const curve of curves) {
      const count = 48;
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(new Float32Array(count * 3), 3));
      const mat = new T.PointsMaterial({
        color, size: 0.014, sizeAttenuation: true, transparent: true,
        opacity: 0.95, depthWrite: false, blending: T.AdditiveBlending,
      });
      const pts = new T.Points(geo, mat);
      pts.frustumCulled = false;
      flowRoot.add(pts);
      flowEntriesRef.current.push({ curve, geo, count });
      flowDisposablesRef.current.push(geo, mat);

      // 静态箭头（暂停/截图时方向仍可读）
      for (let k = 1; k <= 6; k++) {
        const u = k / 7;
        const p = curve.getPointAt(u);
        const t = curve.getTangentAt(u).normalize();
        const coneMat = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 });
        const cone = new T.Mesh(coneGeo, coneMat);
        cone.position.copy(p);
        cone.quaternion.setFromUnitVectors(up, t);
        cone.frustumCulled = false;
        flowRoot.add(cone);
        flowDisposablesRef.current.push(coneMat);
      }

      // 起止标注
      const start = makeLabelSprite("起");
      start.position.copy(curve.getPointAt(0));
      const end = makeLabelSprite("止");
      end.position.copy(curve.getPointAt(1));
      flowRoot.add(start, end);
      flowDisposablesRef.current.push(start.material as T.SpriteMaterial, end.material as T.SpriteMaterial);
    }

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
    const v = new T.Vector3();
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
  };
}
