/**
 * dialog-float.tsx — 对话浮层（用户提问 + AI 回答 + 症状快捷入口）
 *
 * 2026-11-25 改版（学习流程修复）：
 * - **真正的会话**：AI 回答追加进消息流，不再是一块会被下一条覆盖的单例；
 * - **超时兜底**：模型没走 answer_question 时，15s 后明确告知，而不是永久「正在思考」；
 * - **「就这个问」**：卡片/古籍点「问 AI」后带着具体问题打开（seed），不用手打；
 * - 回答里的穴位 chips 保留，可点了看 3D。
 */
import { useState, useEffect, useRef } from "react";
import type { App } from "@modelcontextprotocol/ext-apps";
import type { RelationsData } from "./relations.ts";
// 与古籍抽屉共用同一个渲染器：只有它会做穴位/经络 linkify，
// 否则 AI 回答正文里的穴名是死文本，点了没反应（2026-11-26 联动审计发现）。
import { renderMarkdown } from "./markdown-renderer.ts";

export interface DialogFloatProps {
  app: App | null;
  visible: boolean;
  onClose: () => void;
  /** 知识关系图（症状 chips 数据源） */
  relations?: RelationsData | null;
  /** AI 回答回填（answer_question 工具） */
  aiAnswer?: { question: string; answer: string; points: string[] } | null;
  /** code → 中文名 */
  pointNames?: Map<string, string>;
  /** 当前选中上下文，仅在提问时随消息一并提交 */
  selectionContext?: string;
  /** 点症状 chip → 批量点亮该症状的全部穴位 */
  onSymptomSelect?: (symptom: string) => void;
  /** 点回答里的穴位 → 点亮 3D */
  onAnswerPointClick?: (code: string) => void;
  /** 「就这个问」：预填问题（nonce 变化才覆盖输入框） */
  seed?: { q: string; nonce: number } | null;
}

interface Message {
  role: "user" | "assistant";
  text: string;
  points?: string[];
  /** 系统提示（超时/失败），样式弱化 */
  hint?: boolean;
}

export function DialogFloat({ app, visible, onClose, relations, aiAnswer, pointNames, selectionContext, onSymptomSelect, onAnswerPointClick, seed }: DialogFloatProps) {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** 已消费的回答（避免同一份 aiAnswer 重复追加） */
  const lastAnswerRef = useRef<string>("");
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  // 「就这个问」：seed 变了才覆盖输入框（用户可能正在改字）
  useEffect(() => {
    if (!seed?.q) return;
    setInput(seed.q);
  }, [seed?.nonce]);

  // AI 回答 → 追加为一条 assistant 消息（不是覆盖上一次）
  useEffect(() => {
    const answer = aiAnswer?.answer?.trim();
    if (!answer || answer === lastAnswerRef.current) return;
    lastAnswerRef.current = answer;
    if (timeoutRef.current) { window.clearTimeout(timeoutRef.current); timeoutRef.current = null; }
    setSending(false);
    setMessages((prev) => [...prev, { role: "assistant", text: answer, points: aiAnswer?.points ?? [] }]);
  }, [aiAnswer]);

  useEffect(() => () => { if (timeoutRef.current) window.clearTimeout(timeoutRef.current); }, []);

  if (!visible) return null;

  async function send() {
    if (!input.trim() || !app) return;
    const text = input.trim();
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text }]);
    setSending(true);

    try {
      // 仅在用户真正提问时，才把当前上下文交给模型（点击穴位不会触发）
      if (selectionContext) {
        await app.updateModelContext({ content: [{ type: "text", text: selectionContext }] });
      }
      await app.sendMessage({
        role: "user",
        content: [{ type: "text", text }],
      });
      // 回答经 answer_question 工具回填；这里只挂一个超时兜底
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      timeoutRef.current = window.setTimeout(() => {
        setSending(false);
        setMessages((prev) => [...prev, {
          role: "assistant",
          hint: true,
          text: "模型没有回填结构化回答（未调用 answer_question）。可以重试，或直接在 3D 上点穴位查看。",
        }]);
        timeoutRef.current = null;
      }, 15000);
    } catch (e) {
      setSending(false);
      setMessages((prev) => [...prev, { role: "assistant", hint: true, text: "发送失败：" + (e as Error).message }]);
    }
  }

  const symptomNames = Object.keys(relations?.symptoms ?? {});

  return (
    <div style={{
      position: "absolute", bottom: 70, left: "50%", transform: "translateX(-50%)",
      width: "min(640px, 92%)", maxHeight: 440,
      background: "rgba(20,20,36,0.96)", border: "1px solid rgba(101,217,235,0.3)",
      borderRadius: 12, padding: 0, display: "flex", flexDirection: "column",
      backdropFilter: "blur(16px)", boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
      pointerEvents: "auto",
    }}>
      {/* Header */}
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "10px 16px", borderBottom: "1px solid rgba(255,255,255,0.08)",
      }}>
        <span style={{ color: "#65d9eb", fontSize: 14, fontWeight: 600 }}>提问</span>
        <button onClick={onClose} style={{
          border: "none", background: "transparent", color: "#888",
          cursor: "pointer", fontSize: 16,
        }}>×</button>
      </div>

      {/* 症状快捷 chips */}
      {symptomNames.length > 0 && (
        <div style={{
          display: "flex", gap: 6, flexWrap: "wrap", padding: "8px 16px",
          borderBottom: "1px solid rgba(255,255,255,0.06)",
        }}>
          <span style={{ fontSize: 12, color: "#888", lineHeight: "24px" }}>常见症状：</span>
          {symptomNames.map((s) => (
            <button key={s} onClick={() => onSymptomSelect?.(s)} style={{
              padding: "3px 10px", border: "1px solid rgba(101,217,235,0.25)",
              borderRadius: 12, background: "rgba(101,217,235,0.08)",
              color: "#65d9eb", cursor: "pointer", fontSize: 12,
            }}>{s}</button>
          ))}
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} style={{
        flex: 1, overflow: "auto", padding: "12px 16px",
        maxHeight: 260, minHeight: 60,
      }}>
        {messages.length === 0 && (
          <div style={{ color: "#555", fontSize: 13, textAlign: "center", paddingTop: 20 }}>
            输入问题，例如"头痛应该按哪个穴位？"<br />或点击上方「常见症状」快速查看
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} data-msg-role={m.hint ? "hint" : m.role} style={{
            marginBottom: 8, padding: "8px 12px", borderRadius: 8,
            background: m.hint ? "rgba(200,168,107,0.08)" : m.role === "user" ? "rgba(101,217,235,0.1)" : "rgba(255,255,255,0.05)",
            color: m.hint ? "#c8b48a" : m.role === "user" ? "#65d9eb" : "#ccc",
            fontSize: m.hint ? 12 : 13, lineHeight: 1.5,
            alignSelf: m.role === "user" ? "flex-end" : "flex-start",
          }}>
            {m.role === "assistant" && !m.hint
              ? <div
                className="md-dark"
                // 正文里的穴名是 <a class="point-link" data-code>（markdown-renderer 生成）。
                // 没有委托时这些链接点了没反应——与古籍抽屉的行为不一致。
                onClick={(e) => {
                  const t = e.target as HTMLElement;
                  if (t?.classList?.contains("point-link")) {
                    const code = t.getAttribute("data-code");
                    if (code) onAnswerPointClick?.(code);
                  }
                }}
                dangerouslySetInnerHTML={{ __html: renderMarkdown(m.text) }}
              />
              : m.text}
            {!!m.points?.length && (
              <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, color: "#888", lineHeight: "24px" }}>涉及穴位：</span>
                {m.points.map((p) => (
                  <button key={p} title={p} onClick={() => onAnswerPointClick?.(p)} style={{
                    padding: "2px 10px", border: "1px solid rgba(184,134,11,0.4)",
                    borderRadius: 10, background: "rgba(184,134,11,0.1)",
                    color: "#efb36a", cursor: "pointer", fontSize: 12,
                  }}>
                    {pointNames?.get(p) ?? p}
                    <span style={{ color: "#9a8a70", fontSize: 10, marginLeft: 3 }}>{p}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}

        {sending && (
          <div style={{ color: "#555", fontSize: 12, fontStyle: "italic" }}>AI 思考中...</div>
        )}
      </div>

      {/* Input */}
      <div style={{
        display: "flex", gap: 8, padding: "10px 16px",
        borderTop: "1px solid rgba(255,255,255,0.08)",
      }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          placeholder="输入问题..."
          data-dialog-input=""
          style={{
            flex: 1, padding: "8px 12px", border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: 6, background: "rgba(0,0,0,0.3)", color: "#e0e0e0",
            fontSize: 13, fontFamily: "system-ui", outline: "none",
          }}
        />
        <button onClick={send} disabled={sending} style={{
          padding: "8px 16px", border: "none", borderRadius: 6,
          background: "rgba(101,217,235,0.2)", color: "#65d9eb",
          cursor: sending ? "not-allowed" : "pointer", fontSize: 13,
        }}>发送</button>
      </div>
    </div>
  );
}
