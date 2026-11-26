/**
 * bottom-bar.tsx — 底部工具栏（6 入口 + 上下文按钮）
 *
 * 六个**入口**：穴位 / 经络 / 浏览 / 自测 / 典籍 / 提问
 * 上下文按钮：详情（选中穴时）
 *
 * 2026-11-26（docs/design/26 §5/§8）：
 *   - 删掉「独显」按钮：选经即筛选已自动化（浏览里选中 14 正经 → 只显示本经，
 *     再点同一行或关卡即恢复），保留按钮等于让用户点第二次同样的意图。
 *   - 每个入口加 16px 内联图标：原来是纯文字，六个词都要读一遍才知道点什么。
 *   - 七个键含图标后总宽 ≈455px，仍在 620px 预算内 —— 底栏必须单行，
 *     因为 `scrollBottom = 78` 是按单行高度算的，换行会压住经络卡。
 *
 * 2026-11-25：删掉「循行」——它原来只是把「选中同一条经」再派一次，界面零变化；
 * 循行是动效模式（依次点亮 + 经线加粗流光），入口已移入经络卡卷首。
 *
 * 2026-11-24 修正：原来「穴位」「经络」两个键是「显示/隐藏标记与经络线」的图层开关，
 * 但用户按字面理解成「查看穴位 / 查看经络」，点了只看到图层切换，以为坏了。
 * 图层属于「视图」，已移到右上角视图组；底栏这两键改为打开浏览抽屉的对应视角。
 */
import { Icon, type IconName } from "./icons.tsx";

export type ToolId = "none";

export interface BottomBarProps {
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  selectedType: "point" | "meridian" | "none";
  /** 当前是否聚焦某条经络（决定「详情」是否让位） */
  meridianFocused: boolean;
  onDetail: () => void;
  onQuiz: () => void;
  /** 自测进行中（按钮高亮） */
  quizActive?: boolean;
  onLibrary: () => void;
  onAsk: () => void;
  /** 打开浏览抽屉并切到指定视角 */
  onBrowseLens: (lens: import("./browse-panel.tsx").BrowseLens) => void;
  browseOpen: boolean;
  browseLens: import("./browse-panel.tsx").BrowseLens;
}

const btn: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 5,
  padding: "6px 12px", border: "1px solid rgba(101,217,235,0.2)",
  borderRadius: 6, background: "rgba(30,30,46,0.9)", color: "#aaa",
  cursor: "pointer", fontSize: 12.5, fontFamily: "system-ui",
  backdropFilter: "blur(8px)", lineHeight: 1,
};
const activeBtn: React.CSSProperties = {
  ...btn, background: "rgba(101,217,235,0.2)", color: "#65d9eb", borderColor: "rgba(101,217,235,0.5)",
};

/** 一个入口 = 图标 + 文案；data-bar 供端到端测试按名取（六个都要有） */
function BarButton(props: {
  icon: IconName;
  label: string;
  title: string;
  onClick: () => void;
  active?: boolean;
  highlight?: boolean;
  bar: string;
}) {
  const style = props.active ? activeBtn
    : props.highlight ? { ...btn, background: "rgba(101,217,235,0.15)", color: "#65d9eb" }
      : btn;
  return (
    <button onClick={props.onClick} style={style} title={props.title} data-bar={props.bar}>
      <Icon name={props.icon} />
      <span>{props.label}</span>
    </button>
  );
}

export function BottomBar(props: BottomBarProps) {
  return (
    <div style={{
      position: "absolute", bottom: 12, left: "50%", transform: "translateX(-50%)",
      display: "flex", gap: 6, padding: "6px 10px",
      background: "rgba(20,20,36,0.8)", borderRadius: 10,
      backdropFilter: "blur(12px)", boxShadow: "0 2px 16px rgba(0,0,0,0.3)",
    }} data-bottom-bar="">
      <BarButton
        icon="point" label="穴位" bar="point"
        title="按归经浏览全部穴位（含经外奇穴）"
        onClick={() => props.onBrowseLens("point")}
        active={props.browseOpen && props.browseLens === "point"}
      />
      <BarButton
        icon="meridian" label="经络" bar="meridian"
        title="按经络浏览（选中即只看本经）"
        onClick={() => props.onBrowseLens("meridian")}
        active={props.browseOpen && props.browseLens === "meridian"}
      />
      <div style={{ width: 1, background: "rgba(255,255,255,0.1)", margin: "4px 2px" }} />
      <BarButton
        icon="browse" label="浏览" bar="browse"
        title="按症状 / 指南 / 部位浏览"
        onClick={() => props.onBrowseLens("symptom")}
        active={props.browseOpen && props.browseLens === "symptom"}
      />
      {props.selectedType === "point" && (
        <button onClick={props.onDetail} style={btn} data-bar="detail">详情</button>
      )}
      <BarButton
        icon="quiz" label="自测" bar="quiz"
        title="给穴名，在 3D 上点出位置"
        onClick={props.onQuiz}
        active={props.quizActive}
      />
      <BarButton
        icon="book" label="典籍" bar="book"
        title="打开古籍原文"
        onClick={props.onLibrary}
      />
      <BarButton
        icon="ask" label="提问" bar="ask"
        title="就当前选中的穴位问 AI"
        onClick={props.onAsk}
        highlight
      />
    </div>
  );
}
