/**
 * browse-panel.tsx — 左侧「浏览」抽屉（B1）
 *
 * 一个入口、五个视角，互斥切换：
 *   症状 / 指南 / 部位 / 经络 / 穴位
 *
 * 设计依据：docs/progress/2026-11-24-穴位卡与导航重构-设计与数据确认.md §Q6
 * 数据门：四段只用「当前已有数据」——
 *   症状 = relations.symptoms（当前 7 个，不造假分类）
 *   部位 = regions.json（9 区 + 每区穴数）
 *   经络 = MERIDIAN_DATA（14 正经；奇经 6 条待 vessel_members 接线，B6 再上）
 *   穴位 = pointDetails（编码/名/拼音）
 * 不含：别名、特定穴、神经、刺灸法（无数据 → 不做界面）。
 */
import { useEffect, useMemo, useState } from "react";
import type { RelationsData, DiseaseRef } from "./relations.ts";
import type { MeridianData } from "./teaching-overlay.tsx";
import type { GuidelineItem } from "./guideline-card.tsx";


export type BrowseLens = "symptom" | "guideline" | "region" | "meridian" | "point";

/** 浏览列表用的最小穴位视图（编码/名/拼音/归经/穴序） */
export interface NavPoint {
  code: string;
  name: string;
  pinyin?: string;
  meridianId: string;
  pointIndex?: number;
  /** 别名（甲乙经「一名X」），参与搜索 */
  aliases?: string[];
  /** standard / extra：奇穴要在浏览里单独成组 */
  catalog?: string;
}

export interface RegionRow { id: string; name: string; count: number }

export interface BrowsePanelProps {
  visible: boolean;
  lens: BrowseLens;
  onLens: (lens: BrowseLens) => void;
  onClose: () => void;

  relations: RelationsData | null;
  pointNames?: Map<string, string>;
  onSelectSymptom: (symptom: string) => void;
  scopeSymptom: string | null;
  /** 古籍病名（combinations）：点开高亮该方穴位 */
  onSelectDisease: (id: string) => void;
  scopeDisease: string | null;

  /** 现代循证指南（data://clinical-guidelines） */
  guidelines?: GuidelineItem[] | null;
  guidelineDiseases?: string[];
  onSelectGuideline?: (id: string) => void;
  scopeGuideline?: string | null;

  regions: { regions: RegionRow[]; byPoint: Record<string, string> } | null;
  scopeRegion: string | null;
  onSelectRegion: (id: string | null) => void;

  meridians: MeridianData[];
  /** 奇经八脉（data://meridian-info.vessels，6 条） */
  vessels?: Array<{ id: string; name: string; members: Array<{ code: string; name: string }> }>;
  /** 十五络脉（data://meridian-info.luoVessels，15 条） */
  luoVessels?: Array<{ id: string; name: string; parentMeridian: string; pointCode: string; pointName: string; connection: string }>;
  highlightedMeridian: string | null;
  onSelectMeridian: (id: string) => void;
  soloMeridian: boolean;
  onToggleSolo: () => void;

  points: NavPoint[];
  onSelectPoint: (code: string) => void;
  /** 自测进行中：列表只读，避免点穴名等于给答案 */
  locked: boolean;
}

const LENS_LABEL: Record<BrowseLens, string> = {
  symptom: "症状", guideline: "指南", region: "部位", meridian: "经络", point: "穴位",
};

function norm(s: string): string {
  return (s ?? "").toLowerCase().replace(/[\s\-_/]/g, "");
}
function normPinyin(s: string | undefined): string {
  // 先小写再去符号：否则 "Hegu" 的首字母 H 会被 [^a-z0-9] 吃掉（只剩 "egu"）
  return (s ?? "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
}

export function BrowsePanel(props: BrowsePanelProps) {
  const {
    visible, lens, onLens, onClose, relations, pointNames, onSelectSymptom, scopeSymptom,
    onSelectDisease, scopeDisease,
    regions, scopeRegion, onSelectRegion, meridians, vessels = [], luoVessels = [],
    guidelines = null, guidelineDiseases = [], onSelectGuideline, scopeGuideline = null,
    highlightedMeridian, onSelectMeridian, soloMeridian, onToggleSolo, points, onSelectPoint, locked,
  } = props;

  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(highlightedMeridian);
  /** 指南视角：当前展开的病种 */
  const [expandedDisease, setExpandedDisease] = useState<string | null>(null);
  /** 经络视角的分类：十二正经 / 任督二脉 / 奇经八脉 / 十五络脉 */
  const [cat, setCat] = useState<"jing" | "rendu" | "vessel" | "luo">("jing");
  // 从别处选中的是奇经时，列表自动切到对应分类（否则「选中的东西不在列表里」像坏了）
  useEffect(() => {
    if (!highlightedMeridian) return;
    if (meridians.some((m) => m.id === highlightedMeridian)) {
      setCat(highlightedMeridian === "CV" || highlightedMeridian === "GV" ? "rendu" : "jing");
      setExpanded(highlightedMeridian);
    } else if (vessels.some((v) => v.id === highlightedMeridian)) {
      setCat("vessel");
    }
  }, [highlightedMeridian, meridians, vessels]);

  const byMeridian = useMemo(() => {
    const map = new Map<string, NavPoint[]>();
    for (const p of points) {
      const list = map.get(p.meridianId) ?? [];
      list.push(p);
      map.set(p.meridianId, list);
    }
    for (const list of map.values()) list.sort((a, b) => (a.pointIndex ?? 0) - (b.pointIndex ?? 0));
    return map;
  }, [points]);

  /** 经外奇穴：按 EX-HN / EX-UE / EX-LE / EX-B 等归组（14 经列表里看不到它们） */
  const extraGroups = useMemo(() => {
    const map = new Map<string, NavPoint[]>();
    for (const p of points) {
      if (p.catalog !== "extra") continue;
      const key = p.meridianId || "EX";
      (map.get(key) ?? map.set(key, []).get(key)!).push(p);
    }
    return [...map.entries()].map(([id, list]) => ({ id, list }));
  }, [points]);

  const searchHits = useMemo(() => {
    const q = norm(query);
    const qp = normPinyin(query);
    if (!q) return null;
    const byCode = points.filter((p) => norm(p.code).includes(q));
    const byName = points.filter((p) => !byCode.includes(p) && p.name.includes(query.trim()));
    const byPinyin = points.filter(
      (p) => !byCode.includes(p) && !byName.includes(p) && qp.length > 0 && normPinyin(p.pinyin).includes(qp),
    );
    const byAlias = points.filter(
      (p) => !byCode.includes(p) && !byName.includes(p) && !byPinyin.includes(p)
        && (p.aliases ?? []).some((a) => a.includes(query.trim())),
    );
    return {
      byCode, byName, byPinyin, byAlias,
      total: byCode.length + byName.length + byPinyin.length + byAlias.length,
    };
  }, [query, points]);

  // 跨视角搜索：症状名 / 经络名也参与命中
  const symptomHits = useMemo(() => {
    const q = query.trim();
    if (!q) return [] as string[];
    return Object.keys(relations?.symptoms ?? {}).filter((s) => s.includes(q));
  }, [query, relations]);

  /** 部位视角：选中某区后要能看见「这区有哪几个穴」，不能只有一个 chip 和 3D 上的点 */
  const regionPoints = useMemo(() => {
    if (!scopeRegion || !regions) return [] as NavPoint[];
    return points.filter((p) => regions.byPoint[p.code] === scopeRegion);
  }, [scopeRegion, regions, points]);

  if (!visible) return null;

  const rowStyle = (active: boolean): React.CSSProperties => ({
    display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8,
    width: "100%", padding: "7px 10px", marginBottom: 4, cursor: locked ? "not-allowed" : "pointer",
    borderRadius: 6, fontSize: 13, fontFamily: "system-ui", textAlign: "left",
    border: `1px solid ${active ? "rgba(101,217,235,0.55)" : "rgba(255,255,255,0.08)"}`,
    background: active ? "rgba(101,217,235,0.18)" : "rgba(255,255,255,0.03)",
    color: active ? "#9fe8f5" : "#c9d2e0", opacity: locked ? 0.55 : 1,
  });

  const groupLabel: React.CSSProperties = {
    color: "#8a93a8", fontSize: 11.5, fontWeight: 600, margin: "2px 0 6px",
  };
  const emptyText: React.CSSProperties = { color: "#8a93a8", fontSize: 12, marginBottom: 8 };
  const ROLE_LABEL: Record<string, string> = {
    main: "主穴", core: "主穴", repeat: "复刺", addition: "配穴", classical: "古籍",
  };

  const chip = (active: boolean): React.CSSProperties => ({
    padding: "5px 10px", borderRadius: 14, cursor: locked ? "not-allowed" : "pointer", fontSize: 12.5,
    fontFamily: "system-ui",
    border: `1px solid ${active ? "rgba(101,217,235,0.6)" : "rgba(255,255,255,0.12)"}`,
    background: active ? "rgba(101,217,235,0.2)" : "rgba(255,255,255,0.04)",
    color: active ? "#65d9eb" : "#b9c2d0", opacity: locked ? 0.55 : 1,
  });

  const symptoms = Object.keys(relations?.symptoms ?? {}).filter((s) => !query.trim() || s.includes(query.trim()));
  const currentSymptom = scopeSymptom ? relations?.symptoms?.[scopeSymptom] : null;
  const diseases: DiseaseRef[] = (relations?.diseases ?? []).filter(
    (d) => !query.trim() || d.nameSimp.includes(query.trim()) || String((d as any).name ?? "").includes(query.trim()),
  );
  const currentDisease = scopeDisease ? diseases.find((d) => d.id === scopeDisease) ?? null : null;

  return (
    <div style={{
      position: "absolute", top: 0, left: 0, height: "100%", width: 272,
      background: "rgba(26,26,46,0.97)", borderRight: "1px solid rgba(101,217,235,0.28)",
      boxShadow: "4px 0 24px rgba(0,0,0,0.4)", zIndex: 12, display: "flex", flexDirection: "column",
      backdropFilter: "blur(16px)",
    }} data-browse-panel="">
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "10px 14px", borderBottom: "1px solid rgba(255,255,255,0.08)", flexShrink: 0,
      }}>
        <span style={{ color: "#65d9eb", fontSize: 15, fontWeight: 600 }}>浏览</span>
        <button onClick={onClose} aria-label="关闭" style={{ border: "none", background: "transparent", color: "#888", cursor: "pointer", fontSize: 18 }}>×</button>
      </div>

      {/* 四视角切换 */}
      <div style={{ display: "flex", gap: 4, padding: "10px 12px 6px", flexWrap: "wrap", flexShrink: 0 }}>
        {(Object.keys(LENS_LABEL) as BrowseLens[]).map((l) => (
          <button key={l} onClick={() => onLens(l)} style={chip(lens === l)} data-lens={l}>{LENS_LABEL[l]}</button>
        ))}
      </div>

      {/* 跨视角搜索 */}
      <div style={{ padding: "6px 12px 10px", flexShrink: 0 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="编码 / 穴名 / 拼音 / 别名"
          style={{
            width: "100%", boxSizing: "border-box", padding: "6px 9px", fontSize: 12.5,
            borderRadius: 6, border: "1px solid rgba(255,255,255,0.14)",
            background: "rgba(255,255,255,0.05)", color: "#dfe6f2", outline: "none", fontFamily: "system-ui",
          }}
        />
        {/* 跨视角命中：不夺焦。搜索原本会把视角强行切到「穴位」，
            用户在症状视角搜病名会被踢走；现在只报命中，点哪一项才切到哪个视角。 */}
        {query.trim() && lens !== "point" && searchHits && searchHits.total > 0 && (
          <div style={{ marginTop: 6 }} data-search-cross="">
            <div style={{ color: "#8a93a8", fontSize: 11, marginBottom: 3 }}>
              穴位命中 {searchHits.total}
              <button onClick={() => onLens("point")} style={{ ...chip(false), padding: "0 8px", marginLeft: 6, fontSize: 10.5 }}>
                在「穴位」里看全部
              </button>
            </div>
            {[...searchHits.byCode, ...searchHits.byName, ...searchHits.byPinyin, ...searchHits.byAlias]
              .filter((p, i, a) => a.findIndex((x) => x.code === p.code) === i)
              .slice(0, 8)
              .map((p) => (
                <button key={p.code} onClick={() => !locked && onSelectPoint(p.code)} style={{ ...rowStyle(false), marginBottom: 2 }} data-browse-point={p.code}>
                  <span>{p.name}</span><span style={{ fontSize: 11, color: "#7c869b" }}>{p.code}</span>
                </button>
              ))}
          </div>
        )}
        {query.trim() && lens !== "symptom" && symptomHits.length > 0 && (
          <div style={{ marginTop: 6, color: "#8a93a8", fontSize: 11 }} data-search-cross-symptom="">
            症状命中 {symptomHits.length}：
            {symptomHits.slice(0, 5).map((s) => (
              <button key={s} onClick={() => onLens("symptom")} style={{ ...chip(false), padding: "0 8px", marginLeft: 4, fontSize: 10.5 }}>{s}</button>
            ))}
          </div>
        )}
      </div>

      <div style={{ overflowY: "auto", flex: 1, padding: "0 12px 16px" }}>
        {/* ---- 症状：常见症状（手写 7）+ 古籍病名（DB 143）两组 ---- */}
        {lens === "symptom" && (
          <>
            <div style={groupLabel}>常见症状 · {symptoms.length}</div>
            {symptoms.length === 0 && <div style={emptyText}>暂无症状数据</div>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {symptoms.map((s) => (
                <button key={s} onClick={() => !locked && onSelectSymptom(s)} style={chip(scopeSymptom === s)} data-symptom={s}>{s}</button>
              ))}
            </div>
            {currentSymptom && (
              <div style={{ marginTop: 10 }}>
                <div style={{ color: "#8a93a8", fontSize: 11.5, marginBottom: 6 }}>
                  {scopeSymptom} · {currentSymptom.points.length} 穴
                </div>
                {currentSymptom.points.map((code) => (
                  <button key={code} onClick={() => !locked && onSelectPoint(code)} style={rowStyle(false)} data-browse-point={code}>
                    <span>{pointNames?.get(code) ?? code}</span>
                    <span style={{ color: "#7c869b", fontSize: 11 }}>{code}</span>
                  </button>
                ))}
              </div>
            )}

            <div style={{ ...groupLabel, marginTop: 14 }}>
              古籍病名 · {diseases.length} 方
              <span style={{ color: "#6f7a8c", fontWeight: 400 }}>　《大成》卷九等</span>
            </div>
            {diseases.length === 0 && <div style={emptyText}>暂无病名数据</div>}
            <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 6, padding: 4 }}>
              {diseases.map((d) => (
                <button
                  key={d.id}
                  onClick={() => !locked && onSelectDisease(d.id)}
                  style={{ ...rowStyle(scopeDisease === d.id), marginBottom: 2 }}
                  data-disease={d.id}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.nameSimp}</span>
                  <span style={{ color: "#7c869b", fontSize: 10.5, flex: "0 0 auto" }}>{d.points.length} 穴</span>
                </button>
              ))}
            </div>
            {currentDisease && (
              <div style={{ marginTop: 10 }}>
                <div style={{ color: "#c8a86b", fontSize: 11.5, marginBottom: 2 }}>
                  {currentDisease.nameSimp} · {currentDisease.points.length} 穴
                </div>
                {currentDisease.sourceName && (
                  <div style={{ color: "#8a93a8", fontSize: 10.5, marginBottom: 6 }}>{currentDisease.sourceName}</div>
                )}
                {currentDisease.points.map((p) => (
                  <button key={p.code} onClick={() => !locked && onSelectPoint(p.code)} style={rowStyle(false)} data-browse-point={p.code}>
                    <span>{pointNames?.get(p.code) ?? p.code}</span>
                    <span style={{ color: "#7c869b", fontSize: 10.5 }}>
                      {ROLE_LABEL[p.role] ?? p.role}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* ---- 指南（现代循证，按病种分组） ---- */}
        {lens === "guideline" && (
          <>
            <div style={groupLabel}>
              循证指南 · {guidelines?.length ?? 0} 条
              <span style={{ color: "#6f7a8c", fontWeight: 400 }}>　{guidelineDiseases.length} 个病种 · Acu-EBG</span>
            </div>
            {!guidelines?.length && <div style={emptyText}>指南数据未加载</div>}
            {guidelineDiseases.map((d) => {
              const list = (guidelines ?? []).filter((g) => g.diseaseModern === d);
              const open = expandedDisease === d;
              const active = list.some((g) => g.id === scopeGuideline);
              return (
                <div key={d} style={{ marginBottom: 4 }}>
                  <button
                    onClick={() => setExpandedDisease(open ? null : d)}
                    style={{ ...rowStyle(active), width: "100%" }}
                    data-guideline-disease={d}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {open ? "▾ " : "▸ "}{d}
                    </span>
                    <span style={{ color: "#7c869b", fontSize: 10.5, flex: "0 0 auto" }}>{list.length} 条</span>
                  </button>
                  {open && list.map((g) => (
                    <button
                      key={g.id}
                      onClick={() => onSelectGuideline?.(g.id)}
                      style={{ ...rowStyle(scopeGuideline === g.id), marginLeft: 10, marginTop: 2, width: "calc(100% - 10px)" }}
                      data-guideline={g.id}
                      data-has-points={g.points.length > 0 ? "1" : "0"}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {g.intervention || "针灸"}{g.points.length ? ` · ${g.points.length} 穴` : " · 总论"}
                      </span>
                      {g.grade && (
                        <span style={{ color: "#8b6a20", fontSize: 10, flex: "0 0 auto" }}>{g.grade}</span>
                      )}
                    </button>
                  ))}
                </div>
              );
            })}
          </>
        )}

        {/* ---- 部位 ---- */}
        {lens === "region" && (
          <>
            {!regions && <div style={{ color: "#ff8a8a", fontSize: 12 }}>区域数据未加载</div>}
            {regions && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <button onClick={() => !locked && onSelectRegion(null)} style={chip(!scopeRegion)}>全部</button>
                {regions.regions.map((r) => (
                  <button key={r.id} onClick={() => !locked && onSelectRegion(scopeRegion === r.id ? null : r.id)} style={chip(scopeRegion === r.id)}>
                    {r.name}
                    <span style={{ opacity: 0.5, marginLeft: 4, fontSize: 11 }}>{r.count}</span>
                  </button>
                ))}
              </div>
            )}
            {regions && scopeRegion && (
              <div style={{ marginTop: 10 }} data-region-points="">
                <div style={{ color: "#8a93a8", fontSize: 11.5, marginBottom: 4 }}>
                  {regions.regions.find((r) => r.id === scopeRegion)?.name ?? scopeRegion} · {regionPoints.length} 穴
                </div>
                {regionPoints.length === 0 && <div style={emptyText}>该区暂无归经穴位</div>}
                {regionPoints.map((p) => (
                  <button key={p.code} onClick={() => !locked && onSelectPoint(p.code)} style={{ ...rowStyle(false), marginBottom: 2 }} data-browse-point={p.code}>
                    <span>{p.name}</span>
                    <span style={{ fontSize: 11, color: "#7c869b" }}>{p.code}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {lens === "meridian" && (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 8 }}>
              {([
                ["jing", `十二正经 ${meridians.filter((m) => m.id !== "CV" && m.id !== "GV").length}`],
                ["rendu", `任督二脉 ${meridians.filter((m) => m.id === "CV" || m.id === "GV").length}`],
                ["vessel", `奇经八脉 ${vessels.length}`],
                ["luo", `十五络脉 ${luoVessels.length}`],
              ] as const).map(([key, label]) => (
                <button key={key} onClick={() => setCat(key)} style={chip(cat === key)} data-mercat={key}>{label}</button>
              ))}
            </div>

            {highlightedMeridian && cat !== "luo" && (
              <button onClick={() => !locked && onToggleSolo()} style={rowStyle(soloMeridian)}>
                <span>只显示本经</span>
                <span style={{ fontSize: 11, color: "#8a93a8" }}>{soloMeridian ? "开" : "关"}</span>
              </button>
            )}

            {cat !== "luo" && meridians
              .filter((m) => (cat === "rendu" ? m.id === "CV" || m.id === "GV" : cat === "jing" ? m.id !== "CV" && m.id !== "GV" : false))
              .map((m) => {
                const list = byMeridian.get(m.id) ?? [];
                const open = expanded === m.id;
                return (
                  <div key={m.id} style={{ marginBottom: 4 }}>
                    <button
                      onClick={() => {
                        if (locked) return;
                        setExpanded(open ? null : m.id);
                        onSelectMeridian(m.id);
                      }}
                      style={rowStyle(highlightedMeridian === m.id)}
                      data-meridian={m.id}
                    >
                      <span><span style={{ color: m.color, marginRight: 6 }}>●</span>{m.name}</span>
                      <span style={{ fontSize: 11, color: "#8a93a8" }}>{list.length}</span>
                    </button>
                    {open && list.map((p) => (
                      <button key={p.code} onClick={() => !locked && onSelectPoint(p.code)} style={{ ...rowStyle(false), marginLeft: 10, width: "calc(100% - 10px)" }} data-browse-point={p.code}>
                        <span>{p.name}</span>
                        <span style={{ fontSize: 11, color: "#7c869b" }}>{p.code}</span>
                      </button>
                    ))}
                  </div>
                );
              })}

            {cat === "vessel" && (
              <>
                {vessels.length === 0 && <div style={emptyText}>奇经数据未加载</div>}
                {vessels.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => !locked && onSelectMeridian(v.id)}
                    style={rowStyle(highlightedMeridian === v.id)}
                    data-vessel={v.id}
                  >
                    <span>{v.name}</span>
                    <span style={{ fontSize: 11, color: "#8a93a8" }}>{v.members.length} 穴</span>
                  </button>
                ))}
              </>
            )}

            {cat === "luo" && (
              <>
                {luoVessels.length === 0 && <div style={emptyText}>络脉数据未加载</div>}
                {luoVessels.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => !locked && onSelectPoint(l.pointCode)}
                    style={rowStyle(false)}
                    data-luo={l.id}
                    title={`${l.name}：${l.connection}（络穴 ${l.pointName} ${l.pointCode}）`}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.name}</span>
                    <span style={{ fontSize: 10.5, color: "#7c869b", flex: "0 0 auto" }}>
                      {l.pointName} {l.pointCode}
                    </span>
                  </button>
                ))}
              </>
            )}
          </>
        )}

        {/* ---- 穴位 ---- */}
        {lens === "point" && (
          <>
            {searchHits && (
              <>
                {searchHits.total === 0 && <div style={{ color: "#8a93a8", fontSize: 12 }}>没有匹配的穴位</div>}
                {[["编码", searchHits.byCode], ["穴名", searchHits.byName], ["拼音", searchHits.byPinyin], ["别名", searchHits.byAlias]].map(([label, list]) => (
                  (list as NavPoint[]).length > 0 && (
                    <div key={label as string} style={{ marginBottom: 10 }}>
                      <div style={{ color: "#8a93a8", fontSize: 11.5, margin: "4px 0 5px" }}>{label as string} {(list as NavPoint[]).length}</div>
                      {(list as NavPoint[]).map((p) => (
                        <button key={p.code} onClick={() => !locked && onSelectPoint(p.code)} style={rowStyle(false)} data-browse-point={p.code}>
                          <span>{p.name}</span><span style={{ fontSize: 11, color: "#7c869b" }}>{p.code}</span>
                        </button>
                      ))}
                    </div>
                  )
                ))}
              </>
            )}
            {!searchHits && meridians.map((m) => {
              const list = byMeridian.get(m.id) ?? [];
              if (!list.length) return null;
              return (
                <div key={m.id} style={{ marginBottom: 8 }}>
                  <div style={{ color: m.color, fontSize: 11.5, margin: "6px 0 4px" }}>{m.name} · {list.length}</div>
                  {list.map((p) => (
                    <button key={p.code} onClick={() => !locked && onSelectPoint(p.code)} style={rowStyle(false)} data-browse-point={p.code}>
                      <span>{p.name}</span><span style={{ fontSize: 11, color: "#7c869b" }}>{p.code}</span>
                    </button>
                  ))}
                </div>
              );
            })}
            {!searchHits && extraGroups.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div style={{ color: "#c8a86b", fontSize: 11.5, margin: "10px 0 4px" }}>
                  经外奇穴 · {extraGroups.reduce((n, g) => n + g.list.length, 0)}
                </div>
                {extraGroups.map((g) => (
                  <div key={g.id} style={{ marginBottom: 6 }}>
                    <div style={{ color: "#9a8a70", fontSize: 10.5, margin: "4px 0 2px" }}>{g.id}</div>
                    {g.list.map((p) => (
                      <button key={p.code} onClick={() => !locked && onSelectPoint(p.code)} style={rowStyle(false)} data-browse-point={p.code}>
                        <span>{p.name}</span><span style={{ fontSize: 11, color: "#7c869b" }}>{p.code}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
