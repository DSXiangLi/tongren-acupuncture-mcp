/**
 * 精简 host — 只渲染 mcp-app 的 3D 界面，不展示任何技术调试面板。
 * 自动连接 MCP 服务器并调用 open_acupuncture_app 工具。
 *
 * 注意：本 host 是「本地预览」用，没有 AI 对话能力。App 内「提问」通过
 * sendMessage 发来的消息会在这里回显，但不会得到 AI 回复——完整对话
 * 需在支持 MCP Apps 的对话客户端（Claude Desktop / WorkBuddy）中使用。
 */
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  connectToServer,
  callTool,
  initializeApp,
  loadSandboxProxy,
  newAppBridge,
  hasAppHtml,
} from "./implementation";

function App() {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState("正在加载 3D 针灸模型…");
  const [appMessages, setAppMessages] = useState<{ role: string; text: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const serverUrl = await fetch("/api/servers")
          .then((r) => r.json())
          .then((a) => new URL(a[0]));
        // sandbox 端口由宿主服务端决定，必须显式问它要，不能写死 8081
        const sandboxUrl: string | undefined = await fetch("/api/config")
          .then((r) => r.json())
          .then((c) => c.sandboxUrl)
          .catch(() => undefined);
        const serverInfo = await connectToServer(serverUrl);
        // 挂载用的工具可由 URL 指定：`?tool=show_point&args={"point_code":"LI4"}`。
        // 真宿主里视图往往是被展示型工具自己创建的（show_point 直接弹出一个新视图），
        // 那条时序下 tool-input 会早于 3D 数据到达 —— 预览宿主必须能复现它，
        // 否则「冷启动直调展示工具」这条路径永远是本地假绿。
        const qs = new URLSearchParams(location.search);
        const initialTool = qs.get("tool") ?? "open_acupuncture_app";
        let initialArgs: Record<string, unknown> = {};
        try { initialArgs = JSON.parse(qs.get("args") ?? "{}"); } catch { initialArgs = {}; }
        const toolCallInfo = callTool(serverInfo, initialTool, initialArgs);
        if (!hasAppHtml(toolCallInfo)) throw new Error("工具无 UI 资源");

        const iframe = iframeRef.current!;
        const { csp, permissions } = await toolCallInfo.appResourcePromise!;
        await loadSandboxProxy(iframe, csp, permissions, sandboxUrl);
        const appBridge = newAppBridge(serverInfo, iframe, {
          onMessage: (msg) => {
            const text = (msg.content || [])
              .map((c: any) => (typeof c?.text === "string" ? c.text : ""))
              .filter(Boolean)
              .join("\n");
            setAppMessages((prev) => [...prev, { role: msg.role, text }]);
          },
        });
        await initializeApp(iframe, appBridge, toolCallInfo);
        if (!cancelled) setStatus("");

        // 端到端测试入口：像真实宿主一样再发起一次工具调用
        // （host-context 更新 toolInfo → tool-input 通知 → 等结果 → tool-result 通知）
        // 挂载规则必须和真宿主一致：**只看工具定义有没有 ui resourceUri**，返回体有没有
        // meta 不参与决策。不带 ui resourceUri 的工具（query_point 等纯查询）不会拿到
        // tool-input —— 之前的本地宿主对任何工具都发 input，导致「查询也会点亮」的假绿。
        const runCall = async (name: string, args: Record<string, unknown>, updateToolInfo: boolean, skipInput = false) => {
          const info = callTool(serverInfo, name, args);
          if (!hasAppHtml(info)) {
            const plain: any = await info.resultPromise;
            return {
              mounted: false,
              content: plain?.content ?? [],
              structuredContent: plain?.structuredContent ?? null,
            };
          }
          // updateToolInfo=false 模拟规范宿主：toolInfo 只描述「实例化 View 的工具」，
          // 后续调用不会更新它 —— 这条路径曾让 highlight_points 静默失效。
          if (updateToolInfo) appBridge.setHostContext({ toolInfo: { tool: info.tool } } as any);
          // skipInput=true 模拟「只推 tool-result 的宿主」：有的宿主只把结果推给
          // 本次调用创建的视图，tool-input 丢在握手窗口里。这条路径此前无覆盖，
          // 于是 answer_question 的回填缺陷（only tool-input 分支）一直没被发现。
          if (!skipInput) await appBridge.sendToolInput({ arguments: args });
          const result: any = await info.resultPromise;
          await appBridge.sendToolResult({
            content: result?.content,
            structuredContent: result?.structuredContent,
            _meta: result?._meta,
          } as any);
          return {
            mounted: true,
            content: result?.content ?? [],
            structuredContent: result?.structuredContent ?? null,
          };
        };
        (window as any).__host = {
          ready: true,
          callTool: (name: string, args: Record<string, unknown>) => runCall(name, args, true),
          /** 规范宿主路径：不更新 toolInfo（WorkBuddy 等真实宿主的行为） */
          callToolSpec: (name: string, args: Record<string, unknown>) => runCall(name, args, false),
          /** 只发 tool-result、不发 tool-input：模拟「丢掉握手通知」的宿主 */
          callToolResultOnly: (name: string, args: Record<string, unknown>) => runCall(name, args, false, true),
        };
      } catch (e) {
        if (!cancelled) {
          setStatus("加载失败：" + (e instanceof Error ? e.message : String(e)));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const lastMessage = appMessages[appMessages.length - 1];

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "#1a1a2e",
        overflow: "hidden",
      }}
    >
      <iframe
        ref={iframeRef}
        style={{ width: "100%", height: "100%", border: "none", display: "block" }}
      />
      {status && (
        <div
          style={{
            position: "absolute",
            top: 14,
            left: "50%",
            transform: "translateX(-50%)",
            color: "#ccc",
            fontSize: 14,
            background: "rgba(0,0,0,0.65)",
            padding: "6px 16px",
            borderRadius: 6,
            pointerEvents: "none",
          }}
        >
          {status}
        </div>
      )}
      {lastMessage && (
        <div
          style={{
            position: "absolute",
            bottom: 16,
            left: "50%",
            transform: "translateX(-50%)",
            maxWidth: "72%",
            background: "rgba(0,0,0,0.78)",
            color: "#e0e0e0",
            padding: "10px 18px",
            borderRadius: 8,
            fontSize: 13,
            textAlign: "center",
            boxShadow: "0 4px 20px rgba(0,0,0,0.4)",
          }}
        >
          <div>你提问：{lastMessage.text}</div>
          <div style={{ marginTop: 4, fontSize: 11, color: "#8a8a8a" }}>
            本地预览不含 AI 对话；在支持 MCP Apps 的对话客户端中使用可获取 AI 回答
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
