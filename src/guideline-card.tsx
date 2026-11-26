/**
 * guideline-card.tsx — 现代循证指南卡（与穴位卡刻意不同形态）
 *
 * 为什么不做成穴位卡那样：穴位卡讲「一个点的事实」，是跟随锚点的小卡；
 * 指南讲「一个病怎么治」，有取穴、操作、疗程、注意、推荐等级、证据说明六段，
 * 是文档式阅读 —— 所以固定停靠右侧、可滚动、带 GRADE 徽章，不跟随 3D。
 *
 * 数据：data://clinical-guidelines（Acu-EBG → clinical_guidelines，AGPL-3.0）
 * 不显示：空字段整段不渲染（没有就别说「暂无」）。
 */
import type React from "react";

export interface GuidelinePointRef { code: string; role: string; name?: string }
export interface GuidelineUnmapped { text: string; kind: string }

export interface GuidelineItem {
  id: string;
  guidelineName: string;
  diseaseModern: string;
  diseaseTcm: string;
  /** 源表「症状及体征」列（不是证型；证型未单列，见 population 中的「证见…」） */
  symptomsSigns: string;
  intervention: string;
  pointsRaw: string;
  points: GuidelinePointRef[];
  unmapped: GuidelineUnmapped[];
  manipulation: string;
  course: string;
  precautions: string;
  outcome: string;
  recommendation: string;
  grade: string;
  evidence: string;
  source: string;
}

export interface GuidelineCardProps {
  data: GuidelineItem | null;
  pointNames?: Map<string, string>;
  onClose: () => void;
  onSelectPoint: (code: string) => void;
  leftInset: number;
}

const SERIF = "'Noto Serif SC', 'Songti SC', serif";
const INK = "#3a2e1e";
const MUTED = "#7a6a50";
const SEAL = "#8b2500";
const GOLD = "#b8860b";
const LINE = "rgba(184,134,11,0.22)";

/** GRADE 1A/2C 等 → 中文强度，未知等级原样显示 */
function gradeLabel(g: string): { text: string; strong: boolean } {
  if (!g) return { text: "", strong: false };
  const m = /^([12])([ABCD])$/.exec(g);
  if (!m) return { text: g, strong: /强/.test(g) };
  const strength = m[1] === "1" ? "强推荐" : "弱推荐";
  return { text: `${strength} · ${m[2]} 级`, strong: m[1] === "1" };
}

const UNMAPPED_LABEL: Record<string, string> = {
  ear: "耳穴", ashi: "阿是", organ: "脏腑", meridian: "经名",
  symptom: "症状", pattern: "证型", text: "描述", unknown: "未识别",
};

export function GuidelineCard({ data, pointNames, onClose, onSelectPoint, leftInset }: GuidelineCardProps) {
  if (!data) return null;
  const g = gradeLabel(data.grade);
  // 未映射词按类型归类展示（耳穴/阿是是真缺口，证型/描述只是噪声）
  const un = new Map<string, string[]>();
  for (const u of data.unmapped ?? []) {
    const list = un.get(u.kind) ?? [];
    list.push(u.text);
    un.set(u.kind, list);
  }
  const showUn = [...un.entries()].filter(([k]) => k === "ear" || k === "ashi");

  return (
    <div
      data-guideline-card={data.id}
      style={{
        position: "absolute", left: leftInset, bottom: 78, width: "min(420px, 92vw)",
        maxHeight: "72vh", display: "flex", flexDirection: "column",
        background: "rgba(245,235,215,0.97)", color: INK,
        border: `1px solid ${GOLD}55`, borderLeft: `3px solid ${SEAL}`, borderRadius: 3,
        boxShadow: "0 8px 32px rgba(0,0,0,0.45)", zIndex: 12, pointerEvents: "auto",
        fontFamily: SERIF,
      }}
    >
      {/* 卷首 */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "10px 12px 8px", borderBottom: `1px solid ${LINE}`, flexShrink: 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.35 }} data-guideline-title="">
            {data.diseaseModern}
          </div>
          <div style={{ fontSize: 10.5, color: MUTED, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {data.intervention || "针灸"}{data.guidelineName ? ` · ${data.guidelineName.replace(/^循证针灸临床实践指南/, "《指南》")}` : ""}
          </div>
        </div>
        {g.text && (
          <span
            data-guideline-grade=""
            title={`GRADE 证据等级（原始：${data.grade}）`}
            style={{
              flex: "0 0 auto", padding: "2px 8px", borderRadius: 10, fontSize: 10.5,
              border: `1px solid ${g.strong ? SEAL : GOLD}66`,
              background: g.strong ? "rgba(139,37,0,0.10)" : "rgba(184,134,11,0.10)",
              color: g.strong ? SEAL : "#8b6a20", whiteSpace: "nowrap",
            }}
          >{g.text}</span>
        )}
        <button onClick={onClose} aria-label="关闭指南" data-close="guideline" style={closeBtn}>×</button>
      </div>

      {/* 正文 */}
      <div style={{ padding: "8px 14px 12px", overflowY: "auto", fontSize: 12.5, lineHeight: 1.72 }}>
        {data.diseaseTcm && <Row label="中医病名">{data.diseaseTcm}</Row>}
        {data.symptomsSigns && (
          <Row label="症状及体征">
            <span style={{ fontSize: 12, lineHeight: 1.75, color: "#5b4a33" }}>{data.symptomsSigns}</span>
          </Row>
        )}

        <Section label={`推荐取穴（${data.points.length}）`}>
          {data.points.length === 0 && <span style={{ color: MUTED, fontSize: 11.5 }}>该条未列出具体穴位</span>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
            {data.points.map((p) => (
              <button
                key={p.code}
                onClick={() => onSelectPoint(p.code)}
                data-guideline-point={p.code}
                title={p.code}
                style={{
                  padding: "2px 9px", borderRadius: 3, cursor: "pointer", fontFamily: SERIF,
                  fontSize: 12, border: `1px solid ${GOLD}44`, background: "rgba(184,134,11,0.08)", color: INK,
                }}
              >
                {pointNames?.get(p.code) ?? p.name ?? p.code}
                <span style={{ color: MUTED, fontSize: 10, marginLeft: 3 }}>{p.code}</span>
              </button>
            ))}
          </div>
          {showUn.length > 0 && (
            <div style={{ fontSize: 10.5, color: MUTED, marginTop: 5 }}>
              另见：{showUn.map(([k, list]) => `${UNMAPPED_LABEL[k] ?? k} ${list.join("、")}`).join("；")}
            </div>
          )}
        </Section>

        {data.manipulation && (
          <Section label={data.intervention && /灸/.test(data.intervention) ? "灸法操作" : "操作方法"}>
            {data.manipulation}
          </Section>
        )}
        {data.course && <Row label="疗程">{data.course}</Row>}
        {data.precautions && <Section label="注意事项">{data.precautions}</Section>}
        {data.outcome && <Row label="结局指标">{data.outcome}</Row>}
        {data.recommendation && (
          <Section label="推荐建议" tone="seal">{data.recommendation}</Section>
        )}
        {data.evidence && (
          <Section label="证据说明"><span style={{ color: "#5a4a30" }}>{data.evidence}</span></Section>
        )}

        <div style={{ marginTop: 8, paddingTop: 6, borderTop: `1px dashed ${LINE}`, fontSize: 10, color: "#9a8a70" }}>
          {data.source || "Acu-EBG（整理自《循证针灸临床实践指南》）"} · AGPL-3.0
        </div>
      </div>
    </div>
  );
}

function Section({ label, children, tone }: { label: string; children: React.ReactNode; tone?: "seal" }) {
  return (
    <div style={{ marginTop: 9 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: tone === "seal" ? SEAL : "#8b6a20", marginBottom: 2, letterSpacing: 0.3 }}>
        {label}
      </div>
      <div style={{ paddingLeft: 8, borderLeft: `2px solid ${tone === "seal" ? "rgba(139,37,0,0.30)" : "rgba(184,134,11,0.25)"}` }}>
        {children}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 6, fontSize: 12.5 }}>
      <span style={{ flex: "0 0 58px", color: "#8b6a20" }}>{label}</span>
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
    </div>
  );
}

const closeBtn: React.CSSProperties = {
  width: 26, height: 26, flex: "0 0 auto", display: "flex", alignItems: "center", justifyContent: "center",
  border: `1px solid ${GOLD}44`, borderRadius: 5, background: "rgba(184,134,11,0.08)",
  color: "#6b5535", cursor: "pointer", fontSize: 15, lineHeight: 1, padding: 0,
};
