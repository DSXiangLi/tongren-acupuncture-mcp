/**
 * name-tag-layer.tsx — DOM 名牌层（hover / 循行当前穴 / 批量高亮 / 起·止）
 *
 * 为什么不用 3D sprite：sprite 只能挂在穴位坐标上，抬高 0.03 世界单位（≈13px）
 * 而它本身高 40px，下沿仍然压住穴位——用户连续两次报「名字挡住穴位」就是这个。
 *
 * 2026-11-28：
 *   - 名牌从「屏幕边缘停靠」改为「近场停靠」（`placeNear`）：边缘停靠实测把 26px 的
 *     名字推到 536px 外，指认作用消失；近场只离锚点 18–24px，仍用虚线引回穴位。
 *   - 尺寸放大：hover 32px / 14px，循行当前穴 38px / 16px，批量 30px / 13.5px。
 *   - 投影尺寸每帧读 canvas 的真实 rect，不再只信 React 的 window 快照（缩放/宿主改 iframe 时
 *     两套坐标会漂移，这是「连线不跟随」的根因）。
 */
import { useEffect, useRef, useState } from "react";
import { PerspectiveCamera, Vector3 } from "three";
import { placeNear } from "./dock.ts";
import type { NameTag } from "./teaching-overlay.tsx";

export interface NameTagLayerProps {
  tags: NameTag[];
  camera: PerspectiveCamera | null;
  canvasWidth: number;
  canvasHeight: number;
  /** 每帧读 canvas 真实矩形；返回 null 时退回 canvasWidth/Height */
  getCanvasRect?: () => { width: number; height: number } | null;
  /** 批量/循行名牌：每帧取当前最正对相机的可见实例，避免相机移动后引线还指着另一侧 */
  anchorWorldOf?: (code: string) => [number, number, number] | null;
  leftInset?: number;
  rightInset?: number;
  topInset?: number;
  bottomInset?: number;
}

type TagKind = "hover" | "trace" | "batch" | "end";

interface Placed {
  x: number;
  y: number;
  ax: number;
  ay: number;
  dock: -1 | 1;
  visible: boolean;
}

interface Metrics {
  h: number;
  font: number;
  pad: number;
  minW: number;
  maxW: number;
  gap: number;
}

const METRICS: Record<TagKind, Metrics> = {
  hover: { h: 32, font: 14, pad: 12, minW: 64, maxW: 200, gap: 20 },
  trace: { h: 38, font: 16, pad: 14, minW: 76, maxW: 240, gap: 24 },
  batch: { h: 30, font: 13.5, pad: 11, minW: 58, maxW: 180, gap: 18 },
  end: { h: 26, font: 12, pad: 9, minW: 36, maxW: 60, gap: 16 },
};

/** 竖排时的最小间距（含引线视觉余量） */
const TAG_GAP = 6;

function kindOf(t: NameTag): TagKind {
  if (t.kind) return t.kind;
  if (t.key === "trace-current") return "trace";
  if (t.key.startsWith("trace-")) return "end";
  return "hover";
}

function tagWidth(label: string, m: Metrics): number {
  // 中文按 1em/字，两端各留 pad + 左侧 3px 色条
  return Math.max(m.minW, Math.min(m.maxW, m.pad * 2 + 3 + label.length * m.font));
}

export function NameTagLayer(props: NameTagLayerProps) {
  const {
    tags, camera, canvasWidth, canvasHeight, getCanvasRect, anchorWorldOf,
    leftInset = 0, rightInset = 0, topInset = 12, bottomInset = 12,
  } = props;
  const [, force] = useState(0);
  const posRef = useRef<Map<string, Placed>>(new Map());
  const rafRef = useRef(0);

  useEffect(() => {
    if (!camera || tags.length === 0) {
      posRef.current.clear();
      return;
    }
    let active = true;

    const update = () => {
      if (!active) return;
      rafRef.current = requestAnimationFrame(update);

      const rect = getCanvasRect?.();
      const w0 = rect?.width ?? canvasWidth;
      const h0 = rect?.height ?? canvasHeight;

      let changed = false;
      // 先算各自的锚点，再按 ay 排序做纵向去重（同一侧多枚时不重叠）
      const items = tags.map((t) => {
        const v = new Vector3(t.position[0], t.position[1], t.position[2]).project(camera);
        return {
          t,
          ax: (v.x * 0.5 + 0.5) * w0,
          ay: (-v.y * 0.5 + 0.5) * h0,
          behind: v.z >= 1,
        };
      }).sort((a, b) => {
        // 起/止先落位并固定；当前穴后放、遇到起止时自己让开。
        // 否则当前穴每走一步都把「起/止」推来推去，看起来就是「起止在奇怪地动」。
        const ae = kindOf(a.t) === "end" ? 0 : 1;
        const be = kindOf(b.t) === "end" ? 0 : 1;
        return ae - be || a.ay - b.ay;
      });

      // 所有名牌的矩形（x0,x1,y0,y1）：跨左右两侧也要查重，避免「当前穴」与「止」只差 0.5px 相撞
      const used: Array<[number, number, number, number]> = [];
      for (const it of items) {
        const kind = kindOf(it.t);
        const m = METRICS[kind];
        const w = tagWidth(it.t.label, m);
        const { x, y, dock } = placeNear({
          ax: it.ax, ay: it.ay, w, h: m.h,
          canvasWidth: w0, canvasHeight: h0,
          leftInset, rightInset, topInset, bottomInset, gap: m.gap,
        });
        let ny = y;
        const fits = (v: number) => v >= topInset && v + m.h <= h0 - bottomInset;
        for (let guard = 0; guard < 16; guard++) {
          const clash = used.find(([x0, x1, y0, y1]) =>
            x < x1 + TAG_GAP && x + w > x0 - TAG_GAP
            && ny < y1 + TAG_GAP && ny + m.h > y0 - TAG_GAP);
          if (!clash) break;
          // 不要只会往下推：推到屏幕底再 clamp，会让名牌离锚点 500px。
          // 同时尝试「冲突块上方 / 下方」，取离原位置更近且不出界的一个。
          const options = [clash[3] + TAG_GAP, clash[2] - TAG_GAP - m.h].filter(fits);
          if (options.length === 0) break;
          options.sort((a, b) => Math.abs(a - y) - Math.abs(b - y));
          ny = options[0];
        }
        ny = Math.max(topInset, Math.min(h0 - m.h - bottomInset, ny));
        used.push([x, x + w, ny, ny + m.h]);

        const visible = !it.behind
          && it.ax > -0.25 * w0 && it.ax < 1.25 * w0
          && it.ay > -0.25 * h0 && it.ay < 1.25 * h0;

        const qx = Math.round(x * 2) / 2;
        const qy = Math.round(ny * 2) / 2;
        const qax = Math.round(it.ax * 2) / 2;
        const qay = Math.round(it.ay * 2) / 2;
        const prev = posRef.current.get(it.t.key);
        if (!prev || prev.x !== qx || prev.y !== qy || prev.ax !== qax || prev.ay !== qay
          || prev.dock !== dock || prev.visible !== visible) {
          posRef.current.set(it.t.key, { x: qx, y: qy, ax: qax, ay: qay, dock, visible });
          changed = true;
        }
      }
      // 已被移除的名牌清掉
      for (const key of Array.from(posRef.current.keys())) {
        if (!tags.some((t) => t.key === key)) { posRef.current.delete(key); changed = true; }
      }
      if (changed) force((n) => n + 1);
    };
    update();
    return () => { active = false; cancelAnimationFrame(rafRef.current); };
  }, [tags, camera, canvasWidth, canvasHeight, getCanvasRect, anchorWorldOf, leftInset, rightInset, topInset, bottomInset]);

  if (tags.length === 0) return null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 9 }}>
      <style>{`
        @keyframes tcm-tag-in {
          from { opacity: 0; transform: translateY(-2px) scale(.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @media (prefers-reduced-motion: reduce) {
          [data-name-tag] { animation: none !important; }
        }
      `}</style>
      <svg style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }}>
        {tags.map((t) => {
          const p = posRef.current.get(t.key);
          if (!p || !p.visible) return null;
          const kind = kindOf(t);
          const m = METRICS[kind];
          const w = tagWidth(t.label, m);
          const sy = p.y + m.h / 2;
          const sx = p.dock === -1 ? p.x + w : p.x;
          const cx = (sx + p.ax) / 2;
          return (
            <g key={t.key} data-tag-leader={t.key}>
              <path
                d={`M ${sx} ${sy} Q ${cx} ${sy} ${p.ax} ${p.ay}`}
                fill="none" stroke={t.color} strokeOpacity="0.6"
                strokeWidth={kind === "trace" ? 1.5 : 1}
                strokeDasharray={kind === "end" ? "2,3" : "3,3"}
              />
              <circle cx={p.ax} cy={p.ay} r={kind === "trace" ? 4 : 2.5} fill={t.color} />
            </g>
          );
        })}
      </svg>
      {tags.map((t) => {
        const p = posRef.current.get(t.key);
        if (!p || !p.visible) return null;
        const kind = kindOf(t);
        const m = METRICS[kind];
        const strong = kind === "trace";
        return (
          <div
            key={t.key}
            data-name-tag={t.key}
            data-tag-label={t.label}
            data-tag-kind={kind}
            data-tag-code={t.code}
            style={{
              position: "absolute",
              left: p.x, top: p.y,
              width: tagWidth(t.label, m),
              height: m.h, boxSizing: "border-box",
              display: "flex", alignItems: "center",
              padding: `0 ${m.pad}px`,
              background: "rgba(245,235,215,0.97)",
              color: "#3a2e1e",
              border: `1px solid ${t.color}${strong ? "aa" : "66"}`,
              borderLeft: `${strong ? 4 : 3}px solid ${t.color}`,
              borderRadius: 2,
              boxShadow: strong
                ? `0 0 0 1px ${t.color}33, 0 4px 18px rgba(0,0,0,0.45)`
                : "0 2px 10px rgba(0,0,0,0.35)",
              fontFamily: "'Noto Serif SC', 'Songti SC', serif",
              fontSize: m.font,
              fontWeight: strong ? 600 : 400,
              letterSpacing: strong ? 0.5 : 0,
              whiteSpace: "nowrap",
              overflow: "hidden",
              pointerEvents: "none",
              animation: "tcm-tag-in 320ms cubic-bezier(.2,.7,.2,1)",
            }}
          >{t.label}</div>
        );
      })}
    </div>
  );
}
