/**
 * symptom-panel.tsx — 症状面板（左边缘滑入）
 *
 * 症状是中医学生最自然的入口（"头痛按哪"），必须一级可达。
 * 点「症状」按钮滑入，列出全部症状；点某症状 → 3D 批量点亮 + 展示辨经选穴。
 */
import { useState } from "react";
import type { RelationsData } from "./relations.ts";

export interface SymptomPanelProps {
  visible: boolean;
  relations: RelationsData | null;
  /** code → 中文名 */
  pointNames?: Map<string, string>;
  onClose: () => void;
  /** 点症状 → 批量点亮该症状的全部穴位 */
  onSelectSymptom: (symptom: string) => void;
  /** 点选穴中的单个穴位 → 聚焦 3D */
  onPointClick: (code: string) => void;
}

export function SymptomPanel({ visible, relations, pointNames, onClose, onSelectSymptom, onPointClick }: SymptomPanelProps) {
  const [selected, setSelected] = useState<string | null>(null);

  if (!visible) return null;

  const symptoms = Object.keys(relations?.symptoms ?? {});
  const current = selected ? relations?.symptoms?.[selected] : null;

  const chip: React.CSSProperties = {
    padding: "5px 14px", border: "1px solid rgba(101,217,235,0.25)",
    borderRadius: 8, background: "rgba(101,217,235,0.08)",
    color: "#65d9eb", cursor: "pointer", fontSize: 14, fontFamily: "system-ui",
  };
  const chipActive: React.CSSProperties = {
    ...chip, background: "rgba(101,217,235,0.22)", borderColor: "rgba(101,217,235,0.55)",
    color: "#9fe8f5",
  };

  return (
    <div style={{
      position: "absolute", top: 0, left: 0, height: "100%",
      width: 280, background: "rgba(26,26,46,0.97)",
      borderRight: "1px solid rgba(101,217,235,0.3)",
      boxShadow: "4px 0 24px rgba(0,0,0,0.4)",
      zIndex: 10, display: "flex", flexDirection: "column",
      backdropFilter: "blur(16px)",
    }}>
      {/* Header */}
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "12px 16px", borderBottom: "1px solid rgba(255,255,255,0.08)",
        flexShrink: 0,
      }}>
        <span style={{ color: "#65d9eb", fontSize: 15, fontWeight: 600 }}>常见症状</span>
        <button onClick={onClose} style={{ border: "none", background: "transparent", color: "#888", cursor: "pointer", fontSize: 18 }}>×</button>
      </div>

      {/* 症状列表 */}
      <div style={{ padding: "14px 16px", flexShrink: 0 }}>
        <div style={{ fontSize: 12, color: "#888", marginBottom: 8 }}>点一个症状，看看该按哪些穴位</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {symptoms.map((s) => (
            <button key={s} onClick={() => { setSelected(s); onSelectSymptom(s); }}
              style={selected === s ? chipActive : chip}>{s}</button>
          ))}
        </div>
      </div>

      {/* 选穴结果 */}
      <div style={{ flex: 1, overflow: "auto", padding: "0 16px 16px" }}>
        {current ? (
          <div>
            <div style={{ fontSize: 13, color: "#efb36a", marginBottom: 10, borderBottom: "1px solid rgba(255,255,255,0.08)", paddingBottom: 8 }}>
              「{selected}」常用穴（{current.points.length} 个）
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {current.points.map((code) => (
                <button key={code} onClick={() => onPointClick(code)} title={code} style={{
                  textAlign: "left", padding: "8px 12px", border: "1px solid rgba(184,134,11,0.35)",
                  borderRadius: 8, background: "rgba(184,134,11,0.06)",
                  color: "#efb36a", cursor: "pointer", fontSize: 13, fontFamily: "system-ui",
                }}>
                  {pointNames?.get(code) ?? code}
                  <span style={{ color: "#9a8a70", fontSize: 11, marginLeft: 4 }}>{code}</span>
                </button>
              ))}
            </div>
            <div style={{ fontSize: 11, color: "#666", marginTop: 12, lineHeight: 1.6 }}>
              已点亮这些穴位。点击穴位名可在 3D 上聚焦查看，点击穴位标记可看详情与关系。
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "#555", lineHeight: 1.7, paddingTop: 8 }}>
            尚无选中症状。上方点选一个症状，即可在 3D 模型上批量点亮对应穴位。
          </div>
        )}
      </div>
    </div>
  );
}
