/**
 * dialog-float.tsx — 对话浮层（用户提问 + AI 回答 + 症状快捷入口）
 *
 * 重构要点（关系驱动）：
 * - 顶部「常见症状」chips：无 AI 时点 chip 直接走症状数据点亮 3D
 * - AI 回答（answer_question 工具回填）在浮层内显示，回答里的穴位可点击联动
 */
import { useState, useEffect, useRef } from "react";
import { marked } from "marked";
import type { App } from "@modelcontextprotocol/ext-apps";
import type { RelationsData } from "./relations.ts";

function renderMarkdown(text: string): string {
  if (!text) return "";
  return marked.parse(text, { async: false }) as string;
}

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
}

interface Message {
  role: "user" | "assistant";
  text: string;
}

export function DialogFloat({ app, visible, onClose, relations, aiAnswer, pointNames, selectionContext, onSymptomSelect, onAnswerPointClick }: DialogFloatProps) {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, aiAnswer]);

  if (!visible) return null;

  async function send() {
    if (!input.trim() || !app) return;
    const text = input.trim();
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text }]);
    setSending(true);

    try {
      // 仅在用户真正提问时，才把当前选中上下文交给模型（点击穴位不会触发）
      if (selectionContext) {
        await app.updateModelContext({ content: [{ type: "text", text: selectionContext }] });
      }
      await app.sendMessage({
        role: "user",
        content: [{ type: "text", text }],
      });
      // 回答经 answer_question 工具回填（ontoolinput → aiAnswer），这里只提示
      setMessages((prev) => [...prev, { role: "assistant", text: "已提问，正在思考…（回答会显示在这里并联动 3D 模型）" }]);
    } catch (e) {
      setMessages((prev) => [...prev, { role: "assistant", text: "发送失败：" + (e as Error).message }]);
    }
    setSending(false);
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
        {messages.length === 0 && !aiAnswer && (
          <div style={{ color: "#555", fontSize: 13, textAlign: "center", paddingTop: 20 }}>
            输入问题，例如"头痛应该按哪个穴位？"<br />或点击上方「常见症状」快速查看
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} style={{
            marginBottom: 8, padding: "8px 12px", borderRadius: 8,
            background: m.role === "user" ? "rgba(101,217,235,0.1)" : "rgba(255,255,255,0.05)",
            color: m.role === "user" ? "#65d9eb" : "#ccc",
            fontSize: 13, lineHeight: 1.5,
            alignSelf: m.role === "user" ? "flex-end" : "flex-start",
          }}>
            {m.text}
          </div>
        ))}

        {/* AI 回答（answer_question 回填） */}
        {aiAnswer && (
          <div style={{
            padding: "10px 12px", borderRadius: 8, marginBottom: 8,
            background: "rgba(101,217,235,0.06)", border: "1px solid rgba(101,217,235,0.2)",
          }}>
            <div style={{ fontSize: 12, color: "#65d9eb", marginBottom: 6 }}>AI 回答</div>
            <div className="md-dark" dangerouslySetInnerHTML={{ __html: renderMarkdown(aiAnswer.answer) }} />
            {aiAnswer.points.length > 0 && (
              <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12, color: "#888", lineHeight: "24px" }}>涉及穴位：</span>
                {aiAnswer.points.map((p) => (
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
        )}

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
