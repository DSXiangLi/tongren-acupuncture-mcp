/**
 * meridian-scroll.tsx — 经络卡（横版「经卷」，与穴位卡的竖版档案卡刻意不同）
 *
 * 为什么不做成穴位卡那样的 tab 卡：
 *   穴位卡讲的是「一个点的事实」，天生是竖版、可翻页；
 *   经络讲的是「一条线的走向 + 时辰 + 病候」，横向序列才读得出「从头走到脚」。
 *   所以这里做成底部一条横卷：左边是这条经的自述（时辰/表里/属络/病候原文），
 *   右边是按顺序排开的本经穴位，点一个穴位直接开卡。
 *
 * 数据：data://meridian-info（14 正经 + 6 奇经，含 meridian_channel 病候原文与 luo_vessels）
 * 不显示：该经没有的数据（任督无时辰/表里、奇经无十二经病候）——整块不渲染。
 */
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
  /** 左侧被浏览抽屉占用时的缩进 */
  leftInset: number;
  bottomInset: number;
}

const SERIF = "'Noto Serif SC', 'Songti SC', serif";
const INK = "#e6ddc9";
const MUTED = "#a99b7e";
const SEAL = "#c8a86b";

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
  if (!selectedId || !data) return null;

  const mer = data.meridians.find((m) => m.id === selectedId) ?? null;
  const vessel = mer ? null : data.vessels.find((v) => v.id === selectedId) ?? null;
  if (!mer && !vessel) return null;

  const ch = mer?.channel ? splitChannel(mer.channel.text) : null;
  // 正经用 point_index（本经第 N 穴）；奇经成员没有穴序，用列表序号
  const sequence: MeridianPointRef[] = mer
    ? mer.points
    : vessel!.members.map((m, i) => ({ code: m.code, name: m.name, index: i + 1 }));

  return (
    <div
      data-meridian-scroll=""
      data-meridian-id={selectedId}
      style={{
        position: "absolute", left: leftInset, right: 12, bottom: bottomInset,
        // 高度跟视口走：900×600 下固定 216 会吃掉三分之一屏
        height: "min(216px, 32vh)", display: "flex", flexDirection: "column",
        background: "linear-gradient(180deg, rgba(28,26,22,0.96), rgba(20,19,16,0.97))",
        border: "1px solid rgba(200,168,107,0.28)", borderRadius: 10,
        boxShadow: "0 -6px 28px rgba(0,0,0,0.45)", backdropFilter: "blur(14px)",
        zIndex: 10, overflow: "hidden",
      }}
    >
      {/* 卷首：经名 + 时辰 + 表里 + 关闭 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 10, padding: "8px 12px",
        borderBottom: "1px solid rgba(200,168,107,0.18)", flexShrink: 0,
      }}>
        <span style={{ fontFamily: SERIF, fontSize: 16, color: SEAL, letterSpacing: 1 }}>
          {mer?.name ?? vessel?.name}
        </span>
        {mer && mer.hour !== null && (
          <span style={badge} title="流注时辰">
            {mer.branch}时 · {String(mer.hour).padStart(2, "0")}–{String((mer.hour + 2) % 24).padStart(2, "0")} 点
          </span>
        )}
        {mer?.pairedName && (
          <button
            style={{ ...badge, cursor: "pointer" }}
            onClick={() => onSelectMeridian(mer.pairedId)}
            title="表里经"
            data-paired={mer.pairedId}
          >
            表里 · {mer.pairedName}
          </button>
        )}
        <span style={{ fontSize: 11, color: MUTED }}>
          {mer ? `本经 ${mer.points.length} 穴` : `所辖 ${vessel!.members.length} 穴`}
        </span>
        <div style={{ flex: 1 }} />
        <button onClick={onClose} aria-label="关闭经络" style={closeBtn}>×</button>
      </div>

      <div style={{ display: "flex", gap: 14, padding: "8px 12px 10px", overflow: "hidden", flex: 1 }}>
        {/* 左：这条经的自述 */}
        <div style={{ flex: "1 1 46%", display: "flex", flexDirection: "column", gap: 6, overflowY: "auto", minWidth: 0 }}>
          {mer && (mer.origin || mer.belonging || mer.connection || mer.junction) && (
            <div style={{ fontSize: 11.5, color: INK, lineHeight: 1.6 }}>
              {[mer.origin && `起于${mer.origin}`, mer.belonging && `属${mer.belonging}`,
                mer.connection && `络${mer.connection}`, mer.junction && `止于${mer.junction}`]
                .filter(Boolean).join(" · ")}
            </div>
          )}

          {ch && (
            <div>
              <div style={sectionLabel}>是动则病</div>
              <div style={quote}>{ch.movement}</div>
              {ch.generated && (
                <>
                  <div style={{ ...sectionLabel, marginTop: 6 }}>所生病</div>
                  <div style={quote}>{ch.generated}</div>
                </>
              )}
              {mer?.channel && (
                <div style={{ fontSize: 10, color: MUTED, marginTop: 2 }}>
                  《{mer.channel.book}》{mer.channel.chapter}
                </div>
              )}
            </div>
          )}

          {mer?.luo && (
            <div>
              <div style={sectionLabel}>络脉</div>
              <div style={{ fontSize: 11.5, color: INK }}>
                {mer.luo.name}
                {mer.luo.connection ? `，${mer.luo.connection}` : ""}
                <span style={{ color: MUTED }}>（{mer.luo.pointCode}）</span>
              </div>
            </div>
          )}

          {vessel && (
            <div style={{ fontSize: 11.5, color: MUTED, lineHeight: 1.6 }}>
              奇经八脉之一。{vessel.chapter && /第|篇|卷/.test(vessel.chapter) ? `出处：${vessel.chapter}。` : ""}
              十二经的「是动/所生病」不适用于奇经，这里不显示该段。
            </div>
          )}
        </div>

        {/* 右：走向序列（按本经穴序排开，横向读就是走行方向） */}
        <div style={{ flex: "1 1 54%", minWidth: 0, display: "flex", flexDirection: "column" }}>
          <div style={sectionLabel}>{mer ? "本经穴序（按走向）" : "所辖穴位"}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, overflowY: "auto", paddingRight: 4 }}>
            {sequence.map((p, i) => (
              <button
                key={p.code}
                onClick={() => onSelectPoint(p.code)}
                data-meridian-point={p.code}
                title={p.code}
                style={pointChip}
              >
                <span style={{ color: SEAL, fontSize: 10, marginRight: 3 }}>
                  {p.index ?? i + 1}
                </span>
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
  padding: "2px 8px", borderRadius: 10, fontSize: 11, fontFamily: "system-ui",
  border: "1px solid rgba(200,168,107,0.35)", background: "rgba(200,168,107,0.1)", color: SEAL,
  whiteSpace: "nowrap",
};
const sectionLabel: React.CSSProperties = {
  fontSize: 10.5, color: SEAL, fontWeight: 600, marginBottom: 2, letterSpacing: 0.5,
};
const quote: React.CSSProperties = {
  fontFamily: SERIF, fontSize: 12, color: INK, lineHeight: 1.7,
  paddingLeft: 8, borderLeft: "2px solid rgba(200,168,107,0.28)",
};
const pointChip: React.CSSProperties = {
  padding: "3px 7px", borderRadius: 4, cursor: "pointer", fontSize: 11.5, fontFamily: SERIF,
  border: "1px solid rgba(200,168,107,0.22)", background: "rgba(200,168,107,0.06)", color: INK,
};
const closeBtn: React.CSSProperties = {
  border: "none", background: "transparent", color: "#8c8168", cursor: "pointer", fontSize: 16, lineHeight: 1,
};
