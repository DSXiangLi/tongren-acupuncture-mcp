/**
 * meridian-scroll.tsx — 经络卡（横版「经卷」，与穴位卡的竖版档案卡刻意不同）
 *
 * 为什么不做成穴位卡那样的 tab 卡：
 *   穴位卡讲的是「一个点的事实」，天生是竖版、可翻页；
 *   经络讲的是「一条线的走向 + 时辰 + 病候」，横向序列才读得出「从胸走到手」。
 *
 * 2026-11-24 改版（用户反馈「关不掉 / 不显示 / 布局不好看」）：
 *   1. 关闭按钮原为 9×16px 的文字「×」，热区过小 → 改成 26×26 方钮（实测 locator 也点不中）；
 *   2. 底栏「经络」原为图层开关，被理解成入口 → 已改为入口（见 bottom-bar.tsx），
 *      图层开关移到右上角视图组；
 *   3. 版式重排：卷首（经名+时辰+表里）／走向（起属络止）／左「病候」右「穴序」，
 *      所生病可折叠，高度随视口 `min(240px, 34vh)`。
 *
 * 数据：data://meridian-info（14 正经 + 6 奇经，含 meridian_channel 病候原文与 luo_vessels）
 * 不显示：该经没有的数据（任督无时辰/表里、奇经无十二经病候）——整块不渲染。
 */
import { useState } from "react";
import type React from "react";

export interface MeridianPointRef {
  code: string;
  name: string;
  index: number | null;
}

export interface MeridianInfo {
  id: string;
  name: string;
  shortName: string;
  hour: number | null;
  branch: string;
  pairedId: string;
  pairedName: string;
  origin: string;
  belonging: string;
  connection: string;
  junction: string;
  points: MeridianPointRef[];
  channel: { text: string; book: string; chapter: string } | null;
  luo: { name: string; pointCode: string; connection: string; excerpt: string } | null;
}

export interface VesselInfo {
  id: string;
  name: string;
  chapter: string;
  members: Array<{ code: string; name: string }>;
}

export interface MeridianInfoData {
  meridians: MeridianInfo[];
  vessels: VesselInfo[];
}

export interface MeridianScrollProps {
  /** 当前选中的经络 id（14 正经）或奇经 id（CHONG/DAI/...） */
  selectedId: string | null;
  data: MeridianInfoData | null;
  onClose: () => void;
  onSelectPoint: (code: string) => void;
  onSelectMeridian: (id: string) => void;
  leftInset: number;
  bottomInset: number;
}

const SERIF = "'Noto Serif SC', 'Songti SC', serif";
const INK = "#e8e0cd";
const MUTED = "#a1957b";
const SEAL = "#c8a86b";
const LINE = "rgba(200,168,107,0.22)";

/** 把「是動則病…是主X所生病者…」切成两段；切不开就整段显示，不硬编 */
function splitChannel(text: string): { movement: string; generated: string } {
  const m = text.match(/是主[^。]{0,10}所生病者/);
  if (!m || m.index === undefined) return { movement: text, generated: "" };
  return {
    movement: text.slice(0, m.index).trim(),
    generated: text.slice(m.index).trim(),
  };
}

export function MeridianScroll(props: MeridianScrollProps) {
  const { selectedId, data, onClose, onSelectPoint, onSelectMeridian, leftInset, bottomInset } = props;
  const [showGenerated, setShowGenerated] = useState(true);
  if (!selectedId || !data) return null;

  const mer = data.meridians.find((m) => m.id === selectedId) ?? null;
  const vessel = mer ? null : data.vessels.find((v) => v.id === selectedId) ?? null;
  if (!mer && !vessel) return null;

  const ch = mer?.channel ? splitChannel(mer.channel.text) : null;
  // 正经用 point_index（本经第 N 穴）；奇经成员没有穴序，用列表序号
  const sequence: MeridianPointRef[] = mer
    ? mer.points
    : vessel!.members.map((m, i) => ({ code: m.code, name: m.name, index: i + 1 }));
  const route = mer
    ? [
        mer.origin && `起于${mer.origin}`,
        mer.belonging && `属${mer.belonging}`,
        mer.connection && `络${mer.connection}`,
        mer.junction && `止于${mer.junction}`,
      ].filter(Boolean).join("　·　")
    : "";

  return (
    <div
      data-meridian-scroll=""
      data-meridian-id={selectedId}
      style={{
        position: "absolute", left: leftInset, right: 12, bottom: bottomInset,
        height: "min(240px, 34vh)", display: "flex", flexDirection: "column",
        background: "linear-gradient(180deg, rgba(30,28,23,0.97), rgba(21,20,17,0.98))",
        border: "1px solid rgba(200,168,107,0.3)", borderRadius: 12,
        boxShadow: "0 -8px 32px rgba(0,0,0,0.5)", backdropFilter: "blur(14px)",
        zIndex: 10, overflow: "hidden",
      }}
    >
      {/* 卷首 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 10, padding: "9px 12px 9px 14px",
        borderBottom: `1px solid ${LINE}`, flexShrink: 0,
      }}>
        <span style={{ fontFamily: SERIF, fontSize: 17, color: SEAL, letterSpacing: 1.5, whiteSpace: "nowrap" }}>
          {mer?.name ?? vessel?.name}
        </span>
        {mer && mer.hour !== null && (
          <span style={badge} title="流注时辰：该经气血最旺的时段">
            {mer.branch}时 {String(mer.hour).padStart(2, "0")}–{String((mer.hour + 2) % 24).padStart(2, "0")}
          </span>
        )}
        {mer?.pairedName && (
          <button
            style={{ ...badge, cursor: "pointer" }}
            onClick={() => onSelectMeridian(mer.pairedId)}
            title={`表里经：${mer.pairedName}（点击切换）`}
            data-paired={mer.pairedId}
          >
            表里 · {mer.pairedName}
          </button>
        )}
        <span style={{ fontSize: 11.5, color: MUTED, whiteSpace: "nowrap" }}>
          {mer ? `本经 ${mer.points.length} 穴` : `所辖 ${vessel!.members.length} 穴`}
        </span>
        <div style={{ flex: 1 }} />
        <button onClick={onClose} aria-label="关闭经络" title="关闭（Esc）" style={closeBtn} data-close="meridian">×</button>
      </div>

      {/* 走向 */}
      {route && (
        <div style={{
          padding: "6px 14px", fontSize: 11.5, color: "#cfc4ad", borderBottom: `1px dashed ${LINE}`,
          flexShrink: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
        }}>{route}</div>
      )}

      {/* 主体：左病候 / 右穴序 */}
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        <div style={{ flex: "0 0 44%", minWidth: 220, padding: "8px 14px 10px", overflowY: "auto" }}>
          {ch ? (
            <>
              <div style={label}>
                是动则病<span style={labelHint}>（经脉异常先见的症）</span>
              </div>
              <div style={quote}>{ch.movement}</div>
              {ch.generated && (
                <>
                  <button onClick={() => setShowGenerated(!showGenerated)} style={foldBtn}>
                    {showGenerated ? "▾" : "▸"} 所生病
                  </button>
                  {showGenerated && <div style={quote}>{ch.generated}</div>}
                </>
              )}
              {mer?.channel && (
                <div style={{ fontSize: 10, color: "#7d735f", marginTop: 4 }}>
                  出自《{mer.channel.book}》{mer.channel.chapter}
                </div>
              )}
            </>
          ) : mer ? (
            <div style={{ fontSize: 11.5, color: MUTED }}>该经暂无病候原文（督任不载于《灵枢·经脉》）</div>
          ) : (
            <div style={{ fontSize: 11.5, color: MUTED, lineHeight: 1.7 }}>
              奇经八脉之一。十二经的「是动/所生病」不适用于奇经，故不列。
            </div>
          )}

          {mer?.luo && (
            <>
              <div style={{ ...label, marginTop: 8 }}>络脉</div>
              <div style={{ fontSize: 11.5, color: INK, lineHeight: 1.6 }}>
                {mer.luo.name}{mer.luo.connection ? `，${mer.luo.connection}` : ""}
                <span style={{ color: MUTED }}>（{mer.luo.pointCode}）</span>
              </div>
            </>
          )}
        </div>

        <div style={{ flex: 1, minWidth: 0, padding: "8px 14px 10px", borderLeft: `1px solid ${LINE}`, overflowY: "auto" }}>
          <div style={label}>{mer ? "本经穴序（按走向）" : "所辖穴位"}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 4 }}>
            {sequence.map((p, i) => (
              <button
                key={p.code}
                onClick={() => onSelectPoint(p.code)}
                data-meridian-point={p.code}
                title={p.code}
                style={pointChip}
              >
                <span style={{ color: SEAL, fontSize: 10, marginRight: 4 }}>{p.index ?? i + 1}</span>
                {p.name}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const badge: React.CSSProperties = {
  padding: "2px 9px", borderRadius: 11, fontSize: 11.5, fontFamily: "system-ui",
  border: "1px solid rgba(200,168,107,0.38)", background: "rgba(200,168,107,0.1)", color: SEAL,
  whiteSpace: "nowrap",
};
const label: React.CSSProperties = {
  fontSize: 11, color: SEAL, fontWeight: 600, letterSpacing: 0.6, marginBottom: 3,
};
const labelHint: React.CSSProperties = {
  color: "#8a7f68", fontWeight: 400, fontSize: 10, marginLeft: 4,
};
const quote: React.CSSProperties = {
  fontFamily: SERIF, fontSize: 12.5, color: INK, lineHeight: 1.85,
  paddingLeft: 9, borderLeft: "2px solid rgba(200,168,107,0.3)", marginBottom: 4,
};
const foldBtn: React.CSSProperties = {
  border: "none", background: "transparent", color: SEAL, cursor: "pointer",
  fontSize: 11, fontWeight: 600, padding: "2px 0", letterSpacing: 0.6,
};
const pointChip: React.CSSProperties = {
  padding: "3px 8px", borderRadius: 4, cursor: "pointer", fontSize: 12, fontFamily: SERIF,
  border: "1px solid rgba(200,168,107,0.24)", background: "rgba(200,168,107,0.07)", color: INK,
  lineHeight: 1.5,
};
/** 26×26 热区：原来是 9×16 的文字 ×，实测既难点中也让 Playwright 判定不可点 */
const closeBtn: React.CSSProperties = {
  width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center",
  border: "1px solid rgba(200,168,107,0.28)", borderRadius: 6, background: "rgba(200,168,107,0.08)",
  color: "#d9cba8", cursor: "pointer", fontSize: 15, lineHeight: 1, padding: 0,
  transition: "none",
};
