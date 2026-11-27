/**
 * demo.tsx — 对话演示宿主（两栏）
 *
 * 左：AI 对话（可看到「AI 调了哪个工具、传了什么参数」）
 * 右：MCP App 面板 —— **在 open_acupuncture_app 被调用的那一刻才挂载**
 *
 * 为什么需要它：`index.tsx` 是单 App 渲染器，进页面就自动调 open_acupuncture_app，
 * 没有对话、没有工具调用过程，产品最核心的「提问 → AI 调工具 → 3D 亮起」因此
 * 从未被拍下来过。
 *
 * 数据来源分两层，README 必须照实写：
 *   - 真实：工具调用走真 MCP 协议，穴位/古籍/配穴来自 data/tcm.db
 *   - 回放：AI 气泡的文字与「调哪个工具」来自 demo-script.ts（本机没有模型）
 */
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  connectToServer,
  callTool,
  initializeApp,
  loadSandboxProxy,
  newAppBridge,
  hasAppHtml,
  type ServerInfo,
  type ToolCallInfo,
} from "./implementation";
import type { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { pickTurn } from "./demo-script";

// ---------------------------------------------------------------- 视觉
const C = {
  ink: "#1F2328",
  sub: "#6B7280",
  line: "#E7E5E4",
  paper: "#FBFAF8",
  card: "#FFFFFF",
  accent: "#B4451F",
  accentSoft: "#FDF3EE",
  mono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
  sans: '"PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", system-ui, sans-serif',
};

type Bubble =
  | { id: number; role: "user"; text: string }
  | { id: number; role: "ai"; text: string; done: boolean }
  | { id: number; role: "tool"; name: string; args: Record<string, unknown>; note?: string; done: boolean; result?: string };

let seq = 0;
const nextId = () => ++seq;

// ---------------------------------------------------------------- 组件
function App() {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [appOn, setAppOn] = useState(false);
  const [status, setStatus] = useState("连接 MCP 服务端…");
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeWaiters = useRef<Array<(el: HTMLIFrameElement) => void>>([]);
  const serverRef = useRef<ServerInfo | null>(null);
  const bridgeRef = useRef<AppBridge | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const submitRef = useRef<(q?: string) => void>(() => {});
  const busyRef = useRef(false);

  const push = (b: Bubble) => setBubbles((prev) => [...prev, b]);
  const patch = (id: number, f: (b: Bubble) => Bubble) =>
    setBubbles((prev) => prev.map((b) => (b.id === id ? f(b) : b)));

  // 等 iframe 真正挂到 DOM 上（React 渲染是异步的）
  const waitIframe = useCallback(
    () =>
      new Promise<HTMLIFrameElement>((resolve) => {
        if (iframeRef.current) return resolve(iframeRef.current);
        iframeWaiters.current.push(resolve);
      }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const serverUrl: URL = await fetch("/api/servers")
          .then((r) => r.json())
          .then((a) => new URL(a[0]));
        const sandboxUrl: string | undefined = await fetch("/api/config")
          .then((r) => r.json())
          .then((c) => c.sandboxUrl)
          .catch(() => undefined);
        const info = await connectToServer(serverUrl);
        if (cancelled) return;
        serverRef.current = info;
        (info as any).__sandboxUrl = sandboxUrl;
        setStatus("");
        (window as any).__demo = {
          ready: true,
          mounted: () => !!bridgeRef.current,
          busy: () => busyRef.current,
          ask: (q: string) => submitRef.current(q),
        };
      } catch (e: any) {
        if (!cancelled) setStatus("连接失败：" + (e?.message ?? e));
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 自动滚到底
  useEffect(() => {
    const el = scrollerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [bubbles]);

  /** 挂载 App 面板：这是「AI 打开了 App」的可视化那一刻 */
  const mountApp = useCallback(async (info: ToolCallInfo) => {
    setAppOn(true);
    const iframe = await waitIframe();
    const resource = await info.appResourcePromise!;
    const sandboxUrl = (info.serverInfo as any).__sandboxUrl as string | undefined;
    await loadSandboxProxy(iframe, resource.csp, resource.permissions, sandboxUrl);
    const bridge = newAppBridge(info.serverInfo, iframe, {
      onMessage: () => {},
    });
    bridgeRef.current = bridge;
    await initializeApp(iframe, bridge, info as Required<ToolCallInfo>);
  }, [waitIframe]);

  /** App 未打开时先打开它 —— 真 agent 也会这么做，不是脚本作弊 */
  const ensureApp = useCallback(async (codes?: string[]) => {
    if (bridgeRef.current) return;
    const info = callTool(serverRef.current!, "open_acupuncture_app", {
      initial_view: "front",
      ...(codes?.length ? { initial_points: codes } : {}),
    });
    if (!hasAppHtml(info)) throw new Error("open_acupuncture_app 没有 UI 资源");
    await mountApp(info);
    await info.resultPromise;
  }, [mountApp]);

  /** 把一次工具调用按协议推给已挂载的 App：toolInfo → tool-input → 等结果 → tool-result */
  const sendToApp = useCallback(async (info: ToolCallInfo, args: Record<string, unknown>) => {
    const bridge = bridgeRef.current!;
    bridge.setHostContext({ toolInfo: { tool: info.tool } } as any);
    await bridge.sendToolInput({ arguments: args });
    const r: any = await info.resultPromise;
    await bridge.sendToolResult({
      content: r?.content,
      structuredContent: r?.structuredContent,
      _meta: r?._meta,
    } as any);
    return summarise(r);
  }, []);

  /** 跑一步工具调用：首次带 UI 资源的调用负责挂载 App，之后都走 tool-input/tool-result 通知 */
  const runTool = useCallback(
    async (name: string, args: Record<string, unknown>) => {
      const info = callTool(serverRef.current!, name, args);
      // 1) 这个调用本身带 UI 资源 → 就是「打开 App」那一次
      if (!bridgeRef.current && hasAppHtml(info)) {
        await mountApp(info);
        return summarise(await info.resultPromise);
      }
      // 2) App 还没开（用户直接问「胃病取什么穴」）→ 先打开再把这个调用发进去
      if (!bridgeRef.current) {
        const codes = (args.codes as string[]) ?? (args.code ? [args.code as string] : undefined);
        await ensureApp(codes);
      }
      return sendToApp(info, args);
    },
    [mountApp, ensureApp, sendToApp],
  );

  const submit = useCallback(
    async (raw?: string) => {
      const q = (raw ?? draft).trim();
      if (!q || busy || !serverRef.current) return;
      setDraft("");
      setBusy(true);
      push({ id: nextId(), role: "user", text: q });

      const turn = pickTurn(q);
      for (const step of turn.steps) {
        if (step.kind === "ai") {
          const id = nextId();
          push({ id, role: "ai", text: "", done: false });
          await stream(step.text, (t) => patch(id, (b) => ({ ...b, text: t } as Bubble)));
          patch(id, (b) => ({ ...b, done: true } as Bubble));
          await sleep(240);
          continue;
        }
        // tool
        const id = nextId();
        push({ id, role: "tool", name: step.name, args: step.args, note: step.note, done: false });
        await sleep(200);
        try {
          const summary = await runTool(step.name, step.args);
          patch(id, (b) => ({ ...b, done: true, result: summary } as Bubble));
        } catch (e: any) {
          patch(id, (b) => ({ ...b, done: true, result: "失败：" + (e?.message ?? e) } as Bubble));
        }
        await sleep(320);
      }
      setBusy(false);
    },
    [busy, draft, push, patch, runTool],
  );

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  useEffect(() => { busyRef.current = busy; }, [busy]);
  useEffect(() => { submitRef.current = (q?: string) => void submit(q); }, [submit]);

  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", fontFamily: C.sans, background: C.paper }}>
      {/* App 会被 host 的 onsizechange 写 inline height，这里用 !important 钉住满屏 */}
      <style>{`.mcp-app-frame{position:absolute;inset:0;width:100%!important;height:100%!important;border:0;display:block}`}</style>
      {/* ---------------- 左：对话 ---------------- */}
      <aside
        style={{
          width: 404, flex: "0 0 404px", display: "flex", flexDirection: "column",
          background: C.paper, borderRight: `1px solid ${C.line}`,
        }}
      >
        <header style={{ padding: "14px 18px 12px", borderBottom: `1px solid ${C.line}` }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: C.ink, letterSpacing: ".02em" }}>对话</div>
          <div style={{ marginTop: 3, fontSize: 11, color: C.sub, display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 6, height: 6, borderRadius: 3, background: status ? "#C9A227" : "#3F9142" }} />
            {status || "已连接 tcm-acupuncture"}
          </div>
        </header>

        <div ref={scrollerRef} style={{ flex: 1, overflowY: "auto", padding: "16px 16px 8px" }}>
          {bubbles.length === 0 && (
            <div style={{ color: C.sub, fontSize: 12, lineHeight: 1.7, padding: "4px 2px" }}>
              试试问：
              <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
                {["打开针灸模型，我想看看合谷在哪", "足三里为什么能治胃病？", "胃病取什么穴？"].map((s) => (
                  <button
                    key={s}
                    onClick={() => void submit(s)}
                    style={{
                      textAlign: "left", padding: "8px 10px", fontSize: 12.5, color: C.ink,
                      background: C.card, border: `1px solid ${C.line}`, borderRadius: 8, cursor: "pointer",
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {bubbles.map((b) =>
            b.role === "user" ? (
              <div key={b.id} style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                <div
                  style={{
                    maxWidth: "84%", padding: "9px 13px", fontSize: 13.5, lineHeight: 1.6,
                    color: C.ink, background: C.card, border: `1px solid ${C.line}`,
                    borderRadius: "12px 12px 3px 12px", boxShadow: "0 1px 1px rgba(0,0,0,.03)",
                  }}
                >
                  {b.text}
                </div>
              </div>
            ) : b.role === "ai" ? (
              <div key={b.id} style={{ marginBottom: 12, fontSize: 13.5, lineHeight: 1.75, color: C.ink }}>
                {b.text}
                {!b.done && <span style={{ opacity: 0.5 }}>▍</span>}
              </div>
            ) : (
              <div
                key={b.id}
                style={{
                  marginBottom: 14, padding: "8px 10px 9px", background: C.accentSoft,
                  borderLeft: `2px solid ${C.accent}`, borderRadius: "0 6px 6px 0",
                }}
              >
                <div style={{ fontFamily: C.mono, fontSize: 11.5, color: C.accent, fontWeight: 600 }}>
                  {b.done ? "●" : "○"} {b.name}
                </div>
                <div style={{ fontFamily: C.mono, fontSize: 10.5, color: "#7C5A46", marginTop: 3, wordBreak: "break-all" }}>
                  {JSON.stringify(b.args)}
                </div>
                {b.note && <div style={{ fontSize: 11, color: C.sub, marginTop: 4 }}>{b.note}</div>}
                {b.result && <div style={{ fontSize: 11, color: "#3F6B41", marginTop: 3 }}>{b.result}</div>}
              </div>
            ),
          )}
        </div>

        <div style={{ padding: "10px 14px 14px", borderTop: `1px solid ${C.line}` }}>
          <div
            style={{
              display: "flex", alignItems: "flex-end", gap: 8, padding: 8,
              background: C.card, border: `1px solid ${C.line}`, borderRadius: 10,
            }}
          >
            <textarea
              data-demo-input=""
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              rows={1}
              placeholder="问点什么…"
              style={{
                flex: 1, resize: "none", border: "none", outline: "none", background: "transparent",
                fontFamily: C.sans, fontSize: 13, lineHeight: 1.6, color: C.ink, maxHeight: 80,
              }}
            />
            <button
              data-demo-send=""
              onClick={() => void submit()}
              disabled={busy || !draft.trim()}
              style={{
                flex: "0 0 auto", padding: "6px 12px", fontSize: 12.5, borderRadius: 7, border: "none",
                background: busy || !draft.trim() ? "#E7E5E4" : C.accent,
                color: busy || !draft.trim() ? "#A8A29E" : "#fff", cursor: "pointer",
              }}
            >
              发送
            </button>
          </div>
          <div style={{ marginTop: 7, fontSize: 10.5, color: "#9CA3AF", lineHeight: 1.5 }}>
            演示宿主 · 台词与工具参数按预设会话回放，穴位与古籍内容来自真实 MCP 工具返回
          </div>
        </div>
      </aside>

      {/* ---------------- 右：App 面板 ---------------- */}
      <main style={{ position: "relative", flex: 1, minWidth: 0, background: "#12121F" }}>
        {!appOn && (
          <div
            style={{
              position: "absolute", inset: 0, display: "flex", flexDirection: "column",
              alignItems: "center", justifyContent: "center", gap: 10, color: "#6E6E85",
            }}
          >
            <div style={{ fontSize: 13 }}>向 AI 提一句，让它打开模型</div>
            <div style={{ fontSize: 11.5, color: "#4C4C61" }}>App 在 open_acupuncture_app 被调用时挂载到这里</div>
          </div>
        )}
        {appOn && (
          <iframe
            ref={(el) => {
              iframeRef.current = el;
              if (el) {
                const ws = iframeWaiters.current;
                iframeWaiters.current = [];
                ws.forEach((w) => w(el));
              }
            }}
            title="MCP App"
            className="mcp-app-frame"
            style={{ border: "none" }}
          />
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- 工具
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 逐字流式输出：AI 的气泡要有「在生成」的过程，否则一秒弹完看不出是对话 */
async function stream(text: string, onChunk: (t: string) => void): Promise<void> {
  let i = 0;
  // 按 2–3 字一批加快节奏，同时保留可见的流式感
  while (i < text.length) {
    i = Math.min(text.length, i + 2 + Math.floor(Math.random() * 2));
    onChunk(text.slice(0, i));
    await sleep(16);
  }
}

/** 工具返回落成一句人话，显示在 chip 下面（证明结果真的回来了） */
function summarise(r: any): string {
  const sc = r?.structuredContent;
  if (!sc) {
    const text = (r?.content ?? []).map((c: any) => c?.text).filter(Boolean).join(" ");
    return text ? text.slice(0, 60) : "";
  }
  // 各工具返回的穴位字段不统一：answer_question 给 codes 字符串，
  // query_* 给对象数组——统一归一，不然 chip 下面会出现「→ 1 穴：」这种空列表
  const arr = (sc.points ?? sc.codes ?? []) as any[];
  if (Array.isArray(arr) && arr.length) {
    const names = arr.slice(0, 6).map((p: any) => (typeof p === "string" ? p : (p.name ?? p.code)));
    return `→ ${arr.length} 穴：${names.join("、")}`;
  }
  if (sc.app_ready) return `→ App 已就绪（${sc.initial_view ?? "front"}）`;
  if (sc.meridian_id) return `→ 经络 ${sc.meridian_id}`;
  return "";
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
