/**
 * dialog-float.tsx — 对话浮层（用户提问 + AI 回答）
 */
import { useState, useEffect, useRef } from "react";
import type { App } from "@modelcontextprotocol/ext-apps";

export interface DialogFloatProps {
  app: App | null;
  visible: boolean;
  onClose: () => void;
}

interface Message {
  role: "user" | "assistant";
  text: string;
}

export function DialogFloat({ app, visible, onClose }: DialogFloatProps) {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  if (!visible) return null;

  async function send() {
    if (!input.trim() || !app) return;
    const text = input.trim();
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text }]);
    setSending(true);

    try {
      await app.sendMessage({
        role: "user",
        content: [{ type: "text", text }],
      });
    } catch (e) {
      setMessages((prev) => [...prev, { role: "assistant", text: "发送失败：" + (e as Error).message }]);
    }
    setSending(false);
  }

  return (
    <div style={{
      position: "absolute", bottom: 70, left: "50%", transform: "translateX(-50%)",
      width: "min(600px, 90%)", maxHeight: 400,
      background: "rgba(20,20,36,0.95)", border: "1px solid rgba(101,217,235,0.3)",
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

      {/* Messages */}
      <div ref={scrollRef} style={{
        flex: 1, overflow: "auto", padding: "12px 16px",
        maxHeight: 280, minHeight: 60,
      }}>
        {messages.length === 0 && (
          <div style={{ color: "#555", fontSize: 13, textAlign: "center", paddingTop: 20 }}>
            输入问题，例如"头痛应该按哪个穴位？"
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
