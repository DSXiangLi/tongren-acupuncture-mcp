/**
 * bottom-bar.tsx — 底部工具栏（6 入口 + 上下文按钮）
 *
 * 六个**入口**：穴位 / 经络 / 浏览 / 自测 / 典籍 / 提问
 * 上下文按钮：详情（选中穴时）
 *
 * 2026-11-27（视觉系统 30/31）：
 *   - 按钮改用 `press.tsx` 的 Press 基元：命中区 44×44、按下 90ms 形变、
 *     选中带底部短线（不只换色）、键盘焦点环、禁用态。
 *     原来是内联 style，写不了伪类 —— 「按下去没有任何反应」的根因。
 *   - 去掉每个按钮的 backdropFilter（6 个按钮 = 6 次合成采样，且视觉上互相噪）。
 *   - 去掉按钮边框：六个方块边框并列，眼睛读到的是「六个格子」而不是「一条工具栏」。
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
import { Press } from "./press.tsx";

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

/** 一个入口 = 图标 + 文案；data-bar 供端到端测试按名取（六个都要有） */
function BarButton(props: {
  icon: IconName;
  label: string;
  title: string;
  onClick: () => void;
  active?: boolean;
  bar: string;
}) {
  return (
    <Press
      onClick={props.onClick}
      title={props.title}
      on={props.active}
      dataBar={props.bar}
      ariaLabel={props.title}
    >
      <Icon name={props.icon} />
      <span>{props.label}</span>
    </Press>
  );
}

export function BottomBar(props: BottomBarProps) {
  return (
    <div style={{
      position: "absolute", bottom: 12, left: "50%", transform: "translateX(-50%)",
      display: "flex", gap: 2, padding: "4px 6px",
      background: "rgba(20,20,36,0.82)", borderRadius: 14,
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
      <div style={{ width: 1, background: "rgba(255,255,255,0.10)", margin: "12px 4px" }} />
      <BarButton
        icon="browse" label="浏览" bar="browse"
        title="按症状 / 指南 / 部位浏览"
        onClick={() => props.onBrowseLens("symptom")}
        active={props.browseOpen && props.browseLens === "symptom"}
      />
      {/*
        「详情」的槽位常驻，选中穴位时才可见（visibility，不是条件渲染）。
        条件渲染会让右边三个键整体位移 —— 手指记住的位置下一次点到别的键（审计 U4）。
      */}
      <Press
        onClick={props.onDetail}
        dataBar="detail"
        title="打开这个穴的完整信息"
        disabled={props.selectedType !== "point"}
        style={{ visibility: props.selectedType === "point" ? "visible" : "hidden" }}
      >详情</Press>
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
      />
    </div>
  );
}
