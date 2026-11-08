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
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as T from "three";
import BodyViewer3D from "./body-viewer-3d.tsx";
import { useTeachingOverlay, type PointData, type MeridianData } from "./teaching-overlay.tsx";
import { CalloutLayer } from "./callout-layer.tsx";
import type { PointCalloutData } from "./point-callout.tsx";
import { BottomBar, type ToolId } from "./bottom-bar.tsx";
import { DialogFloat } from "./dialog-float.tsx";
import { LinkageEngine, type LinkageCallbacks } from "./linkage-engine.ts";
import { BookDrawer } from "./book-drawer.tsx";

const MERIDIAN_DATA: MeridianData[] = [
  { id: "LU", name: "手太阴肺经", color: "#65d9eb" },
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

function TcmApp() {
  const [callouts, setCallouts] = useState<PointCalloutData[]>([]);
  const [highlightedPoints, setHighlightedPoints] = useState<string[]>([]);
  const [highlightedMeridian, setHighlightedMeridian] = useState<string | null>(null);
  const [showPoints, setShowPoints] = useState(true);
  const [showMeridians, setShowMeridians] = useState(true);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [dialogVisible, setDialogVisible] = useState(false);
  const [bookOpen, setBookOpen] = useState(false);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [points, setPoints] = useState<PointData[]>([]);
  const [meridianSurface, setMeridianSurface] = useState<any>(null);
  const [bookContent, setBookContent] = useState("");
  const [bookAnchor, setBookAnchor] = useState<string | null>(null);
  const [pointNames, setPointNames] = useState<[string, string][]>([]);
  const [controlCmd, setControlCmd] = useState<{ action: "zoomIn" | "zoomOut" | "reset" | "rotateLeft" | "rotateRight"; nonce: number } | null>(null);

  const sendControl = (action: "zoomIn" | "zoomOut" | "reset" | "rotateLeft" | "rotateRight") => {
    setControlCmd({ action, nonce: Date.now() });
  };

  const linkageRef = useRef<LinkageEngine | null>(null);
  const sceneRef = useRef<T.Scene | null>(null);
  const cameraRef = useRef<T.PerspectiveCamera | null>(null);
  const rendererRef = useRef<T.WebGLRenderer | null>(null);

  const SERVER_ORIGIN = (typeof window !== "undefined" && (window as any).__MCP_SERVER_ORIGIN__) || "";
  const modelsDir = SERVER_ORIGIN ? `${SERVER_ORIGIN}/data/models` : "data/models";

  const callbacks: LinkageCallbacks = {
    highlightPoint: (code) => setHighlightedPoints([code]),
    highlightPoints: (codes) => setHighlightedPoints(codes),
    highlightMeridian: (id) => setHighlightedMeridian(id),
    focusCamera: () => {},
    showCallout: (data) => {
      setCallouts((prev) => {
        const existing = prev.find((c) => c.code === data.code);
        if (existing) return prev.map((c) => c.code === data.code ? { ...c, ...data } as PointCalloutData : c);
        return [...prev, {
          code: data.code, name: data.name || "", meridianId: data.meridianId || "",
          meridianName: MERIDIAN_NAMES[data.meridianId || ""] || data.meridianName || "",
          categories: data.categories || [], keyIndications: data.keyIndications || "",
          location: data.location || "", position: data.position || [0, 0, 0],
          mode: data.mode || "compact", activeTab: data.activeTab || "basic",
          screenX: 0, screenY: 0, anchorX: 0, anchorY: 0, visible: true, opacity: 1,
        }];
      });
    },
    closeCallout: (code) => setCallouts((prev) => prev.filter((c) => c.code !== code)),
    setCalloutMode: (code, mode) => setCallouts((prev) => prev.map((c) => c.code === code ? { ...c, mode } : c)),
    setCalloutTab: (code, tab) => setCallouts((prev) => prev.map((c) => c.code === code ? { ...c, activeTab: tab } : c)),
    openBookDrawer: (data) => { setBookOpen(true); if (data?.anchor) setBookAnchor(data.anchor); },
    scrollBookToPoint: (code) => setBookAnchor(code),
    scrollBookToMeridian: (id) => setBookAnchor(`meridian-${id}`),
    isBookOpen: () => bookOpen,
    traceMeridian: (id) => setHighlightedMeridian(id),
    writeAnalysisCards: (cards) => {
      if (cards.length > 0 && callouts[0])
        setCallouts((prev) => prev.map((c, i) => i === 0 ? { ...c, aiContent: cards[0], activeTab: "ai" as const } : c));
    },
  };

  const { app, error } = useApp({
    appInfo: { name: "TCM Acupuncture App", version: "2.0.0" },
    capabilities: {},
    onAppCreated: (app: App) => {
      app.ontoolinput = async (input: any) => {
        const name = input.toolCall?.name ?? input.name ?? input.toolName;
        const args = (input.toolCall?.arguments ?? input.arguments ?? {}) as Record<string, any>;
        const linkage = linkageRef.current;
        if (!linkage) return;
        switch (name) {
          case "highlight_points": linkage.dispatch({ type: "points_selected", codes: args.codes || [], source: "ai" }); break;
          case "trace_meridian": linkage.dispatch({ type: "meridian_selected", id: args.meridian_id, source: "ai" }); break;
          case "query_point": linkage.dispatch({ type: "point_selected", code: args.code, source: "ai" }); break;
          case "query_by_meridian": linkage.dispatch({ type: "meridian_selected", id: args.meridian_id, source: "ai" }); break;
          case "open_acupuncture_app": if (args.initial_points) linkage.dispatch({ type: "points_selected", codes: args.initial_points, source: "ai" }); break;
          case "write_analysis_cards": callbacks.writeAnalysisCards(args.cards || []); break;
          case "open_book": callbacks.openBookDrawer(args); break;
        }
      };
      app.ontoolresult = async () => {};
      app.onerror = console.error;
    },
  });

  useEffect(() => { linkageRef.current = new LinkageEngine(app, callbacks); }, [app, bookOpen]);

  // Load data
  useEffect(() => {
    if (!app) return;
    // Load points via callServerTool
    app.callServerTool({ name: "load_all_points", arguments: {} })
      .then((r: any) => {
        const sc = r?.structuredContent;
        if (sc?.points) {
          setPoints(sc.points.map((p: any) => ({
            code: p.code, name: p.name, meridianId: p.meridianId,
            position: p.position, normal: p.normal, midline: p.midline,
          })));
          setPointNames(sc.points.map((p: any) => [p.code, p.name]));
        }
      }).catch(() => {});
    // Load meridian surface
    app.callServerTool({ name: "load_meridian_surface", arguments: {} })
      .then(() => fetch(`${modelsDir}/meridian-surface.json`).then((r) => r.json()).then(setMeridianSurface).catch(() => {}))
      .catch(() => {});
  }, [app]);

  // Load book content
  useEffect(() => {
    if (!bookOpen || !app) return;
    app.callServerTool({ name: "load_book_markdown", arguments: { path: "zhenjiu_dajeng/vol6.md" } })
      .then((r: any) => { setBookContent(r?.structuredContent?.content || "# 古籍\n\n加载失败"); })
      .catch(() => fetch(`${SERVER_ORIGIN}/wiki/sources/zhenjiu_dajeng/vol6.md`).then((r) => r.text()).then(setBookContent).catch(() => setBookContent("# 古籍\n\n加载失败")));
  }, [bookOpen, app]);

  // Teaching overlay
  useTeachingOverlay({
    scene: sceneRef.current!, camera: cameraRef.current!, renderer: rendererRef.current!,
    points, meridians: MERIDIAN_DATA, meridianSurfaceData: meridianSurface,
    highlightedPoints, highlightedMeridian, showPoints, showMeridians,
    onPointClick: (code) => linkageRef.current?.dispatch({ type: "point_selected", code, source: "3d" }),
  });

  if (error) return <div style={{ padding: 20, color: "#ff6b6b" }}>错误: {error.message}</div>;
  if (!app) return <div style={{ color: "#65d9eb", padding: 20 }}>Connecting...</div>;

  const selectedType = callouts.length > 0 ? "point" : highlightedMeridian ? "meridian" : "none";

  return (
    <div style={{ width: "100vw", height: "100vh", background: "#1a1a2e", position: "relative" }}>
      <BodyViewer3D
        modelsDir={modelsDir}
        onProgress={setLoadingProgress}
        onReady={() => setLoadingProgress(100)}
        onError={(msg) => console.error(msg)}
        sceneRef={sceneRef} cameraRef={cameraRef} rendererRef={rendererRef}
        showSkeleton={showSkeleton}
        controlCmd={controlCmd}
      />

      <CalloutLayer
        callouts={callouts}
        camera={cameraRef.current}
        canvasWidth={window.innerWidth}
        canvasHeight={window.innerHeight}
        onDetail={(code) => callbacks.setCalloutMode(code, "expanded")}
        onClose={(code) => callbacks.closeCallout(code)}
        onClassic={(code) => linkageRef.current?.dispatch({ type: "book_requested", pointCode: code })}
        onTabChange={(code, tab) => callbacks.setCalloutTab(code, tab)}
      />

      {loadingProgress < 100 && (
        <div style={{ position: "absolute", top: 10, left: 10, padding: "8px 16px", background: "rgba(0,0,0,0.7)", color: "#65d9eb", borderRadius: 4, fontSize: 14 }}>
          加载中... {loadingProgress}%
        </div>
      )}

      <BottomBar
        tool={"none" as ToolId}
        onToolChange={() => {}}
        selectedType={selectedType as "point" | "meridian" | "none"}
        onDetail={() => callouts[0] && callbacks.setCalloutMode(callouts[0].code, "expanded")}
        onTrace={() => highlightedMeridian && linkageRef.current?.dispatch({ type: "meridian_selected", id: highlightedMeridian, source: "card" })}
        onQuiz={() => {}}
        onLibrary={() => linkageRef.current?.dispatch({ type: "book_requested" })}
        onAsk={() => setDialogVisible(true)}
        showPoints={showPoints}
        showMeridians={showMeridians}
        onTogglePoints={() => setShowPoints(!showPoints)}
        onToggleMeridians={() => setShowMeridians(!showMeridians)}
      />

      {/* 骨骼切换按钮 */}
      <button
        onClick={() => setShowSkeleton(!showSkeleton)}
        style={{
          position: "absolute", top: 10, right: 10,
          padding: "6px 14px", border: "1px solid rgba(101,217,235,0.3)",
          borderRadius: 6, background: showSkeleton ? "rgba(101,217,235,0.2)" : "rgba(30,30,46,0.9)",
          color: showSkeleton ? "#65d9eb" : "#aaa", cursor: "pointer", fontSize: 13,
          backdropFilter: "blur(8px)",
        }}
      >
        {showSkeleton ? "🦴 骨骼模式" : "皮肤模式"}
      </button>

      {/* 左下角视角控制按钮 */}
      <div style={{
        position: "absolute", bottom: 60, left: 12,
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

      <DialogFloat app={app} visible={dialogVisible} onClose={() => setDialogVisible(false)} />

      <BookDrawer
        visible={bookOpen} app={app} content={bookContent} classicId="zhenjiu_dajeng"
        anchor={bookAnchor} highlightTerms={[]} pointNames={pointNames}
        meridianNames={MERIDIAN_DATA.map((m) => [m.id, m.name])}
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
