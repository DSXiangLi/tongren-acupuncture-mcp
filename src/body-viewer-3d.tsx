/**
 * body-viewer-3d.tsx — 3D 人体渲染组件（简化版）
 * - 使用简化模型（骨骼+皮肤，31万三角形，7.6MB）
 * - 单文件加载（非分块）
 * - dirty-flag 渲染（只在变化时渲染）
 * - 默认只显示皮肤，点击可切换骨骼
 */
import { useEffect, useRef } from "react";
import { ACESFilmicToneMapping, BufferAttribute, BufferGeometry, CircleGeometry, DirectionalLight, DoubleSide, Group, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, SRGBColorSpace, Scene, Vector3, WebGLRenderer } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { SYSTEMS, type SystemId } from "./anatomy.ts";

export interface BodyViewer3DProps {
  /** Atlas 索引（atlas-simple.json 内容），由父组件经 MCP 工具获取 */
  atlas: any | null;
  /** body 二进制数据（ArrayBuffer），由父组件经 MCP 工具分块获取后拼接 */
  bodyData: ArrayBuffer | null;
  onReady?: () => void;
  onError?: (msg: string) => void;
  onProgress?: (percent: number) => void;
  sceneRef?: React.MutableRefObject<Scene | null>;
  cameraRef?: React.MutableRefObject<PerspectiveCamera | null>;
  rendererRef?: React.MutableRefObject<WebGLRenderer | null>;
  showSkeleton: boolean;
  /** 按需加载的骨骼模型（皮肤先加载；点「骨骼」时才传进来） */
  skeleton?: { atlas: any; data: ArrayBuffer } | null;
  /** External control commands */
  controlCmd?: {
    action: "zoomIn" | "zoomOut" | "reset" | "rotateLeft" | "rotateRight" | "focus" | "view" | "frame";
    nonce: number;
    target?: [number, number, number];
    /** action === "view" / "frame" 时生效：正/背/左/右 四机位 */
    view?: "front" | "back" | "left" | "right";
    /** action === "frame" 时生效：相机到目标点的距离（由区域包围盒算出） */
    distance?: number;
  } | null;
  /**
   * 按需重绘入口：覆盖层（穴位可见性、经络动点流）改了 Three 对象后，
   * 调用 invalidateRef.current?.() 让渲染循环补画一帧。
   * 当前渲染是 dirty-flag，不主动置脏的话改动要等下一次拖拽才会显示。
   */
  invalidateRef?: React.MutableRefObject<(() => void) | null>;
  /** WebGL 上下文丢失/恢复回调（宿主切走时 GPU 可能被回收） */
  onContextChange?: (lost: boolean) => void;
}

const SYSTEM_COLORS: Record<string, number> = {
  skeletal: 0xe2d9ba,
  integumentary: 0xcda78e,
};

export default function BodyViewer3D({
  atlas,
  bodyData,
  onReady,
  onError,
  onProgress,
  sceneRef,
  cameraRef,
  rendererRef,
  showSkeleton,
  skeleton,
  controlCmd,
  invalidateRef,
  onContextChange,
}: BodyViewer3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRefLocal = useRef<PerspectiveCamera | null>(null);
  const dirtyRef = useRef(true);
  const skinMeshRef = useRef<Mesh | null>(null);
  const boneMeshRef = useRef<Mesh | null>(null);
  const skinMatRef = useRef<MeshStandardMaterial | null>(null);
  const boneMatRef = useRef<MeshStandardMaterial | null>(null);
  const meshGroupRef = useRef<Group | null>(null);
  const builtRef = useRef(false);
  const builtBoneRef = useRef(false);
  const showSkeletonRef = useRef(showSkeleton);
  showSkeletonRef.current = showSkeleton;

  // React to showSkeleton changes
  useEffect(() => {
    const skin = skinMeshRef.current;
    const bone = boneMeshRef.current;
    const mat = skinMatRef.current;
    if (!skin || !mat) return;

    if (showSkeleton) {
      mat.transparent = true;
      mat.opacity = 0.15;
      mat.depthWrite = false;
      skin.visible = true;
    } else {
      mat.transparent = false;
      mat.opacity = 1;
      mat.depthWrite = true;
      skin.visible = true;
    }
    mat.needsUpdate = true;
    // 骨骼只在骨骼模式渲染：默认皮肤不透明时画 29 万三角形完全被挡住，
    // 是卡顿与点击射线慢的最大来源（骨骼 290k tris / 皮肤 20k tris）。
    if (bone) bone.visible = showSkeleton;
    dirtyRef.current = true;
  }, [showSkeleton]);

  // Handle external control commands
  useEffect(() => {
    if (!controlCmd || !controlsRef.current || !cameraRefLocal.current) return;
    const controls = controlsRef.current;
    const camera = cameraRefLocal.current;
    const target = controls.target.clone();
    const offset = camera.position.clone().sub(target);
    const distance = offset.length();

    switch (controlCmd.action) {
      case "zoomIn":
        offset.multiplyScalar(0.7);
        camera.position.copy(target).add(offset);
        break;
      case "zoomOut":
        offset.multiplyScalar(1.4);
        camera.position.copy(target).add(offset);
        break;
      case "reset":
        camera.position.set(0, 1.0, 2.2);
        controls.target.set(0, 0.95, 0);
        break;
      case "rotateLeft": {
        const angle = -0.3;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const x = offset.x * cos - offset.z * sin;
        const z = offset.x * sin + offset.z * cos;
        camera.position.copy(target).add(new Vector3(x, offset.y, z));
        break;
      }
      case "rotateRight": {
        const angle = 0.3;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        const x = offset.x * cos - offset.z * sin;
        const z = offset.x * sin + offset.z * cos;
        camera.position.copy(target).add(new Vector3(x, offset.y, z));
        break;
      }
      case "focus": {
        if (!controlCmd.target) break;
        const t = new Vector3(controlCmd.target[0], controlCmd.target[1], controlCmd.target[2]);
        // 保持当前观察方向，把目标点移到穴位并拉近
        const dir = camera.position.clone().sub(controls.target).normalize();
        controls.target.copy(t);
        camera.position.copy(t).add(dir.multiplyScalar(0.6));
        break;
      }
      case "view": {
        // 四机位：保持距离与高度，把相机放到目标方位
        const dirs: Record<string, [number, number, number]> = {
          front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0],
        };
        const d = dirs[controlCmd.view ?? "front"];
        if (!d) break;
        const t = controls.target;
        // 刚从穴位 focus 过来时距离只有 0.6，只换方向会像「按了没反应」
        const dist = Math.max(distance, 1.6);
        camera.position.set(t.x + d[0] * dist, t.y + d[1] * dist, t.z + d[2] * dist);
        break;
      }
      case "frame": {
        // 区域取景：目标点 + 方位 + 距离一次到位。
        // 只做「隐藏其它穴位」而不动相机会出现「选了腰骶，屏幕上只剩两个点」——
        // 因为背面穴被朝向剔除挡掉了（这是用户报「区域没反应」的真实原因之一）。
        if (!controlCmd.target) break;
        const t = new Vector3(controlCmd.target[0], controlCmd.target[1], controlCmd.target[2]);
        const dirs: Record<string, [number, number, number]> = {
          front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0],
        };
        const d = dirs[controlCmd.view ?? "front"] ?? [0, 0, 1];
        const dist = controlCmd.distance ?? Math.max(distance, 1.2);
        controls.target.copy(t);
        camera.position.set(t.x + d[0] * dist, t.y + d[1] * dist + dist * 0.06, t.z + d[2] * dist);
        break;
      }
    }
    controls.update();
    dirtyRef.current = true;
  }, [controlCmd]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let disposed = false;
    let frame = 0;

    // --- Renderer ---
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      onError?.("无法启动 3D 视图，请使用支持 WebGL 的浏览器。");
      return;
    }
    // 上限 1.25：高 DPI 屏上 1.5 的像素量是 1.0 的 2.25 倍，收益肉眼有限
    const MAX_DPR = Math.min(devicePixelRatio || 1, 1.25);
    const MOVE_DPR = Math.min(devicePixelRatio || 1, 1);
    renderer.setPixelRatio(MAX_DPR);
    renderer.setClearColor("#1a1a2e");
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    el.appendChild(renderer.domElement);

    // --- Scene & Camera ---
    const scene = new Scene();
    const camera = new PerspectiveCamera(45, 1, 0.005, 100);
    camera.position.set(0, 1.0, 2.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controlsRef.current = controls;
    cameraRefLocal.current = camera;
    controls.target.set(0, 0.95, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.085;
    controls.minDistance = 0.3;
    controls.maxDistance = 10;
    controls.maxPolarAngle = Math.PI * 0.96;
    controls.addEventListener("change", () => { dirtyRef.current = true; });

    // --- Lighting ---
    // 不再启动时现场烘 RoomEnvironment（PMREM）：省一次启动卡顿与一张环境贴图；
    // 皮肤是 roughness 0.7 / metalness 0，直接用三盏灯足够。
    scene.add(new HemisphereLight(0xffffff, 0xa7acb2, 1.2));
    const keyLight = new DirectionalLight(0xfffaf4, 2.3);
    keyLight.position.set(-2, 4, 3);
    scene.add(keyLight);
    const rimLight = new DirectionalLight(0xe9f0ff, 1.8);
    rimLight.position.set(2, 2, -3);
    scene.add(rimLight);

    // --- Ground ---
    const ground = new Mesh(
      new CircleGeometry(30, 64),
      new MeshStandardMaterial({ color: 0x2a2a3e, roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.019;
    scene.add(ground);

    // --- Materials ---
    const skinMaterial = new MeshStandardMaterial({
      color: 0xcda78e, roughness: 0.7, metalness: 0, side: DoubleSide,
    });
    const boneMaterial = new MeshStandardMaterial({
      color: 0xe2d9ba, roughness: 0.53, metalness: 0.08, side: DoubleSide,
    });
    skinMatRef.current = skinMaterial;
    boneMatRef.current = boneMaterial;

    const meshGroup = new Group();
    scene.add(meshGroup);
    meshGroupRef.current = meshGroup;

    // --- Load model from props (atlas + bodyData) ---
    // 模型数据由父组件经 MCP 工具分块获取，此处不再 fetch。

    // --- Resize / 交互期动态分辨率 ---
    // 拖动/缩放时把 pixelRatio 降到 1.0，松手 150ms 后恢复 1.25：
    // 运动中的清晰度感知低，像素量却差 56%，这是「拖起来丝滑」最便宜的一档。
    let interacting = false;
    let idleTimer = 0;
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (w === 0 || h === 0) return;
      renderer.setPixelRatio(interacting ? MOVE_DPR : MAX_DPR);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      dirtyRef.current = true;
    };
    const onControlStart = () => {
      interacting = true;
      if (idleTimer) window.clearTimeout(idleTimer);
      resize();
    };
    const onControlEnd = () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => { interacting = false; resize(); }, 150);
    };
    controls.addEventListener("start", onControlStart);
    controls.addEventListener("end", onControlEnd);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    // --- Animation loop (dirty-flag only) ---
    // WebGL 上下文可能被宿主/浏览器回收（切 session、内存压力）。
    // three 自己会处理 lost/restored，但本项目是 dirty-flag 渲染：
    // 恢复后没有置脏就永远不重绘，画面会停在空白，直到用户拖一下。
    const gpu: any = { lost: false, frames: 0, dpr: renderer.getPixelRatio(), maxDpr: MAX_DPR, moveDpr: MOVE_DPR, lastRenderMs: 0, renderMsEma: 0, triangles: 0, calls: 0 };
    (window as any).__gpu = gpu;
    let forceFrames = 0;

    const onContextLost = (e: Event) => {
      e.preventDefault(); // 允许后续 restored
      gpu.lost = true;
      onContextChange?.(true);
    };
    const onContextRestored = () => {
      gpu.lost = false;
      forceFrames = 3;      // 连续补画几帧，等纹理重新上传
      dirtyRef.current = true;
      onContextChange?.(false);
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);

    const animate = () => {
      if (disposed) return;
      frame = requestAnimationFrame(animate);
      if (forceFrames > 0) { forceFrames--; dirtyRef.current = true; }
      if (controls.update() || dirtyRef.current) {
        const t0 = performance.now();
        renderer.render(scene, camera);
        const ms = performance.now() - t0;
        gpu.frames++;
        gpu.lastRenderMs = +ms.toFixed(2);
        gpu.renderMsEma = gpu.renderMsEma ? +(gpu.renderMsEma * 0.8 + ms * 0.2).toFixed(2) : +ms.toFixed(2);
        gpu.triangles = renderer.info.render.triangles;
        gpu.calls = renderer.info.render.calls;
        gpu.dpr = renderer.getPixelRatio();
        dirtyRef.current = false;
      }
    };
    animate();

    // --- Expose refs ---
    if (sceneRef) sceneRef.current = scene;
    if (cameraRef) cameraRef.current = camera;
    if (rendererRef) rendererRef.current = renderer;
    if (invalidateRef) invalidateRef.current = () => { dirtyRef.current = true; };

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.removeEventListener("start", onControlStart);
      controls.removeEventListener("end", onControlEnd);
      if (idleTimer) window.clearTimeout(idleTimer);
      controls.dispose();
      if (invalidateRef) invalidateRef.current = null;
      meshGroup.traverse((o) => {
        if (o instanceof Mesh) { o.geometry.dispose(); }
      });
      skinMaterial.dispose();
      boneMaterial.dispose();
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      delete (window as any).__gpu;
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  // 骨骼按需构建：skeleton 数据到达后才建 body-bone，避免默认渲染 290k 三角形
  useEffect(() => {
    if (builtBoneRef.current || !skeleton?.atlas || !skeleton.data) return;
    const meshGroup = meshGroupRef.current;
    const boneMaterial = boneMatRef.current;
    if (!meshGroup || !boneMaterial) return;
    try {
      const buffer = skeleton.data;
      const geoms: BufferGeometry[] = [];
      for (const p of skeleton.atlas.parts ?? []) {
        if (p.system !== "skeletal") continue;
        const g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(new Float32Array(buffer, p.positions, p.vertexCount * 3), 3));
        g.setAttribute("normal", new BufferAttribute(new Int16Array(buffer, p.normals, p.vertexCount * 3), 3, true));
        g.setIndex(new BufferAttribute(new Uint32Array(buffer, p.indices, p.indexCount), 1));
        g.computeBoundingSphere();
        geoms.push(g);
      }
      if (!geoms.length) return;
      const merged = mergeGeometries(geoms, false);
      if (!merged) return;
      const mesh = new Mesh(merged, boneMaterial);
      mesh.name = "body-bone";
      mesh.visible = showSkeletonRef.current;
      mesh.frustumCulled = false;
      meshGroup.add(mesh);
      boneMeshRef.current = mesh;
      builtBoneRef.current = true;
      dirtyRef.current = true;
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "Failed to build skeleton");
    }
  }, [skeleton]);

  // Build geometries when atlas + bodyData become available (via MCP tools)
  useEffect(() => {
    if (builtRef.current || !atlas || !bodyData) return;
    const meshGroup = meshGroupRef.current;
    const skinMaterial = skinMatRef.current;
    const boneMaterial = boneMatRef.current;
    if (!meshGroup || !skinMaterial || !boneMaterial) return;

    try {
      const buffer = bodyData;

      // Build geometries per system
      const systemGroups = new Map<string, BufferGeometry[]>();
      for (const p of atlas.parts) {
        const g = new BufferGeometry();
        g.setAttribute("position", new BufferAttribute(new Float32Array(buffer, p.positions, p.vertexCount * 3), 3));
        g.setAttribute("normal", new BufferAttribute(new Int16Array(buffer, p.normals, p.vertexCount * 3), 3, true));
        g.setIndex(new BufferAttribute(new Uint32Array(buffer, p.indices, p.indexCount), 1));
        g.computeBoundingSphere();
        const list = systemGroups.get(p.system) ?? [];
        list.push(g);
        systemGroups.set(p.system, list);
      }

      // Merge and create meshes
      for (const [system, geoms] of systemGroups) {
        const merged = mergeGeometries(geoms, false);
        if (!merged) continue;
        const mat = system === "skeletal" ? boneMaterial : skinMaterial;
        const mesh = new Mesh(merged, mat);
        // 命名供覆盖层取用：射线拾取时作为遮挡物（否则能隔着身体点中背面穴位）
        mesh.name = system === "skeletal" ? "body-bone" : "body-skin";
        mesh.visible = system === "skeletal" ? showSkeletonRef.current : true;
        mesh.frustumCulled = false;
        meshGroup.add(mesh);
        if (system === "skeletal") { boneMeshRef.current = mesh; }
        else { skinMeshRef.current = mesh; }
      }

      builtRef.current = true;
      dirtyRef.current = true;
      onReady?.();
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "Failed to build 3D model");
    }
  }, [atlas, bodyData]);

  return <div ref={hostRef} style={{ width: "100%", height: "100%" }} />;
}
