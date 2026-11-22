/**
 * teaching-overlay.tsx — 穴位标记 + 经络线 + 经络动点流 + Raycasting
 * 使用 meridian-surface.json 中烘焙好的皮肤表面投影坐标
 *
 * P0 新增：
 * - 拾取遮挡：皮肤/骨骼 mesh 参与射线检测，避免隔着身体点中背面穴位
 * - 朝向剔除：背对相机的穴位与标签自动隐藏（facingOnly）
 * - 经络独显：聚焦某经时其余经线淡出、其余穴位不显示（soloMeridian）
 * - 经络动点流：沿经脉曲线流动的光点 + 锥形箭头 + 起止标注
 * - 按需重绘：覆盖层改完 Three 对象后经 invalidateRef 请求补画一帧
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
  /** 只显示朝向相机一侧的穴位（默认 true） */
  facingOnly?: boolean;
  /** 聚焦某经时独显，其余经络与穴位淡出/隐藏（默认 true） */
  soloMeridian?: boolean;
  /** 请求补画一帧（dirty-flag 渲染循环用） */
  invalidateRef?: React.MutableRefObject<(() => void) | null>;
  onPointClick?: (code: string, side: 1 | -1) => void;
  onEmptyClick?: () => void;
}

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

/** 生成中文名标签 sprite（canvas → texture） */
function makeLabelSprite(text: string, depthTest = true): T.Sprite {
  const fontSize = 56;
  const font = `${fontSize}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
  const canvas = document.createElement("canvas");
  const measure = canvas.getContext("2d")!;
  measure.font = font;
  const textW = Math.ceil(measure.measureText(text).width);
  const padX = 24, padY = 16;
  canvas.width = textW + padX * 2;
  canvas.height = fontSize + padY * 2;

  const c = canvas.getContext("2d")!;
  c.font = font;
  c.textBaseline = "middle";
  c.fillStyle = "rgba(20,20,36,0.9)";
  c.beginPath();
  roundRectPath(c, 0, 0, canvas.width, canvas.height, 14);
  c.fill();
  c.strokeStyle = "rgba(233,174,88,0.85)";
  c.lineWidth = 2;
  c.stroke();
  c.fillStyle = "#e9ae58";
  c.textAlign = "center";
  c.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

  const tex = new T.CanvasTexture(canvas);
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.SpriteMaterial({ map: tex, transparent: true, depthTest, depthWrite: false });
  const sprite = new T.Sprite(mat);
  const h = 0.09; // 世界单位高度
  sprite.scale.set(h * (canvas.width / canvas.height), h, 1);
  sprite.renderOrder = 999;
  return sprite;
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

interface FlowEntry {
  curve: T.CatmullRomCurve3;
  geo: T.BufferGeometry;
  count: number;
}

export function useTeachingOverlay(props: TeachingOverlayProps) {
  const {
    scene, camera, renderer, points, meridians,
    meridianSurfaceData, highlightedPoints, highlightedMeridian,
    showPoints, showMeridians, facingOnly = true, soloMeridian = true,
    invalidateRef, onPointClick, onEmptyClick,
  } = props;

  const rootRef = useRef<T.Group | null>(null);
  const markersRef = useRef<T.Mesh[]>([]);
  const labelGroupRef = useRef<T.Group | null>(null);
  const meridianRootRef = useRef<T.Group | null>(null);
  const curveMapRef = useRef<Map<string, T.CatmullRomCurve3[]>>(new Map());
  const applyRef = useRef<(() => void) | null>(null);
  const applyLinesRef = useRef<(() => void) | null>(null);
  const labelSigRef = useRef<string>("");
  const flowRootRef = useRef<T.Group | null>(null);
  const flowEntriesRef = useRef<FlowEntry[]>([]);
  const flowDisposablesRef = useRef<Array<{ dispose(): void }>>([]);
  const flowTRef = useRef(0);

  // 最新状态（供 rAF 回调读取，避免闭包陈旧）
  const stateRef = useRef({
    highlightedPoints, highlightedMeridian, showPoints, showMeridians, facingOnly, soloMeridian,
  });
  stateRef.current = { highlightedPoints, highlightedMeridian, showPoints, showMeridians, facingOnly, soloMeridian };

  const invalidate = () => invalidateRef?.current?.();

  // ---- 构建场景对象 ----
  useEffect(() => {
    if (!scene) return;

    const root = new T.Group();
    root.name = "teaching-overlay";
    scene.add(root);
    rootRef.current = root;

    const dots = new T.Group();
    root.add(dots);

    const labelGroup = new T.Group();
    labelGroup.name = "labels";
    root.add(labelGroup);
    labelGroupRef.current = labelGroup;

    const sphere = new T.SphereGeometry(0.007, 12, 10);
    const normalMat = new T.MeshStandardMaterial({
      color: "#4e958b", emissive: "#24463e", emissiveIntensity: 0.25, roughness: 0.3,
      transparent: true,
    });

    const meridianMats = new Map<string, T.MeshStandardMaterial>();
    for (const m of meridians) {
      meridianMats.set(m.id, new T.MeshStandardMaterial({ color: m.color, roughness: 0.4 }));
    }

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

    const markers: T.Mesh[] = [];
    markersRef.current = markers;

    for (const point of points) {
      const sides = point.midline ? [1] : [1, -1] as (1 | -1)[];
      for (const side of sides) {
        const dot = new T.Mesh(sphere, normalMat.clone());
        dot.userData = { point: point.code, name: point.name, side, meridianId: point.meridianId };

        const bakeKey = `${point.code}:${point.midline ? 1 : side}`;
        const baked = bakedPositions.get(bakeKey);
        const pos = baked ? baked.position : point.position;

        if (!baked && side === -1) {
          dot.position.set(-pos[0], pos[1], pos[2]);
        } else {
          dot.position.set(pos[0], pos[1], pos[2]);
        }

        // 法线：优先烘焙值，其次原始值（左侧镜像需翻转 X）
        let nx: number, ny: number, nz: number;
        if (baked) {
          [nx, ny, nz] = baked.normal;
          dot.position.x += nx * 0.003;
          dot.position.y += ny * 0.003;
          dot.position.z += nz * 0.003;
        } else {
          [nx, ny, nz] = point.normal;
          if (side === -1) nx = -nx;
        }
        dot.userData.normal = new T.Vector3(nx, ny, nz).normalize();

        dots.add(dot);
        markers.push(dot);
      }
    }

    // ---- 经络线 ----
    const meridianRoot = new T.Group();
    meridianRoot.name = "meridian-paths";
    root.add(meridianRoot);
    meridianRootRef.current = meridianRoot;

    const curveMap = new Map<string, T.CatmullRomCurve3[]>();

    if (meridianSurfaceData?.paths) {
      for (const path of meridianSurfaceData.paths) {
        const meridian = meridians.find((m) => m.id === path.id);
        if (!meridian || !path.vertices) continue;

        const line = new T.LineSegments(
          new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(path.vertices, 3)),
          new T.LineBasicMaterial({ color: meridian.color, transparent: true, opacity: 0.45, linewidth: 3 })
        );
        line.userData.meridian = path.id;
        meridianRoot.add(line);

        // 重建有序折线供动点流使用
        const pts = toPolyline(path.vertices);
        if (pts.length >= 2) {
          const curve = new T.CatmullRomCurve3(pts, false, "catmullrom", 0.2);
          const list = curveMap.get(path.id) ?? [];
          list.push(curve);
          curveMap.set(path.id, list);
        }
      }
    }
    curveMapRef.current = curveMap;

    // ---- 可见性 / 配色 ----
    const tmpV = new T.Vector3();

    const applyPointState = () => {
      const s = stateRef.current;
      const camPos = camera.position;

      for (const dot of markers) {
        const code = dot.userData.point as string;
        const mid = dot.userData.meridianId as string;
        const isSelected = s.highlightedPoints.includes(code);
        const isFocusedMeridian = !!s.highlightedMeridian && s.highlightedMeridian === mid;
        // 独显：聚焦时其他经的穴位直接不显示（也不可点）
        const hiddenBySolo = !!s.highlightedMeridian && s.soloMeridian && !isFocusedMeridian;

        let facing = true;
        // 聚焦整条经时不剔除背面（要看完整走向）
        if (s.facingOnly && !s.highlightedMeridian) {
          const n = dot.userData.normal as T.Vector3 | undefined;
          if (n) {
            tmpV.copy(camPos).sub(dot.position).normalize();
            facing = n.dot(tmpV) > 0.12;
          }
        }

        dot.visible = s.showPoints && !hiddenBySolo && (facing || isSelected);

        const mat = dot.material as T.MeshStandardMaterial;
        if (isSelected) {
          mat.color.set("#e9ae58");
          mat.emissive.set("#b17830");
          mat.emissiveIntensity = 0.5;
        } else if (isFocusedMeridian) {
          const m = meridians.find((mm) => mm.id === mid);
          mat.color.set(m?.color ?? "#4e958b");
          mat.emissive.set("#24463e");
          mat.emissiveIntensity = 0.25;
        } else {
          mat.color.set("#4e958b");
          mat.emissive.set("#24463e");
          mat.emissiveIntensity = 0.2;
        }
        mat.opacity = 1;
        mat.roughness = 0.3;
        dot.scale.setScalar(isSelected ? 1.4 : 1);
      }

      // 标签：只在成员变化时重建（sprite 跟随世界坐标，无需每帧重建）
      const wanted: string[] = [];
      for (const dot of markers) {
        const code = dot.userData.point as string;
        if (dot.visible && code && s.highlightedPoints.includes(code)) wanted.push(code);
      }
      const sig = wanted.join(",");
      if (sig !== labelSigRef.current && labelGroup) {
        labelSigRef.current = sig;
        disposeSpriteGroup(labelGroup);
        if (s.showPoints) {
          for (const dot of markers) {
            const code = dot.userData.point as string;
            const name = dot.userData.name as string;
            if (!name || !wanted.includes(code)) continue;
            const sprite = makeLabelSprite(name);
            sprite.position.copy(dot.position);
            sprite.position.y += 0.07;
            labelGroup.add(sprite);
          }
        }
      }
    };

    const applyLineState = () => {
      const s = stateRef.current;
      const meridianRootNow = meridianRootRef.current;
      if (!meridianRootNow) return;
      meridianRootNow.visible = s.showMeridians;
      for (const line of meridianRootNow.children as unknown as T.LineSegments[]) {
        const id = line.userData.meridian as string;
        line.visible = s.showMeridians;
        if (line.material instanceof T.LineBasicMaterial) {
          if (s.highlightedMeridian) {
            line.material.opacity = id === s.highlightedMeridian ? 1.0 : (s.soloMeridian ? 0.06 : 0.28);
          } else {
            line.material.opacity = 0.45;
          }
        }
      }
    };

    applyRef.current = applyPointState;
    applyLinesRef.current = applyLineState;
    applyPointState();
    applyLineState();

    // ---- 射线拾取（皮肤/骨骼参与遮挡）----
    const raycaster = new T.Raycaster();
    const pointer = new T.Vector2();
    let downX = 0, downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      if (dx * dx + dy * dy > 36) return; // 超过 6px 视为拖拽

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(pointer, camera);

      const candidates: T.Object3D[] = markers.filter((m) => m.visible);
      const skin = scene.getObjectByName("body-skin");
      const bone = scene.getObjectByName("body-bone");
      if (skin) candidates.push(skin);
      if (bone) candidates.push(bone);

      const hits = raycaster.intersectObjects(candidates, false);
      const first = hits[0];
      if (first && typeof first.object.userData.point === "string") {
        onPointClick?.(first.object.userData.point, first.object.userData.side as 1 | -1);
      } else {
        // 先撞到身体 → 视为点到空白，而不是点到背面的穴位
        onEmptyClick?.();
      }
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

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
        flowTRef.current = (flowTRef.current + dt * 0.18) % 1;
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
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      markers.forEach((m) => { (m.material as T.Material).dispose(); });
      sphere.dispose();
      normalMat.dispose();
      meridianMats.forEach((m) => m.dispose());
      meridianRoot.children.forEach((o) => {
        const l = o as T.LineSegments;
        l.geometry.dispose();
        (l.material as T.Material).dispose();
      });
      disposeSpriteGroup(labelGroup);
      curveMapRef.current = new Map();
      applyRef.current = null;
      applyLinesRef.current = null;
      labelSigRef.current = "";
      scene.remove(root);
    };
  }, [scene, camera, renderer, points, meridians, meridianSurfaceData, onPointClick, onEmptyClick]);

  // ---- 状态变化 → 立即重算并补画 ----
  // 依赖里带上 points / meridianSurfaceData：构建 effect 要等场景与数据就绪，
  // 少了它们，首帧（scene 还是 null）算完就再也不会重算。
  useEffect(() => {
    applyRef.current?.();
    applyLinesRef.current?.();
    invalidate();
  }, [highlightedPoints, highlightedMeridian, showPoints, showMeridians, facingOnly, soloMeridian, meridians, points, meridianSurfaceData]);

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

    // 清空旧流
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
      // 动点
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

  return { rootRef, markersRef };
}
