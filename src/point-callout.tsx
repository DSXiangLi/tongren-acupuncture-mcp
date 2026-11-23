/**
 * point-callout.tsx — 单张标注卡（中医古籍风格）
 * - 主治/定位/AI 内容用 marked 渲染 markdown
 * - 内容区带滚动条，长内容不再被截断
 * - 关系面板中穴位名优先显示中文
 */
import { useMemo } from "react";
import { marked } from "marked";
import type { PointRelations } from "./relations.ts";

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
  activeTab: "basic" | "ai" | "innervation" | "relations";
  aiContent?: { title: string; content: string };
  innervationData?: string;
  /** 该穴的知识关系（配伍/主治/归经/原理），来自 relations.json */
  relations?: PointRelations | null;
  screenX: number;
  screenY: number;
  anchorX: number;
  anchorY: number;
  visible: boolean;
  opacity: number;
  manualOffset?: { x: number; y: number };
}

/** 穴位完整信息（来自 data://points resource，本地一次性加载） */
export interface PointDetail {
  code: string;
  name: string;
  pinyin?: string;
  meridianId: string;
  categories: string[];
  region?: string;
  location?: string;
  keyIndications: string;
  position: [number, number, number];
}

export interface PointCalloutProps {
  data: PointCalloutData;
  viewportWidth?: number;
  /** code → 中文名，用于关系面板配伍穴位的展示 */
  pointNames?: Map<string, string>;
  onDetail: () => void;
  onClose: () => void;
  onClassic: () => void;
  onTabChange: (tab: "basic" | "ai" | "innervation" | "relations") => void;
  /** 关系门回调：点配伍/主治/归经/原理中的穴位或经络 */
  onRelationPoint?: (code: string) => void;
  onRelationSymptom?: (symptom: string) => void;
  onRelationMeridian?: (id: string) => void;
  onRelationPrinciple?: (principle: string) => void;
}

// marked 渲染 markdown（支持标题/列表/引用/加粗/代码等完整语法）
function renderMarkdown(text: string): string {
  if (!text) return "";
  return marked.parse(text, { async: false }) as string;
}

export function PointCallout({ data, viewportWidth, pointNames, onDetail, onClose, onClassic, onTabChange, onRelationPoint, onRelationSymptom, onRelationMeridian, onRelationPrinciple }: PointCalloutProps) {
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
        width: 220, boxSizing: "border-box", borderLeft: `3px solid ${gold}`,
      }} data-callout={data.code} data-callout-mode="compact">
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2, color: ink }}>
          {data.name}<span style={{ fontSize: 11, color: gold, marginLeft: 4 }}>{data.code}</span>
        </div>
        <div style={{ fontSize: 11, color: "#7a6a50", marginBottom: 4, borderBottom: `1px solid ${gold}22`, paddingBottom: 3 }}>
          {data.meridianName}{data.categories.length > 0 ? ` · ${data.categories.join("")}` : ""}
        </div>
        <div className="md" style={{ fontSize: 11, color: "#5a4a30", marginBottom: 6, maxHeight: 90, overflowY: "auto", paddingRight: 2 }}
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
      width: 340, boxSizing: "border-box", borderLeft: `3px solid ${gold}`,
      maxHeight: "78vh", display: "flex", flexDirection: "column",
    }} data-callout={data.code} data-callout-mode="expanded">
      {/* 印章式标题 */}
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "flex-start",
        padding: "14px 16px 10px", borderBottom: `1px solid ${gold}22`, flexShrink: 0,
      }}>
        <div>
          <span style={{ fontWeight: 700, fontSize: 18, color: ink }}>{data.name}</span>
          <span style={{ fontSize: 11, color: gold, marginLeft: 6 }}>{data.code}</span>
        </div>
        <button style={{ ...gBtn, padding: "2px 8px", fontSize: 14 }} onClick={onClose}>×</button>
      </div>

      {/* 副标题 */}
      <div style={{ padding: "4px 16px 8px", fontSize: 12, color: "#7a6a50", flexShrink: 0 }}>
        {data.meridianName}{data.categories.length > 0 ? ` · ${data.categories.join("")}穴` : ""}
      </div>

      {/* Tab */}
      <div style={{ display: "flex", borderBottom: `1px solid ${gold}22`, flexShrink: 0 }}>
        {(["basic", "relations", "ai", "innervation"] as const).map((tab) => (
          <button key={tab} onClick={() => onTabChange(tab)} style={{
            flex: 1, padding: "6px 0", fontSize: 12,
            background: data.activeTab === tab ? `${gold}15` : "transparent",
            border: "none", borderBottom: data.activeTab === tab ? `2px solid ${gold}` : "2px solid transparent",
            color: data.activeTab === tab ? seal : "#9a8a70", cursor: "pointer",
            fontFamily: "inherit",
          }}>
            {tab === "basic" ? "基础" : tab === "relations" ? "关系" : tab === "ai" ? "AI分析" : "神经"}
          </button>
        ))}
      </div>

      {/* 内容（带滚动条） */}
      <div style={{ padding: "12px 16px", fontSize: 13, color: ink, overflowY: "auto", flex: 1, minHeight: 80 }}>
        {data.activeTab === "basic" && (
          <>
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: seal, marginBottom: 2, fontWeight: 600 }}>定位</div>
              <div className="md" dangerouslySetInnerHTML={{ __html: locationHtml }} />
            </div>
            <div>
              <div style={{ fontSize: 11, color: seal, marginBottom: 2, fontWeight: 600 }}>主治</div>
              <div className="md" dangerouslySetInnerHTML={{ __html: indicationsHtml }} />
            </div>
          </>
        )}
        {data.activeTab === "ai" && (
          <div className="md">
            {data.aiContent ? (
              <>
                <div style={{ fontWeight: 600, marginBottom: 4, color: seal }}>{data.aiContent.title}</div>
                <div dangerouslySetInnerHTML={{ __html: aiHtml }} />
              </>
            ) : <div style={{ color: "#9a8a70" }}>暂无 AI 分析内容</div>}
          </div>
        )}
        {data.activeTab === "relations" && (
          <RelationPanel
            data={data}
            pointNames={pointNames}
            onRelationPoint={onRelationPoint}
            onRelationSymptom={onRelationSymptom}
            onRelationMeridian={onRelationMeridian}
            onRelationPrinciple={onRelationPrinciple}
          />
        )}
        {data.activeTab === "innervation" && (
          <div className="md" style={{ color: "#5a4a30" }}>{data.innervationData || "暂无神经节段数据"}</div>
        )}
      </div>

      {/* 底部按钮 */}
      <div style={{ display: "flex", gap: 6, padding: "0 16px 12px", flexShrink: 0 }}>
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

// 关系门：每条关系是一个可点击的"门"，点击跳转到关联穴位/症状/经络/原理
function RelationPanel({ data, pointNames, onRelationPoint, onRelationSymptom, onRelationMeridian, onRelationPrinciple }: {
  data: PointCalloutData;
  pointNames?: Map<string, string>;
  onRelationPoint?: (code: string) => void;
  onRelationSymptom?: (symptom: string) => void;
  onRelationMeridian?: (id: string) => void;
  onRelationPrinciple?: (principle: string) => void;
}) {
  const rel = data.relations;
  const hasRel = rel && (rel.combinations.length > 0 || rel.indications.length > 0 || rel.principles.length > 0);

  if (!hasRel) {
    return <div style={{ color: "#9a8a70", fontSize: 12 }}>该穴暂无关联关系数据</div>;
  }

  // 中文名优先，code 作次要小字
  const renderPointChip = (code: string) => {
    const name = pointNames?.get(code);
    return name ? (
      <>{name}<small style={{ color: "#9a8a70", marginLeft: 3 }}>{code}</small></>
    ) : code;
  };

  const sectionTitle: React.CSSProperties = { fontSize: 11, color: "#8b2500", marginBottom: 4, fontWeight: 600 };
  const chipRow: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 };
  const chip: React.CSSProperties = {
    padding: "2px 10px", border: "1px solid #b8860b40", borderRadius: 10,
    background: "rgba(184,134,11,0.06)", color: "#8b6a20", cursor: "pointer",
    fontSize: 12, fontFamily: "'Noto Serif SC', 'Songti SC', serif",
  };

  return (
    <div>
      {/* 配伍（穴位↔穴位） */}
      {rel!.combinations.length > 0 && (
        <div>
          <div style={sectionTitle}>配伍</div>
          <div style={chipRow}>
            {rel!.combinations.map((c) => (
              <button key={c.name} onClick={() => onRelationPrinciple?.(c.name)} style={{ ...chip, color: "#8b2500" }}>
                {c.name}
              </button>
            ))}
            {rel!.combinations.map((c) => c.points.map((p) => (
              <button key={p} title={p} onClick={() => onRelationPoint?.(p)} style={chip}>{renderPointChip(p)}</button>
            )))}
          </div>
        </div>
      )}

      {/* 主治（穴位↔症状） */}
      {rel!.indications.length > 0 && (
        <div>
          <div style={sectionTitle}>主治</div>
          <div style={chipRow}>
            {rel!.indications.map((s) => (
              <button key={s} onClick={() => onRelationSymptom?.(s)} style={chip}>{s}</button>
            ))}
          </div>
        </div>
      )}

      {/* 归经（穴位↔经络） */}
      <div>
        <div style={sectionTitle}>归经</div>
        <div style={chipRow}>
          <button onClick={() => onRelationMeridian?.(rel!.meridian)} style={chip}>{data.meridianName}</button>
          {rel!.pairedMeridian && (
            <button onClick={() => onRelationMeridian?.(rel!.pairedMeridian!)} style={chip}>表里经</button>
          )}
        </div>
      </div>

      {/* 原理（穴位↔原理） */}
      {rel!.principles.length > 0 && (
        <div>
          <div style={sectionTitle}>原理</div>
          <div style={chipRow}>
            {rel!.principles.map((p) => (
              <button key={p} onClick={() => onRelationPrinciple?.(p)} style={{ ...chip, color: "#0f6e56", borderColor: "#0f6e5640" }}>{p}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
