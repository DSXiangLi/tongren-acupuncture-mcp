/**
 * bottom-bar.tsx — 底部工具栏（4 个一级入口）
 *
 * 2026-11-28（问题 7）：收敛入口。
 * 原来「穴位 / 经络 / 浏览」三个键打开的是同一个浏览抽屉的三个视角，
 * 「详情」又与紧凑卡里的「详情」是同一动作（setCalloutMode("expanded")）。
 * 用户要先判断「我现在找的是穴、经还是症状」，再决定点哪个键——而三条路最后到一个抽屉。
 *
 * 现在：浏览 / 自测 / 典籍 / 提问。
 *   - 浏览抽屉顶部保留五个视角（症状 / 指南 / 部位 / 经络 / 穴位），记住上一次视角；
 *   - 「详情」只在穴位卡上（它就在卡上，语义唯一）；
 *   - 经络卡仍从「浏览 → 经络 → 选经」打开。
 *
 * 按钮仍走 `press.tsx`：命中区 44×44、按下形变、选中底部短线、键盘焦点环。
 * 底栏必须单行：`scrollBottom = 78` 依赖单行高度。
 */
import { Icon, type IconName } from "./icons.tsx";
import { Press } from "./press.tsx";

export type ToolId = "none";

export interface BottomBarProps {
  /** 打开浏览抽屉（保持上次视角） */
  onBrowse: () => void;
  onQuiz: () => void;
  /** 自测进行中（按钮高亮） */
  quizActive?: boolean;
  onLibrary: () => void;
  onAsk: () => void;
  browseOpen: boolean;
}

/** 一个入口 = 图标 + 文案；data-bar 供端到端测试按名取 */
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
        icon="browse" label="浏览" bar="browse"
        title="按症状 / 指南 / 部位 / 经络 / 穴位浏览"
        onClick={props.onBrowse}
        active={props.browseOpen}
      />
      <div style={{ width: 1, background: "rgba(255,255,255,0.10)", margin: "12px 4px" }} />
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
