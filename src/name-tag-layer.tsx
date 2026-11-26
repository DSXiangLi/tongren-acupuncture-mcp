/**
 * name-tag-layer.tsx — DOM 名牌层（hover / 循行当前穴 / 起·止）
 *
 * 为什么不用 3D sprite：sprite 只能挂在穴位坐标上，抬高 0.03 世界单位（≈13px）
 * 而它本身高 40px，下沿仍然压住穴位——用户连续两次报「名字挡住穴位」就是这个。
 * 这里复用详情卡的投影 + 停靠 + 引线算法（`dock.ts`），名牌永远停在屏幕边缘，用虚线连回穴位。
 *
 * 与详情卡的区别：
 *   - 只读：`pointerEvents: none`，点击仍然落到 3D 画布上（hover 不能被名牌抢走）；
 *   - 矮：26px 高、宽度按字数自适应；
 *   - 多枚并存（循行时 当前穴 + 起 + 止），重叠时按纵向依次下推，避免糊在一起。
 */
import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { placeDocked } from "./dock.ts";
import type { NameTag } from "./teaching-overlay.tsx";

export interface NameTagLayerProps {
  tags: NameTag[];
  camera: T.PerspectiveCamera | null;
  canvasWidth: number;
  canvasHeight: number;
  leftInset?: number;
  rightInset?: number;
  topInset?: number;
  bottomInset?: number;
}

interface Placed {
  x: number;
  y: number;
  ax: number;
  ay: number;
  dock: -1 | 1;
  visible: boolean;
}

const TAG_H = 26;
/** 竖排时的最小间距（含引线视觉余量） */
const TAG_GAP = 6;

function tagWidth(label: string): number {
  // 中文按 13.5px/字，两端各留 9px 内边距 + 左侧 3px 色条
  return Math.max(56, Math.min(180, 21 + label.length * 13.5));
}

export function NameTagLayer(props: NameTagLayerProps) {
  const { tags, camera, canvasWidth, canvasHeight, leftInset = 0, rightInset = 0, topInset = 12, bottomInset = 12 } = props;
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

      let changed = false;
      // 先算各自的锚点，再按 ay 排序做纵向去重（同一侧多枚时不重叠）
      const items = tags.map((t) => {
        const v = new T.Vector3(t.position[0], t.position[1], t.position[2]).project(camera);
        return {
          t,
          ax: (v.x * 0.5 + 0.5) * canvasWidth,
          ay: (-v.y * 0.5 + 0.5) * canvasHeight,
          behind: v.z >= 1,
        };
      }).sort((a, b) => a.ay - b.ay);

      const taken = new Map<string, Array<[number, number]>>(); // dock → 已占用的 [y0, y1]
      for (const it of items) {
        const w = tagWidth(it.t.label);
        const { x, y, dock } = placeDocked({
          ax: it.ax, ay: it.ay, w, h: TAG_H,
          canvasWidth, canvasHeight, leftInset, rightInset, topInset, bottomInset,
        });
        let ny = y;
        const side = dock === -1 ? "L" : "R";
        const used = taken.get(side) ?? [];
        for (let guard = 0; guard < 12; guard++) {
          const clash = used.find(([y0, y1]) => ny < y1 + TAG_GAP && ny + TAG_H > y0 - TAG_GAP);
          if (!clash) break;
          ny = clash[1] + TAG_GAP;
        }
        ny = Math.max(topInset, Math.min(canvasHeight - TAG_H - bottomInset, ny));
        used.push([ny, ny + TAG_H]);
        taken.set(side, used);

        const visible = !it.behind
          && it.ax > -0.25 * canvasWidth && it.ax < 1.25 * canvasWidth
          && it.ay > -0.25 * canvasHeight && it.ay < 1.25 * canvasHeight;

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
  }, [tags, camera, canvasWidth, canvasHeight, leftInset, rightInset, topInset, bottomInset]);

  if (tags.length === 0) return null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 9 }}>
      <svg style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }}>
        {tags.map((t) => {
          const p = posRef.current.get(t.key);
          if (!p || !p.visible) return null;
          const w = tagWidth(t.label);
          const sy = p.y + TAG_H / 2;
          const sx = p.dock === -1 ? p.x + w : p.x;
          const cx = (sx + p.ax) / 2;
          return (
            <g key={t.key} data-tag-leader={t.key}>
              <path
                d={`M ${sx} ${sy} Q ${cx} ${sy} ${p.ax} ${p.ay}`}
                fill="none" stroke="rgba(200,168,107,0.55)" strokeWidth="1" strokeDasharray="3,3"
              />
              <circle cx={p.ax} cy={p.ay} r="2.5" fill="#c8a86b" />
            </g>
          );
        })}
      </svg>
      {tags.map((t) => {
        const p = posRef.current.get(t.key);
        if (!p || !p.visible) return null;
        return (
          <div
            key={t.key}
            data-name-tag={t.key}
            data-tag-label={t.label}
            style={{
              position: "absolute",
              left: p.x, top: p.y,
              width: tagWidth(t.label),
              height: TAG_H, boxSizing: "border-box",
              display: "flex", alignItems: "center",
              padding: "0 9px",
              background: "rgba(245,235,215,0.96)",
              color: "#3a2e1e",
              border: `1px solid ${t.color}55`,
              borderLeft: `3px solid ${t.color}`,
              borderRadius: 2,
              boxShadow: "0 2px 10px rgba(0,0,0,0.35)",
              fontFamily: "'Noto Serif SC', 'Songti SC', serif",
              fontSize: 13,
              whiteSpace: "nowrap",
              overflow: "hidden",
              pointerEvents: "none",
            }}
          >{t.label}</div>
        );
      })}
    </div>
  );
}
