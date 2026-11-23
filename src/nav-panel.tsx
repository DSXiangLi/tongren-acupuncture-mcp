/**
 * nav-panel.tsx — 穴位搜索 + 经脉导航（左边缘滑入）
 *
 * 解决的问题：421 个穴位只能靠「转到合适角度在 3D 里找」，这是最大的探索成本。
 * 这里给两条确定性的路径：
 *   1. 搜索：编码 / 拼音 / 汉字 三路命中，选中即聚焦
 *   2. 经脉：点一条经 → 独显 + 动点流，并在下方展开本经穴位（按 point_index 顺序）
 */
import { useMemo, useState } from "react";
import type { MeridianData } from "./teaching-overlay.tsx";

export interface NavPoint {
  code: string;
  name: string;
  pinyin?: string;
  meridianId: string;
  pointIndex?: number;
}

export interface NavPanelProps {
  visible: boolean;
  points: NavPoint[];
  meridians: MeridianData[];
  highlightedMeridian: string | null;
  onClose: () => void;
  onSelectPoint: (code: string) => void;
  onSelectMeridian: (id: string) => void;
}

/** 归一化搜索串：小写、去掉空格与数字之间的分隔，便于 hegu / hé gǔ / LI4 都能命中 */
function norm(s: string): string {
  return (s ?? "").toLowerCase().replace(/[\s\-_/]/g, "");
}

/** 把「hegu」这类拼音串和带声调的拼音对齐（去掉非字母数字） */
function normPinyin(s: string | undefined): string {
  return norm(s ?? "").normalize("NFD").replace(/[^a-z0-9]/g, "");
}

export function NavPanel(props: NavPanelProps) {
  const { visible, points, meridians, highlightedMeridian, onClose, onSelectPoint, onSelectMeridian } = props;
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(highlightedMeridian);

  const byMeridian = useMemo(() => {
    const map = new Map<string, NavPoint[]>();
    for (const p of points) {
      const list = map.get(p.meridianId) ?? [];
      list.push(p);
      map.set(p.meridianId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.pointIndex ?? 0) - (b.pointIndex ?? 0));
    }
    return map;
  }, [points]);

  const results = useMemo(() => {
    const q = norm(query);
    if (!q) return null;
    const qPinyin = normPinyin(query);
    const scored: Array<{ p: NavPoint; rank: number }> = [];
    for (const p of points) {
      const code = norm(p.code);
      const name = norm(p.name);
      const py = normPinyin(p.pinyin);
      let rank = -1;
      if (code === q) rank = 0;
      else if (name === q) rank = 1;
      else if (py && py === qPinyin) rank = 2;
      else if (name.includes(q)) rank = 3;
      else if (code.includes(q)) rank = 4;
      else if (py && qPinyin.length >= 2 && py.includes(qPinyin)) rank = 5;
      if (rank >= 0) scored.push({ p, rank });
    }
    scored.sort((a, b) => a.rank - b.rank || a.p.code.localeCompare(b.p.code));
    return scored.slice(0, 40).map((s) => s.p);
  }, [query, points]);

  if (!visible) return null;

  const rowBase: React.CSSProperties = {
    textAlign: "left", cursor: "pointer", fontFamily: "system-ui",
    borderRadius: 6, border: "1px solid transparent", background: "transparent",
    color: "#cfd6e2", fontSize: 13, padding: "7px 10px", width: "100%",
  };

  const active: React.CSSProperties = {
    ...rowBase,
    background: "rgba(101,217,235,0.14)",
    borderColor: "rgba(101,217,235,0.45)",
    color: "#9fe8f5",
  };

  return (
    <div
      style={{
        position: "absolute", top: 0, left: 0, height: "100%", width: 272,
        background: "rgba(22,22,40,0.97)", borderRight: "1px solid rgba(101,217,235,0.25)",
        boxShadow: "4px 0 24px rgba(0,0,0,0.45)", zIndex: 12,
        display: "flex", flexDirection: "column", backdropFilter: "blur(16px)",
      }}
      data-nav-panel="1"
    >
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "12px 14px", borderBottom: "1px solid rgba(255,255,255,0.08)", flexShrink: 0,
      }}>
        <span style={{ color: "#65d9eb", fontSize: 14, fontWeight: 600 }}>查找穴位 / 经脉</span>
        <button onClick={onClose} style={{ border: "none", background: "transparent", color: "#888", cursor: "pointer", fontSize: 18 }}>×</button>
      </div>

      <div style={{ padding: "12px 12px 8px", flexShrink: 0 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索穴位：合谷 / hegu / LI4"
          style={{
            width: "100%", boxSizing: "border-box", padding: "8px 10px",
            borderRadius: 8, border: "1px solid rgba(101,217,235,0.25)",
            background: "rgba(255,255,255,0.05)", color: "#e6edf5",
            fontSize: 13, outline: "none", fontFamily: "system-ui",
          }}
        />
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "4px 10px 16px" }}>
        {results ? (
          <>
            <div style={{ fontSize: 11.5, color: "#7f8899", padding: "6px 4px 8px" }}>
              {results.length > 0 ? `命中 ${results.length} 个穴位` : "没有匹配的穴位，试试编码（LI4）或拼音（hegu）"}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {results.map((p) => (
                <button key={p.code} onClick={() => onSelectPoint(p.code)} style={rowBase} data-nav-point={p.code}>
                  <span style={{ color: p.code === results[0].code ? "#9fe8f5" : undefined }}>{p.name}</span>
                  <span style={{ color: "#7f8899", fontSize: 11, marginLeft: 6 }}>{p.code}</span>
                  <span style={{ color: "#5f6878", fontSize: 11, marginLeft: 6 }}>
                    {meridians.find((m) => m.id === p.meridianId)?.name ?? p.meridianId}
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {meridians.map((m) => {
              const list = byMeridian.get(m.id) ?? [];
              const open = expanded === m.id || highlightedMeridian === m.id;
              return (
                <div key={m.id}>
                  <button
                    onClick={() => { setExpanded(open ? null : m.id); onSelectMeridian(m.id); }}
                    style={highlightedMeridian === m.id ? { ...active, display: "flex", justifyContent: "space-between" } : { ...rowBase, display: "flex", justifyContent: "space-between" }}
                    data-nav-meridian={m.id}
                  >
                    <span>
                      <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, background: m.color, marginRight: 8 }} />
                      {m.name}
                    </span>
                    <span style={{ color: "#7f8899", fontSize: 11 }}>{list.length}</span>
                  </button>
                  {open && (
                    <div style={{ padding: "2px 0 6px 14px", display: "flex", flexWrap: "wrap", gap: 4 }}>
                      {list.map((p) => (
                        <button
                          key={p.code}
                          onClick={() => onSelectPoint(p.code)}
                          title={p.code}
                          style={{
                            padding: "3px 8px", borderRadius: 12, cursor: "pointer",
                            border: "1px solid rgba(255,255,255,0.1)",
                            background: "rgba(255,255,255,0.04)", color: "#b9c2d0",
                            fontSize: 11.5, fontFamily: "system-ui",
                          }}
                          data-nav-point={p.code}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
