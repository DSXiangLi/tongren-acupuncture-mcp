/**
 * point-callout.tsx — 单张标注卡（中医古籍风格）
 */
import { useMemo } from "react";

export interface PointCalloutData {
  code: string;
  name: string;
  meridianId: string;
  meridianName: string;
  categories: string[];
  keyIndications: string;
  location: string;
  position: [number, number, number];
  mode: "compact" | "expanded";
  activeTab: "basic" | "ai" | "innervation";
  aiContent?: { title: string; content: string };
  innervationData?: string;
  screenX: number;
  screenY: number;
  anchorX: number;
  anchorY: number;
  visible: boolean;
  opacity: number;
  manualOffset?: { x: number; y: number };
}

export interface PointCalloutProps {
  data: PointCalloutData;
  onDetail: () => void;
  onClose: () => void;
  onClassic: () => void;
  onTabChange: (tab: "basic" | "ai" | "innervation") => void;
}

// 极简 Markdown 渲染（支持引用块、加粗、列表）
function renderMarkdown(text: string): string {
  if (!text) return "";
  let html = text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/^• (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
    .replace(/\n/g, "<br/>");
  return html;
}

export function PointCallout({ data, onDetail, onClose, onClassic, onTabChange }: PointCalloutProps) {
  const isRight = data.anchorX > window.innerWidth * 0.5;
  const baseX = data.manualOffset ? data.anchorX + data.manualOffset.x : data.screenX;
  const baseY = data.manualOffset ? data.anchorY + data.manualOffset.y : data.screenY;

  const indicationsHtml = useMemo(() => renderMarkdown(data.keyIndications), [data.keyIndications]);
  const locationHtml = useMemo(() => renderMarkdown(data.location), [data.location]);
  const aiHtml = useMemo(() => data.aiContent ? renderMarkdown(data.aiContent.content) : "", [data.aiContent]);

  if (!data.visible) return null;

  // ---- 古籍风格设计变量 ----
  const parchment = "rgba(245,235,215,0.96)";
  const ink = "#3a2e1e";
  const seal = "#8b2500";
  const gold = "#b8860b";

  if (data.mode === "compact") {
    return (
      <div style={{
        position: "absolute", left: baseX, top: baseY,
        background: parchment, border: `1px solid ${gold}55`,
        borderRadius: 2, padding: "10px 14px", color: ink,
        fontFamily: "'Noto Serif SC', 'Songti SC', serif", fontSize: 13,
        pointerEvents: "auto", opacity: data.opacity,
        boxShadow: "0 2px 12px rgba(58,46,30,0.25), inset 0 0 20px rgba(184,134,11,0.05)",
        maxWidth: 200, borderLeft: `3px solid ${gold}`,
      }}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2, color: ink }}>
          {data.name}<span style={{ fontSize: 11, color: gold, marginLeft: 4 }}>{data.code}</span>
        </div>
        <div style={{ fontSize: 11, color: "#7a6a50", marginBottom: 4, borderBottom: `1px solid ${gold}22`, paddingBottom: 3 }}>
          {data.meridianName}{data.categories.length > 0 ? ` · ${data.categories.join("")}` : ""}
        </div>
        <div style={{ fontSize: 11, color: "#5a4a30", marginBottom: 6, lineHeight: 1.5 }}
          dangerouslySetInnerHTML={{ __html: indicationsHtml }} />
        <div style={{ display: "flex", gap: 6 }}>
          <button style={gBtn} onClick={onDetail}>详情</button>
          <button style={gBtn} onClick={onClassic}>古籍</button>
        </div>
      </div>
    );
  }

  // ---- expanded ----
  return (
    <div style={{
      position: "absolute", left: baseX, top: baseY,
      background: parchment, border: `1px solid ${gold}55`,
      borderRadius: 2, padding: 0, color: ink,
      fontFamily: "'Noto Serif SC', 'Songti SC', serif",
      pointerEvents: "auto", opacity: data.opacity,
      boxShadow: `0 4px 24px rgba(58,46,30,0.35), inset 0 0 30px rgba(184,134,11,0.06)`,
      width: 340, borderLeft: `3px solid ${gold}`,
    }}>
      {/* 印章式标题 */}
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "flex-start",
        padding: "14px 16px 10px", borderBottom: `1px solid ${gold}22`,
      }}>
        <div>
          <span style={{ fontWeight: 700, fontSize: 18, color: ink }}>{data.name}</span>
          <span style={{ fontSize: 11, color: gold, marginLeft: 6 }}>{data.code}</span>
        </div>
        <button style={{ ...gBtn, padding: "2px 8px", fontSize: 14 }} onClick={onClose}>×</button>
      </div>

      {/* 副标题 */}
      <div style={{ padding: "4px 16px 8px", fontSize: 12, color: "#7a6a50" }}>
        {data.meridianName}{data.categories.length > 0 ? ` · ${data.categories.join("")}穴` : ""}
      </div>

      {/* Tab */}
      <div style={{ display: "flex", borderBottom: `1px solid ${gold}22` }}>
        {(["basic", "ai", "innervation"] as const).map((tab) => (
          <button key={tab} onClick={() => onTabChange(tab)} style={{
            flex: 1, padding: "6px 0", fontSize: 12,
            background: data.activeTab === tab ? `${gold}15` : "transparent",
            border: "none", borderBottom: data.activeTab === tab ? `2px solid ${gold}` : "2px solid transparent",
            color: data.activeTab === tab ? seal : "#9a8a70", cursor: "pointer",
            fontFamily: "inherit",
          }}>
            {tab === "basic" ? "基础" : tab === "ai" ? "AI分析" : "神经"}
          </button>
        ))}
      </div>

      {/* 内容 */}
      <div style={{ padding: "12px 16px", fontSize: 13, lineHeight: 1.7, color: ink }}>
        {data.activeTab === "basic" && (
          <>
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: seal, marginBottom: 2, fontWeight: 600 }}>定位</div>
              <div dangerouslySetInnerHTML={{ __html: locationHtml }} />
            </div>
            <div>
              <div style={{ fontSize: 11, color: seal, marginBottom: 2, fontWeight: 600 }}>主治</div>
              <div dangerouslySetInnerHTML={{ __html: indicationsHtml }} />
            </div>
          </>
        )}
        {data.activeTab === "ai" && (
          <div>
            {data.aiContent ? (
              <>
                <div style={{ fontWeight: 600, marginBottom: 4, color: seal }}>{data.aiContent.title}</div>
                <div dangerouslySetInnerHTML={{ __html: aiHtml }} />
              </>
            ) : <div style={{ color: "#9a8a70" }}>暂无 AI 分析内容</div>}
          </div>
        )}
        {data.activeTab === "innervation" && (
          <div style={{ color: "#5a4a30" }}>{data.innervationData || "暂无神经节段数据"}</div>
        )}
      </div>

      {/* 底部按钮 */}
      <div style={{ display: "flex", gap: 6, padding: "0 16px 12px" }}>
        <button style={gBtn} onClick={onClassic}>古籍记载</button>
      </div>
    </div>
  );
}

const gBtn: React.CSSProperties = {
  padding: "3px 12px", border: "1px solid #b8860b55",
  borderRadius: 2, background: "rgba(184,134,11,0.08)",
  color: "#8b6a20", cursor: "pointer", fontSize: 11,
  fontFamily: "'Noto Serif SC', 'Songti SC', serif",
};
