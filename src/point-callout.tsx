/**
 * point-callout.tsx — 单张标注卡（中医古籍风格）
 * - 主治/定位/AI 内容用 marked 渲染 markdown
 * - 内容区带滚动条，长内容不再被截断
 * - 关系面板中穴位名优先显示中文
 */
import { useMemo, useState } from "react";
import { marked } from "marked";
import type { PointRelations, ComboPoint } from "./relations.ts";

export interface LocationStep {
  n: number;
  kind: "posture" | "locate";
  text: string;
}

export interface PointCalloutData {
  code: string;
  name: string;
  meridianId: string;
  meridianName: string;
  categories: string[];
  keyIndications: string;
  location: string;
  position: [number, number, number];
  /** 用户点击的侧别（1=+x，-1=-x）；卡片引线/锚点用它，避免点左出右 */
  side?: 1 | -1;
  mode: "compact" | "expanded";
  activeTab: "basic" | "indications" | "classics" | "relations";
  /** 别名（甲乙经「一名X」，来自 points.aliases） */
  aliases?: string[];
  /** 国标条款号 / 页码 */
  standardClause?: string;
  standardPage?: number | null;
  /** 骨度关系（距某标志几寸 / 第几肋间 / 解剖标志） */
  locationRelations?: string[];
  /** GB/T 12346-2021 体位/操作注记（仅 50 穴有） */
  postureNote?: string;
  /** 取穴步骤：体位注记在前，定位关系按 ordinal 顺序 */
  locationSteps?: LocationStep[];
  /** 定位条款来源，如 GB/T 12346-2021 §5.2.4 */
  locationSource?: string;
  locationPdfPage?: number | null;
  /** 现代主治（WHO 2008，带页码） */
  indicationsModern?: string;
  indicationsModernPage?: number | null;
  /** 真实来源（库内 reference 列）；不要硬编码 WHO 2008 —— 该列是关键词级二手摘录 */
  indicationsModernSource?: string;
  /** 多书古籍条文（书名/卷/篇/原文） */
  classics?: Array<{ book: string; bookId?: string; vol?: number | null; volume: string; chapter: string; excerpt: string }>;
  /** 古籍刺灸法（甲乙经卷三） */
  technique?: { needle: string; moxa: string; source: string; forbidden: boolean } | null;
  /** 八脉交会：所属奇经 + 配对穴 */
  confluent?: { vesselId: string; vesselName: string; pairCode: string; pairName: string } | null;
  /** 十五络脉（本穴为络穴时才有） */
  luo?: { name: string; connection: string; excerpt: string } | null;
  /** 重复登记：该 code 与另一条记录是同一穴，UI 不再展示它 */
  duplicateOf?: { canonical: string; reason: string } | null;
  /** 该穴的知识关系（配伍/主治/归经/原理），来自 relations.json */
  relations?: PointRelations | null;
  /** 本经第 N 穴 / 共 M 穴（来自 data://meridian-info，注入时计算） */
  pointIndex?: number | null;
  pointTotal?: number;
  screenX: number;
  screenY: number;
  anchorX: number;
  anchorY: number;
  visible: boolean;
  opacity: number;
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
  aliases?: string[];
  standardClause?: string;
  standardPage?: number | null;
  locationClause?: string;
  locationRelations?: string[];
  postureNote?: string;
  locationSteps?: LocationStep[];
  locationSource?: string;
  locationPdfPage?: number | null;
  indicationsModern?: string;
  indicationsModernPage?: number | null;
  /** 真实来源（库内 reference 列）；不要硬编码 WHO 2008 —— 该列是关键词级二手摘录 */
  indicationsModernSource?: string;
  classics?: Array<{ book: string; bookId?: string; vol?: number | null; volume: string; chapter: string; excerpt: string }>;
  technique?: { needle: string; moxa: string; source: string; forbidden: boolean } | null;
  catalog?: string;
  confluent?: { vesselId: string; vesselName: string; pairCode: string; pairName: string } | null;
  luo?: { name: string; connection: string; excerpt: string } | null;
  duplicateOf?: { canonical: string; reason: string } | null;
}

export interface PointCalloutProps {
  data: PointCalloutData;
  viewportWidth?: number;
  /** 紧凑卡实际宽度（窄视口由 CalloutLayer 收到 200，停靠计算必须与实际渲染一致） */
  cardWidth?: number;
  /** code → 中文名，用于关系面板配伍穴位的展示 */
  pointNames?: Map<string, string>;
  onDetail: () => void;
  onClose: () => void;
  /** 本经上一穴 / 下一穴（学习主循环：看完一个接着看下一个） */
  onNav?: (dir: -1 | 1) => void;
  /** 就这个穴问 AI（不用手打「合谷是哪个穴」） */
  onAsk?: () => void;
  /** 传书名：卡片里可能有多部书的条文，跳转要跳到用户正看的那部 */
  onClassic: (book?: string) => void;
  onTabChange: (tab: "basic" | "indications" | "classics" | "relations") => void;
  /** 关系门回调：点配伍/主治/归经/原理中的穴位或经络 */
  onRelationPoint?: (code: string, keepHighlight?: boolean) => void;
  /** 整方点亮：一方里的穴位要在 3D 上同时出现，而不是只能一个个点 */
  onRelationCombo?: (codes: string[]) => void;
  onRelationSymptom?: (symptom: string) => void;
  onRelationMeridian?: (id: string) => void;
  onRelationPrinciple?: (principle: string) => void;
}

// marked 渲染 markdown（支持标题/列表/引用/加粗/代码等完整语法）
function renderMarkdown(text: string): string {
  if (!text) return "";
  return marked.parse(text, { async: false }) as string;
}

export function PointCallout({ data, viewportWidth, cardWidth, pointNames, onDetail, onClose, onNav, onClassic, onTabChange, onRelationPoint, onRelationSymptom, onRelationMeridian, onRelationPrinciple, onRelationCombo, onAsk }: PointCalloutProps) {
  const indicationsHtml = useMemo(() => renderMarkdown(data.keyIndications), [data.keyIndications]);
  // 紧凑卡也过滤「待古籍编译填充」占位：没有正文时退回现代主治，二者都没有就不渲染这一段
  const compactHtml = useMemo(() => {
    const k = data.keyIndications ?? "";
    const isPlaceholder = !k.trim() || k.includes("待古籍编译填充") || k.includes("待编译");
    const text = isPlaceholder ? (data.indicationsModern ?? "") : k;
    return renderMarkdown(text);
  }, [data.keyIndications, data.indicationsModern]);
  const locationHtml = useMemo(() => renderMarkdown(data.location), [data.location]);

  if (!data.visible) return null;

  // ---- 古籍风格设计变量 ----
  const parchment = "rgba(245,235,215,0.96)";
  const ink = "#3a2e1e";
  const seal = "#8b2500";
  const gold = "#b8860b";
  /** 小字号（穴码/穴位码）用深金：金 #b8860b 在羊皮纸上只有 2.55:1，看不清 */
  const goldText = "#805c10";

  if (data.mode === "compact") {
    return (
      <div style={{
        position: "absolute", left: data.screenX, top: data.screenY,
        background: parchment, border: `1px solid ${gold}55`,
        borderRadius: 2, padding: "10px 14px", color: ink,
        fontFamily: "'Noto Serif SC', 'Songti SC', serif", fontSize: 13,
        pointerEvents: "auto", opacity: data.opacity,
        boxShadow: "0 2px 12px rgba(58,46,30,0.25), inset 0 0 20px rgba(184,134,11,0.05)",
        width: cardWidth ?? 220, boxSizing: "border-box", borderLeft: `3px solid ${gold}`,
      }} data-callout={data.code} data-callout-mode="compact">
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2, color: ink }}>
          {data.name}<span style={{ fontSize: 11, color: goldText, marginLeft: 4 }}>{data.code}</span>
        </div>
        <div style={{ fontSize: 11, color: "#7a6a50", marginBottom: 4, borderBottom: `1px solid ${gold}22`, paddingBottom: 3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {data.meridianName}{seqLabel(data)}{data.categories.length > 0 ? ` · ${data.categories.join("")}` : ""}
        </div>
        <div className="md" style={{ fontSize: 11, color: "#5a4a30", marginBottom: 6, maxHeight: 90, overflowY: "auto", paddingRight: 2 }}
          dangerouslySetInnerHTML={{ __html: compactHtml }} />
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {/* 上一穴/下一穴：卡片从「死胡同」变成学习主循环里的一个节点 */}
          <button style={{ ...gBtn, padding: "3px 8px" }} onClick={() => onNav?.(-1)} data-nav-prev title="本经上一穴（←）" aria-label="上一穴">‹</button>
          <button style={{ ...gBtn, flex: 1, textAlign: "center" }} onClick={onDetail}>详情</button>
          <button style={{ ...gBtn, padding: "3px 8px" }} onClick={() => onNav?.(1)} data-nav-next title="本经下一穴（→）" aria-label="下一穴">›</button>
        </div>
      </div>
    );
  }

  // ---- expanded ----
  return (
    <div style={{
      position: "absolute", left: data.screenX, top: data.screenY,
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
          <span style={{ fontSize: 11, color: goldText, marginLeft: 6 }}>{data.code}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {onAsk && (
            <button
              data-ask=""
              title="就这个穴问 AI"
              onClick={onAsk}
              style={{ ...gBtn, padding: "2px 8px", fontSize: 11 }}
            >问 AI</button>
          )}
          <button style={{ ...gBtn, padding: "2px 8px", fontSize: 14 }} onClick={onClose}>×</button>
        </div>
      </div>

      {/* 副标题 */}
      <div style={{ padding: "4px 16px 8px", fontSize: 12, color: "#7a6a50", flexShrink: 0 }}>
        {data.meridianName}{seqLabel(data)}{data.categories.length > 0 ? ` · ${data.categories.join("")}穴` : ""}
      </div>

      {/* Tab */}
      <div style={{ display: "flex", borderBottom: `1px solid ${gold}22`, flexShrink: 0 }}>
        {(["basic", "indications", "classics", "relations"] as const).map((tab) => (
          <button key={tab} onClick={() => onTabChange(tab)} style={{
            flex: 1, padding: "6px 0", fontSize: 12,
            background: data.activeTab === tab ? `${gold}15` : "transparent",
            border: "none", borderBottom: data.activeTab === tab ? `2px solid ${gold}` : "2px solid transparent",
            color: data.activeTab === tab ? seal : "#6b5c44", cursor: "pointer",
            fontFamily: "inherit",
          }}>
            {tab === "basic" ? "详情" : tab === "indications" ? "主治" : tab === "classics" ? "古籍" : "关系"}
          </button>
        ))}
      </div>

      {/* 内容（带滚动条） */}
      <div style={{ padding: "12px 16px", fontSize: 13, color: ink, overflowY: "auto", flex: 1, minHeight: 80 }}>
        {data.activeTab === "basic" && (
          <>
            {/* 身份：归经/穴序、穴类、别名、国标条款 —— 只显示有值的行 */}
            <FactGroup title="身份">
              <FactRow label="编码" value={`${data.code}${data.meridianName ? " · " + data.meridianName : ""}`} />
              {data.categories.length > 0 && <FactRow label="穴类" value={data.categories.join("、")} />}
              {data.aliases && data.aliases.length > 0 && <FactRow label="别名" value={data.aliases.join("、")} source="甲乙经·一名X" />}
              {data.standardClause && (
                <FactRow label="国标" value={`GB/T 12346-2021 §${data.standardClause}${data.standardPage ? `（p.${data.standardPage}）` : ""}`} />
              )}
            </FactGroup>

            <FactGroup title="定位">
              {data.location && <FactRow label="部位" value={data.location.replace(/（[^）]*GB\/T[^）]*）/g, "").trim()} />}
              {data.locationSteps && data.locationSteps.length > 0 ? (
                <div data-location-steps="" style={{ display: "flex", gap: 8, fontSize: 12.5, lineHeight: 1.65, padding: "3px 0", borderBottom: "1px dashed rgba(184,134,11,0.18)" }}>
                  <span style={{ flex: "0 0 44px", color: "#8b6a20" }}>取穴步骤</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <ol style={{ margin: 0, paddingLeft: 18, color: "#3a2e1e" }}>
                      {data.locationSteps.map((s) => (
                        <li key={s.n} data-location-step={s.n} data-step-kind={s.kind}>
                          {s.kind === "posture" && <span style={{ color: "#8b2500" }}>体位：</span>}
                          {s.text}
                        </li>
                      ))}
                    </ol>
                    {(data.locationSource || data.locationPdfPage) && (
                      <div style={srcHint}>
                        {data.locationSource || "GB/T 12346-2021"}
                        {data.locationPdfPage ? `，PDF 第 ${data.locationPdfPage} 页` : ""}
                      </div>
                    )}
                  </div>
                </div>
              ) : data.locationRelations && data.locationRelations.length > 0 && (
                <FactRow label="骨度" value={data.locationRelations.slice(0, 6).join("；")} source="甲乙经/国标" />
              )}
              {data.confluent && (
                <FactRow
                  label="八脉"
                  // 配对穴（公孙配内关等）尚无原文入库，当前只显示「通某脉」
                  value={data.confluent.pairName
                    ? `通${data.confluent.vesselName}，配 ${data.confluent.pairName}（${data.confluent.pairCode}）`
                    : `通${data.confluent.vesselName}`}
                  source="八脉交会"
                />
              )}
              {data.luo && (
                <FactRow
                  label="络脉"
                  value={[data.luo.name, data.luo.connection].filter(Boolean).join("，")}
                  source="灵枢·经脉"
                />
              )}
              {data.technique && (data.technique.needle || data.technique.moxa) && (
                <FactRow
                  label="刺灸"
                  value={[data.technique.needle, data.technique.moxa].filter(Boolean).join(" · ")}
                  source={data.technique.forbidden ? "禁" : "甲乙经卷三"}
                  danger={data.technique.forbidden}
                />
              )}
            </FactGroup>
          </>
        )}

        {data.activeTab === "indications" && (
          <>
            <SectionTitle>现代主治</SectionTitle>
            {data.indicationsModern
              ? <div className="md">{data.indicationsModern}<div style={srcHint}>{data.indicationsModernSource || "WHO 2008"}{pnum(data.indicationsModernPage)}</div></div>
              : <div style={emptyHint}>无现代主治数据</div>}
            <SectionTitle>古籍主治</SectionTitle>
            {data.keyIndications && !data.keyIndications.includes("待古籍编译填充")
              ? <div className="md" dangerouslySetInnerHTML={{ __html: indicationsHtml }} />
              : <div style={emptyHint}>无古籍主治摘录</div>}
          </>
        )}

        {data.activeTab === "classics" && (
          <ClassicsPanel data={data} onClassic={onClassic} />
        )}
        {data.activeTab === "relations" && (
          <RelationPanel
            data={data}
            pointNames={pointNames}
            onRelationPoint={onRelationPoint}
            onRelationSymptom={onRelationSymptom}
            onRelationMeridian={onRelationMeridian}
            onRelationPrinciple={onRelationPrinciple}
            onRelationCombo={onRelationCombo}
          />
        )}
      </div>

      {/* 学习主循环：看完一个，接着看下一个，不离开卡片 */}
      <div style={{ display: "flex", borderTop: `1px solid ${gold}22`, flexShrink: 0 }} data-card-nav="">
        <button onClick={() => onNav?.(-1)} data-nav-prev style={navBtn} title="本经上一穴（←）">‹ 上一穴</button>
        <button onClick={() => onNav?.(1)} data-nav-next style={{ ...navBtn, borderLeft: `1px solid ${gold}22` }} title="本经下一穴（→）">下一穴 ›</button>
      </div>
    </div>
  );
}

const srcHint: React.CSSProperties = { marginTop: 4, fontSize: 10.5, color: "#6b5c44" };

/** 「第 4 穴 / 共 20 穴」——学徒需要知道自己在一条经的哪个位置 */
function seqLabel(d: PointCalloutData): string {
  if (!d.pointIndex) return "";
  return ` · 第 ${d.pointIndex} 穴${d.pointTotal ? ` / 共 ${d.pointTotal} 穴` : ""}`;
}

const navBtn: React.CSSProperties = {
  flex: 1, padding: "7px 0", border: "none", background: "transparent",
  color: "#8b6a20", cursor: "pointer", fontSize: 12,
  fontFamily: "'Noto Serif SC', 'Songti SC', serif",
};
const ROLE_LABEL: Record<string, string> = { main: "主穴", core: "主穴", repeat: "复刺", addition: "配穴", classical: "古籍" };
const emptyHint: React.CSSProperties = { fontSize: 12, color: "#6b5c44", marginBottom: 8 };

function pnum(p?: number | null): string {
  return p ? `，第 ${p} 页` : "";
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 11, color: "#8b2500", fontWeight: 600, margin: "10px 0 4px" }}>{children}</div>;
}

function FactGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 11, color: "#8b2500", fontWeight: 600, marginBottom: 3 }}>{title}</div>
      {children}
    </div>
  );
}

function FactRow({ label, value, source, danger }: { label: string; value: string; source?: string; danger?: boolean }) {
  return (
    <div style={{ display: "flex", gap: 8, fontSize: 12.5, lineHeight: 1.6, padding: "2px 0", borderBottom: "1px dashed rgba(184,134,11,0.18)" }}>
      <span style={{ flex: "0 0 44px", color: "#8b6a20" }}>{label}</span>
      <span style={{ flex: 1, color: danger ? "#8b2500" : "#3a2e1e", fontWeight: danger ? 600 : 400, wordBreak: "break-word" }}>{value}</span>
      {source && <span style={{ flex: "0 0 auto", fontSize: 10, color: danger ? "#8b2500" : "#6b5c44" }}>{source}</span>}
    </div>
  );
}

/** 古籍 tab：按书分组列出该穴条文（书名 · 卷 · 篇 + 原文） */
function ClassicsPanel({ data, onClassic }: { data: PointCalloutData; onClassic: (book?: string) => void }) {
  const rows = data.classics ?? [];
  if (!rows.length) return <div style={emptyHint}>暂无该书条文</div>;
  const order = ["针灸大成", "针灸甲乙经", "针灸资生经", "针灸聚英"];
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = groups.get(r.book) ?? [];
    list.push(r);
    groups.set(r.book, list);
  }
  const books = [...groups.keys()].sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return (
    <div>
      {books.map((book) => (
        <div key={book} style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 11.5, color: "#8b2500", fontWeight: 600, marginBottom: 3 }}>
            《{book}》<span style={{ color: "#6b5c44", fontWeight: 400 }}>· {groups.get(book)!.length} 条</span>
          </div>
          {groups.get(book)!.map((r, i) => (
            <div key={i} style={{ marginBottom: 6, paddingLeft: 8, borderLeft: "2px solid rgba(184,134,11,0.25)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {(r.volume || r.chapter) && (
                  <div style={{ fontSize: 10.5, color: "#8b6a20", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {/* 卷六 + 卷六·十四 会拼成「卷六·卷六·十四」，这里去重 */}
                    {r.chapter?.startsWith(r.volume ?? "") ? r.chapter : [r.volume, r.chapter].filter(Boolean).join("·")}
                  </div>
                )}
                {/* 每条一个入口：看的是《甲乙经》就该打开《甲乙经》，不能永远取第一本 */}
                <button
                  data-open-book={r.book}
                  title={`打开《${r.book}》原文`}
                  onClick={() => onClassic(r.book)}
                  style={{ ...gBtnSmall, marginTop: 0, padding: "1px 7px", fontSize: 10, flex: "0 0 auto" }}
                >
                  打开《{r.book}》原文
                </button>
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.65 }}>{r.excerpt}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

const gBtnSmall: React.CSSProperties = {
  marginTop: 4, padding: "3px 10px", border: "1px solid #b8860b55", borderRadius: 2,
  background: "rgba(184,134,11,0.08)", color: "#8b6a20", cursor: "pointer", fontSize: 11,
  fontFamily: "'Noto Serif SC', 'Songti SC', serif",
};

const gBtn: React.CSSProperties = {
  padding: "3px 12px", border: "1px solid #b8860b55",
  borderRadius: 2, background: "rgba(184,134,11,0.08)",
  color: "#8b6a20", cursor: "pointer", fontSize: 11,
  fontFamily: "'Noto Serif SC', 'Songti SC', serif",
};

// 关系门：每条关系是一个可点击的"门"，点击跳转到关联穴位/症状/经络/原理
function RelationPanel({ data, pointNames, onRelationPoint, onRelationSymptom, onRelationMeridian, onRelationPrinciple, onRelationCombo }: {
  data: PointCalloutData;
  pointNames?: Map<string, string>;
  onRelationPoint?: (code: string, keepHighlight?: boolean) => void;
  onRelationSymptom?: (symptom: string) => void;
  onRelationMeridian?: (id: string) => void;
  onRelationPrinciple?: (principle: string) => void;
  onRelationCombo?: (codes: string[]) => void;
}) {
  const rel = data.relations;
  const [expandedCombos, setExpandedCombos] = useState(false);
  // 归经与表里经也是关系（420 穴都有），漏算会让大量穴位显示「暂无关联关系数据」
  const hasRel = !!rel && (
    rel.combinations.length > 0 || rel.indications.length > 0 ||
    rel.principles.length > 0 || !!rel.meridian || !!rel.pairedMeridian
  );

  if (!hasRel) {
    return <div style={{ color: "#6b5c44", fontSize: 12 }}>该穴暂无关联关系数据</div>;
  }

  // 中文名优先，code 作次要小字
  const renderPointChip = (code: string) => {
    const name = pointNames?.get(code);
    return name ? (
      <>{name}<small style={{ color: "#6b5c44", marginLeft: 3 }}>{code}</small></>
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
      {/* 配伍（穴位↔穴位）：带病/证、出处、主配穴角色；默认 6 方，可展开 */}
      {rel!.combinations.length > 0 && (
        <div>
          <div style={sectionTitle}>配伍 · {rel!.combinations.length} 方</div>
          {(expandedCombos ? rel!.combinations : rel!.combinations.slice(0, 6)).map((c) => {
            const groups = new Map<string, ComboPoint[]>();
            for (const p of c.points ?? []) {
              const list = groups.get(p.role) ?? [];
              list.push(p);
              groups.set(p.role, list);
            }
            const order = ["main", "core", "repeat", "addition", "classical"];
            return (
              <div key={c.id} style={{ marginBottom: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <div style={{ fontSize: 11.5, color: "#8b2500", flex: 1 }}>{c.name}</div>
                  {(c.points?.length ?? 0) > 1 && (
                    <button
                      data-highlight-combo={c.id}
                      title="在 3D 上同时点亮这一方的全部穴位"
                      onClick={() => onRelationCombo?.((c.points ?? []).map((p) => p.code))}
                      style={{ ...chip, fontSize: 10, padding: "0 7px" }}
                    >点亮此方</button>
                  )}
                </div>
                {(c.pattern || c.sourceName) && (
                  <div style={{ fontSize: 10, color: "#6b5c44", marginBottom: 2 }}>
                    {[c.pattern, c.sourceName].filter(Boolean).join(" · ")}
                  </div>
                )}
                {[...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((role) => (
                  <div key={role} style={{ ...chipRow, marginBottom: 4 }}>
                    <span style={{ fontSize: 10, color: "#6b5c44", alignSelf: "center", minWidth: 28 }}>
                      {ROLE_LABEL[role] ?? role}
                    </span>
                    {groups.get(role)!.map((p) => (
                      <button
                        key={p.code}
                        title={p.code}
                        onClick={() => onRelationPoint?.(p.code, true)}
                        style={p.code === data.code ? { ...chip, color: "#8b2500", borderColor: "#8b250055" } : chip}
                      >
                        {renderPointChip(p.code)}{p.code === data.code ? "（本穴）" : ""}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            );
          })}
          {rel!.combinations.length > 6 && (
            <button onClick={() => setExpandedCombos(!expandedCombos)} style={{ ...chip, fontSize: 11 }}>
              {expandedCombos ? "收起" : `展开全部 ${rel!.combinations.length} 方`}
            </button>
          )}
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
