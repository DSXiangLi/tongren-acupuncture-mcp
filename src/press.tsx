/**
 * press.tsx — 唯一的按钮基元
 *
 * 为什么要有这个东西：内联 style 写不了 :hover / :active / :focus-visible，
 * 所以之前底栏的按钮「看起来是按钮，按下去没有任何反应」。
 * 可用性不是配色问题，是这四件事：
 *   1. 命中区 ≥ 44×44（现在 25px 高）
 *   2. 按下有即时形变（90ms，缩到 .96），这是「我按到了」的唯一证据
 *   3. 选中要有形状标记，不能只换颜色（位置固定，不因文案变化而位移）
 *   4. 键盘能看见焦点环
 *
 * 水波用 currentColor 的低透明度，不引入新色相 —— 换主色时不用改这里。
 */
import { useRef, type CSSProperties, type ReactNode } from "react";

export interface PressProps {
  onClick?: () => void;
  /** 选中态（形状 + 颜色，不只颜色） */
  on?: boolean;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  /** 端到端测试按名取：data-bar / data-quiz-option … */
  dataBar?: string;
  dataReveal?: boolean;
  dataQuizOption?: string;
  dataQuizKind?: string;
  dataAsk?: boolean;
  children: ReactNode;
  style?: CSSProperties;
}

/** 全局样式：挂在 mcp-app 的那段 <style> 里（只注入一次） */
export const PRESS_CSS = `
.press {
  position: relative; overflow: hidden;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 44px; min-width: 44px; padding: 0 14px;
  border: 0; border-radius: 10px; background: transparent;
  color: rgba(255,255,255,.60);
  font: 400 13px/1 system-ui, -apple-system, "PingFang SC", sans-serif;
  letter-spacing: .02em; cursor: pointer; user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: color 90ms linear, background-color 90ms linear, transform 90ms cubic-bezier(.2,.7,.2,1);
}
.press:hover { color: #F0E6D2; background: rgba(255,255,255,.06); }
.press:active { transform: scale(.96); }
.press[data-on="1"] { color: #F0E6D2; background: rgba(255,255,255,.09); }
.press[data-on="1"]::after {
  content: ""; position: absolute; left: 50%; bottom: 5px; width: 14px; height: 2px;
  margin-left: -7px; border-radius: 1px; background: currentColor; opacity: .85;
}
.press:focus-visible { outline: 2px solid rgba(233,174,88,.9); outline-offset: 2px; }
.press[disabled] { opacity: .38; pointer-events: none; }
.press .ripple {
  position: absolute; border-radius: 50%; pointer-events: none;
  transform: translate(-50%,-50%) scale(0); background: currentColor; opacity: .22;
  animation: press-ripple 380ms cubic-bezier(.2,.7,.2,1) forwards;
}
@keyframes press-ripple { to { transform: translate(-50%,-50%) scale(1); opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .press { transition: none; }
  .press:active { transform: none; }
  .press .ripple { display: none; }
}
`;

export function Press(props: PressProps) {
  const ref = useRef<HTMLButtonElement | null>(null);

  // 水波从手指落点长出来：这是「效果」里唯一用户一定看得见的东西
  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const el = ref.current;
    if (!el || props.disabled) return;
    const r = el.getBoundingClientRect();
    const d = Math.max(r.width, r.height) * 1.7;
    const span = document.createElement("span");
    span.className = "ripple";
    span.style.width = `${d}px`;
    span.style.height = `${d}px`;
    span.style.left = `${e.clientX - r.left}px`;
    span.style.top = `${e.clientY - r.top}px`;
    el.appendChild(span);
    span.addEventListener("animationend", () => span.remove(), { once: true });
  };

  return (
    <button
      ref={ref}
      type="button"
      className="press"
      onPointerDown={onPointerDown}
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title}
      aria-label={props.ariaLabel}
      aria-pressed={props.on === undefined ? undefined : props.on}
      data-on={props.on ? "1" : "0"}
      data-bar={props.dataBar}
      data-reveal={props.dataReveal ? "" : undefined}
      data-quiz-option={props.dataQuizOption}
      data-quiz-kind-btn={props.dataQuizKind}
      data-ask={props.dataAsk ? "" : undefined}
      style={props.style}
    >
      {props.children}
    </button>
  );
}
