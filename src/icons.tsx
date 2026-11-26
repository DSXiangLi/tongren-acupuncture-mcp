/**
 * icons.tsx — 底栏入口图标（内联 SVG，16×16，currentColor）
 *
 * 为什么不引图标库：AGENTS.md 明确「不引状态库/ORM/向量库」，图标同理——
 * 六个形状各 20 行 path，引用一个 200KB 的图标包不值得，也会让单文件构建变大。
 *
 * 语义约定：图标只做「让人一眼猜到这是干什么的」，不做隐喻（目标=自测、书=典籍、气泡=提问）。
 */
import type { CSSProperties } from "react";

export type IconName = "point" | "meridian" | "browse" | "quiz" | "book" | "ask";

const common: CSSProperties = { display: "block", flex: "0 0 auto" };

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const p = {
    width: size, height: size, viewBox: "0 0 16 16", fill: "none",
    stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const, style: common, "aria-hidden": true,
  };
  switch (name) {
    case "point":
      return (
        <svg {...p} data-icon="point">
          <circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none" />
          <circle cx="8" cy="8" r="5.6" opacity="0.5" />
        </svg>
      );
    case "meridian":
      return (
        <svg {...p} data-icon="meridian">
          <path d="M2.5 12.5c2.2 0 3-2 4-3.4C7.7 7.2 9 5 11.2 4.2" />
          <path d="M9.4 3.6l2.2.4.4 2.2" />
          <circle cx="2.5" cy="12.5" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "browse":
      return (
        <svg {...p} data-icon="browse">
          <rect x="2.2" y="2.2" width="4.8" height="4.8" rx="1" />
          <rect x="9" y="2.2" width="4.8" height="4.8" rx="1" />
          <rect x="2.2" y="9" width="4.8" height="4.8" rx="1" />
          <rect x="9" y="9" width="4.8" height="4.8" rx="1" />
        </svg>
      );
    case "quiz":
      return (
        <svg {...p} data-icon="quiz">
          <circle cx="8" cy="8" r="5.6" />
          <circle cx="8" cy="8" r="2.6" opacity="0.6" />
          <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case "book":
      return (
        <svg {...p} data-icon="book">
          <path d="M8 4.2C6.6 3.2 4.8 2.8 2.5 3v9.2c2.3-.2 4.1.2 5.5 1.2 1.4-1 3.2-1.4 5.5-1.2V3c-2.3-.2-4.1.2-5.5 1.2z" />
          <path d="M8 4.2v9.2" opacity="0.55" />
        </svg>
      );
    case "ask":
      return (
        <svg {...p} data-icon="ask">
          <path d="M2.4 7.2c0-2.3 2.5-4.2 5.6-4.2s5.6 1.9 5.6 4.2-2.5 4.2-5.6 4.2c-.6 0-1.2-.1-1.8-.2L3.4 13l.6-2.5c-1-.8-1.6-1.9-1.6-3.3z" />
          <circle cx="6" cy="7.2" r="0.7" fill="currentColor" stroke="none" />
          <circle cx="8" cy="7.2" r="0.7" fill="currentColor" stroke="none" />
          <circle cx="10" cy="7.2" r="0.7" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}
