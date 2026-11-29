/**
 * meridian-scroll.tsx — 经络卡（横版「经卷」，与穴位卡的竖版档案卡刻意不同）
 *
 * 为什么不做成穴位卡那样的 tab 卡：
 *   穴位卡讲的是「一个点的事实」，天生是竖版、可翻页；
 *   经络讲的是「一条线的走向 + 时辰 + 病候」，横向序列才读得出「从胸走到手」。
 *
 * 2026-11-24 改版：关闭热区 26×26、卷首重排、所生病可折叠。
 *
 * 2026-11-25 改版（用户：两列时左列能显示的内容太少）：
 *   取消「左病候 / 右穴序」两列，改为**单列纵向流 + 可折叠分区**
 *   （是动则病 / 所生病 / 络脉 / 本经穴序），整块可滚动；
 *   卷首新增「循行」按钮——循行是动效模式（依次点亮 + 经线加粗流光），
 *   放在这里比放底栏更贴近它作用的对象。
 *
 * 数据：data://meridian-info（14 正经 + 6 奇经，含 meridian_channel 病候原文与 luo_vessels）
 * 不显示：该经没有的数据（任督无时辰/表里、奇经无十二经病候）——整块不渲染。
 */
import { useEffect, useState } from "react";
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
  /** 循行原文（D6 入库：灵枢·经脉第十，12 正经） */
  course?: { text: string; book: string; chapter: string } | null;
  luo: { name: string; pointCode: string; connection: string; excerpt: string } | null;
}

export interface VesselInfo {
  id: string;
  name: string;
  chapter: string;
  members: Array<{ code: string; name: string }>;
}

/** 十五络脉（浏览「十五络脉」分类用；SP4 与 SP21 是两条独立条目） */
export interface LuoVessel {
  id: string;
  name: string;
  parentMeridian: string;
  pointCode: string;
  pointName: string;
  connection: string;
}

export interface MeridianInfoData {
  meridians: MeridianInfo[];
  vessels: VesselInfo[];
  luoVessels?: LuoVessel[];
}

export interface MeridianScrollProps {
  /** 当前选中的经络 id（14 正经）或奇经 id（CHONG/DAI/...） */
  selectedId: string | null;
  data: MeridianInfoData | null;
  /** 卡片实际高度（px）：与 mcp-app 的 bottomInset 同源，避免两处常量漂移 */
  height?: number;
  /** 正在循行（trace 非空） */
  tracing: boolean;
  /** 循行已暂停（trace 保留，进度不前进） */
  paused: boolean;
  /** 已点亮到第几穴（0 基） */
  traceStep: number;
  traceTotal: number;
  /** 播放 / 暂停 */
  onToggleTrace: () => void;
  /** 单步：学习者要停在某一穴想一想（手动时自动暂停） */
  onStep: (dir: -1 | 1) => void;
  /** 真正退出循行（清 trace） */
  onStop: () => void;
  onClose: () => void;
  onSelectPoint: (code: string) => void;
  onSelectMeridian: (id: string) => void;
  /** 兼容旧调用；经卷现在固定在右下角 */
  leftInset?: number;
  /** 经卷实际宽度（px）：与 mcp-app 的卡片避让同源 */
  width?: number;
  bottomInset: number;
}

const SERIF = "'Noto Serif SC', 'Songti SC', serif";
const INK = "#e8e0cd";
const MUTED = "#a1957b";
const SEAL = "#c8a86b";
const LINE = "rgba(200,168,107,0.22)";

/**
 * 经卷高度：用户要「比原来高一倍」。
 * 原 min(280px, 34vh)；现在 min(560px, 66vh)。mcp-app 的 bottomInset 必须用同一函数，
 * 否则卡片/名牌会被经卷压住（2026-11-24 踩过两处常量漂移）。
 */
export const MERIDIAN_SCROLL_MAX = 560;
export const MERIDIAN_SCROLL_VH = 0.66;
/**
 * 打开穴位卡时经卷让位：回到旧高度，给卡片留出垂直空间（否则 66vh 会把卡挤进经卷里）。
 * 只有「开卡」触发，循行/暂停/单步都不缩——经卷固定在人体右侧，本来就不压主体。
 */
export const MERIDIAN_SCROLL_COMPACT_MAX = 280;
export const MERIDIAN_SCROLL_COMPACT_VH = 0.34;
export function meridianScrollHeight(viewportHeight: number, compact = false): number {
  const max = compact ? MERIDIAN_SCROLL_COMPACT_MAX : MERIDIAN_SCROLL_MAX;
  const vh = compact ? MERIDIAN_SCROLL_COMPACT_VH : MERIDIAN_SCROLL_VH;
  return Math.min(max, Math.round(viewportHeight * vh));
}
/** 经卷宽度：从「横跨整屏」收窄到右下角，给人体模型让出中间/左侧 */
export function meridianScrollWidth(viewportWidth: number): number {
  return Math.min(560, Math.round(viewportWidth * 0.46));
}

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
  const {
    selectedId, data, height, width, tracing, paused, traceStep, traceTotal, onToggleTrace,
    onStep, onStop, onClose, onSelectPoint, onSelectMeridian, leftInset, bottomInset,
  } = props;
  // 单列分区：默认开「是动」与「穴序」，长病候与络脉默认收起
  const [open, setOpen] = useState<Record<string, boolean>>({ course: false, movement: true, generated: false, luo: false, points: true });
  // 开始循行时把「循行原文」展开：一边看原文一边看穴位依次点亮，才读得出「从胸走到手」
  useEffect(() => {
    if (tracing) setOpen((o) => ({ ...o, course: true }));
  }, [tracing]);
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

  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const current = tracing ? sequence[Math.min(traceStep, sequence.length - 1)] : null;
  const progress = tracing && traceTotal > 0 ? Math.min(1, (traceStep + 1) / traceTotal) : 0;

  return (
    <div
      data-meridian-scroll=""
      data-meridian-id={selectedId}
      data-tracing={tracing ? "1" : "0"}
      style={{
        position: "absolute", right: 12, bottom: bottomInset,
        width: width ?? meridianScrollWidth(typeof window !== "undefined" ? window.innerWidth : 1280),
        height: height ?? "min(560px, 66vh)", display: "flex", flexDirection: "column",
        background: "linear-gradient(180deg, rgba(30,28,23,0.97), rgba(21,20,17,0.98))",
        border: "1px solid rgba(200,168,107,0.3)", borderRadius: 12,
        boxShadow: "0 -8px 32px rgba(0,0,0,0.5)", backdropFilter: "blur(14px)",
        zIndex: 10, overflow: "hidden",
      }}
    >
      {/* 卷首 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 10, padding: "9px 12px 9px 14px",
        borderBottom: `1px solid ${LINE}`, flexShrink: 0, flexWrap: "wrap",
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
        {/* 循行控制：播放/暂停 + 单步 + 退出。
            原来只有一个「循行」按钮（等价于再选中一次这条经）；
            自动播放又不能停在某一穴，学习者跟不上 620ms/穴。 */}
        <div style={{ display: "flex", alignItems: "center", gap: 3 }} data-trace-controls="">
          <button
            onClick={() => onStep(-1)}
            data-trace-prev=""
            title="上一穴（暂停在这一穴）"
            style={{ ...badge, cursor: "pointer", padding: "2px 7px" }}
          >‹</button>
          <button
            onClick={onToggleTrace}
            data-trace-toggle=""
            title={tracing ? (paused ? "继续循行" : "暂停") : "按穴序依次点亮，感受走向"}
            style={{
              ...badge, cursor: "pointer", display: "flex", alignItems: "center", gap: 5,
              borderColor: tracing ? "rgba(233,174,88,0.8)" : "rgba(200,168,107,0.38)",
              background: tracing ? "rgba(233,174,88,0.22)" : "rgba(200,168,107,0.1)",
              color: tracing ? "#f0c98a" : SEAL,
            }}
          >
            <span aria-hidden>{tracing ? (paused ? "▶" : "❚❚") : "▶"}</span>{tracing ? (paused ? "继续" : "暂停") : "循行"}
          </button>
          <button
            onClick={() => onStep(1)}
            data-trace-next=""
            title="下一穴（暂停在这一穴）"
            style={{ ...badge, cursor: "pointer", padding: "2px 7px" }}
          >›</button>
          {tracing && (
            <button
              onClick={onStop}
              data-trace-stop=""
              title="停止并退出循行"
              style={{ ...badge, cursor: "pointer", padding: "2px 7px" }}
            >■</button>
          )}
        </div>
        <button onClick={onClose} aria-label="关闭经络" title="关闭（Esc）" style={closeBtn} data-close="meridian">×</button>
      </div>

      {/* 走向 */}
      {route && (
        <div style={{
          padding: "6px 14px", fontSize: 11.5, color: "#cfc4ad", borderBottom: `1px dashed ${LINE}`,
          flexShrink: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
        }}>{route}</div>
      )}

      {/* 循行进度 */}
      {tracing && (
        <div style={{ padding: "5px 14px 6px", flexShrink: 0, borderBottom: `1px dashed ${LINE}` }} data-trace-bar="">
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "#f0c98a", marginBottom: 4 }}>
            <span>循行 {Math.min(traceStep + 1, traceTotal)} / {traceTotal}{current ? ` · ${current.name}（${current.code}）` : ""}</span>
            <span style={{ color: MUTED }}>
              {paused ? (traceStep + 1 >= traceTotal ? "循行完成" : "已暂停 · 可 ‹ › 单步") : "按穴序前进"}
            </span>
          </div>
          <div style={{ height: 3, borderRadius: 2, background: "rgba(200,168,107,0.18)", overflow: "hidden" }}>
            <div style={{ width: `${progress * 100}%`, height: "100%", background: "linear-gradient(90deg,#c8a86b,#f0c98a)" }} />
          </div>
        </div>
      )}

      {/* 主体：单列折叠分区（不再左右切成两列） */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "6px 14px 12px" }}>
        {mer?.course && (
          <Section
            id="course"
            title="循行原文"
            hint={`${mer.course.text.length} 字 · 《${mer.course.book}》`}
            open={!!open.course}
            onToggle={() => toggle("course")}
          >
            <div style={quote}>{mer.course.text}</div>
            <div style={{ fontSize: 10, color: "#7d735f", marginBottom: 4 }}>
              出自《{mer.course.book}》{mer.course.chapter}
            </div>
          </Section>
        )}
        {ch ? (
          <>
            <Section
              id="movement"
              title="是动则病"
              hint="经脉异常先见的症"
              open={open.movement !== false}
              onToggle={() => toggle("movement")}
            >
              <div style={quote}>{ch.movement}</div>
            </Section>
            {ch.generated && (
              <Section
                id="generated"
                title="所生病"
                hint="本经能主的病"
                open={!!open.generated}
                onToggle={() => toggle("generated")}
              >
                <div style={quote}>{ch.generated}</div>
              </Section>
            )}
            {mer?.channel && (
              <div style={{ fontSize: 10, color: "#7d735f", margin: "-2px 0 6px 2px" }}>
                出自《{mer.channel.book}》{mer.channel.chapter}
              </div>
            )}
          </>
        ) : mer ? (
          <div style={{ fontSize: 11.5, color: MUTED, marginBottom: 6 }}>该经暂无病候原文（督任不载于《灵枢·经脉》）</div>
        ) : (
          <div style={{ fontSize: 11.5, color: MUTED, lineHeight: 1.7, marginBottom: 6 }}>
            奇经八脉之一。十二经的「是动/所生病」不适用于奇经，故不列。
          </div>
        )}

        {mer?.luo && (
          <Section
            id="luo"
            title="络脉"
            hint={mer.luo.pointCode}
            open={!!open.luo}
            onToggle={() => toggle("luo")}
          >
            <div style={{ fontSize: 11.5, color: INK, lineHeight: 1.6 }}>
              {mer.luo.name}{mer.luo.connection ? `，${mer.luo.connection}` : ""}
              <span style={{ color: MUTED }}>（{mer.luo.pointCode}）</span>
            </div>
          </Section>
        )}

        <Section
          id="points"
          title={mer ? "本经穴序（按走向）" : "所辖穴位"}
          hint={`${sequence.length} 穴`}
          open={open.points !== false}
          onToggle={() => toggle("points")}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 2 }}>
            {sequence.map((p, i) => {
              const lit = tracing && i <= traceStep;
              return (
                <button
                  key={p.code}
                  onClick={() => onSelectPoint(p.code)}
                  data-meridian-point={p.code}
                  data-lit={lit ? "1" : "0"}
                  title={p.code}
                  style={lit ? pointChipLit : pointChip}
                >
                  <span style={{ color: lit ? "#f0c98a" : SEAL, fontSize: 10, marginRight: 4 }}>
                    {/* 国标「GV24+ 印堂」与 GV24 神庭同序号；加 + 才能区分，否则列表里出现两个 24 */}
                    {p.index != null ? (p.code.endsWith("+") ? `${p.index}+` : p.index) : i + 1}
                  </span>
                  {p.name}
                </button>
              );
            })}
          </div>
        </Section>
      </div>
    </div>
  );
}

/** 折叠分区：标题行整行可点，正文按需渲染（长病候默认收起） */
function Section(props: {
  id: string; title: string; hint?: string; open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  const { id, title, hint, open, onToggle, children } = props;
  return (
    <div data-section={id} style={{ marginBottom: 6 }}>
      <button onClick={onToggle} style={sectionHead} aria-expanded={open}>
        <span style={{ width: 12, display: "inline-block", color: SEAL }}>{open ? "▾" : "▸"}</span>
        <span>{title}</span>
        {hint && <span style={labelHint}>{hint}</span>}
      </button>
      {open && <div style={{ paddingLeft: 2 }}>{children}</div>}
    </div>
  );
}

const badge: React.CSSProperties = {
  padding: "2px 9px", borderRadius: 11, fontSize: 11.5, fontFamily: "system-ui",
  border: "1px solid rgba(200,168,107,0.38)", background: "rgba(200,168,107,0.1)", color: SEAL,
  whiteSpace: "nowrap",
};
const sectionHead: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 4, width: "100%", padding: "3px 0",
  border: "none", background: "transparent", color: SEAL, cursor: "pointer",
  fontSize: 11, fontWeight: 600, letterSpacing: 0.6, textAlign: "left", fontFamily: "inherit",
};
const labelHint: React.CSSProperties = {
  color: "#8a7f68", fontWeight: 400, fontSize: 10, marginLeft: 4,
};
const quote: React.CSSProperties = {
  fontFamily: SERIF, fontSize: 12.5, color: INK, lineHeight: 1.85,
  paddingLeft: 9, borderLeft: "2px solid rgba(200,168,107,0.3)", marginBottom: 4,
};
const pointChip: React.CSSProperties = {
  padding: "3px 8px", borderRadius: 4, cursor: "pointer", fontSize: 12, fontFamily: SERIF,
  border: "1px solid rgba(200,168,107,0.24)", background: "rgba(200,168,107,0.07)", color: INK,
  lineHeight: 1.5,
};
/** 循行走过的穴位：金底亮字，一眼看出「走到哪了」 */
const pointChipLit: React.CSSProperties = {
  ...pointChip,
  border: "1px solid rgba(233,174,88,0.7)",
  background: "rgba(233,174,88,0.22)",
  color: "#f6e2bb",
};
/** 26×26 热区：原来是 9×16 的文字 ×，实测既难点中也让 Playwright 判定不可点 */
const closeBtn: React.CSSProperties = {
  width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center",
  border: "1px solid rgba(200,168,107,0.28)", borderRadius: 6, background: "rgba(200,168,107,0.08)",
  color: "#d9cba8", cursor: "pointer", fontSize: 15, lineHeight: 1, padding: 0,
  transition: "none",
};
