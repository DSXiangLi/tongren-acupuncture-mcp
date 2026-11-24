/**
 * callout-layer.tsx — 标注卡浮层容器（停靠式）
 *
 * P0 改动：卡片不再贴在穴位旁，而是停靠到「锚点对侧」的屏幕边缘，
 * 用一条引导线连回穴位。好处：
 * - 被选中的穴位 100% 可见（卡片永远不会压在它上面）
 * - 卡片位置稳定，旋转人体时不抖动
 * - 只在该卡存在时才跑 rAF 跟随循环
 */
import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { PointCallout, type PointCalloutData } from "./point-callout.tsx";

/** 标注卡尺寸（必须与 point-callout.tsx 里的真实宽高一致） */
function cardSize(mode: "compact" | "expanded"): { w: number; h: number } {
  return mode === "expanded" ? { w: 340, h: 480 } : { w: 220, h: 190 };
}

/** 停靠边距 */
const DOCK_MARGIN = 12;

interface Placed {
  x: number;
  y: number;
  ax: number;
  ay: number;
  visible: boolean;
  opacity: number;
  /** -1 = 卡片在左，1 = 卡片在右 */
  dock: -1 | 1;
}

export interface CalloutLayerProps {
  callouts: PointCalloutData[];
  camera: T.PerspectiveCamera | null;
  canvasWidth: number;
  canvasHeight: number;
  /** 左侧被抽屉占用时，左停靠要避开，否则卡片会被压在面板底下 */
  leftInset?: number;
  /** 顶部被视图控件占用（卡片头部/× 会被压住） */
  topInset?: number;
  /** 底部被工具栏占用 */
  bottomInset?: number;
  pointNames?: Map<string, string>;
  onDetail: (code: string) => void;
  onClose: (code: string) => void;
  onClassic: (code: string) => void;
  onTabChange: (code: string, tab: "basic" | "indications" | "classics" | "relations") => void;
  onRelationPoint?: (code: string) => void;
  onRelationSymptom?: (symptom: string) => void;
  onRelationMeridian?: (id: string) => void;
  onRelationPrinciple?: (principle: string) => void;
}

export function CalloutLayer(props: CalloutLayerProps) {
  const { callouts, camera, canvasWidth, canvasHeight, pointNames, leftInset = 0, topInset = 12, bottomInset = 12 } = props;
  const [, forceUpdate] = useState(0);
  const frameRef = useRef(0);
  const positionsRef = useRef<Map<string, Placed>>(new Map());

  useEffect(() => {
    if (!camera || callouts.length === 0) return;
    let active = true;

    const update = () => {
      if (!active) return;
      frameRef.current = requestAnimationFrame(update);

      let changed = false;
      for (const c of callouts) {
        const worldPos = new T.Vector3(c.position[0], c.position[1], c.position[2]);
        const screenPos = worldPos.clone().project(camera);

        const ax = (screenPos.x * 0.5 + 0.5) * canvasWidth;
        const ay = (-screenPos.y * 0.5 + 0.5) * canvasHeight;

        // 停靠到锚点的对侧：锚点在右半边 → 卡片停左边，保证卡片不压住穴位
        const dock: -1 | 1 = ax > canvasWidth * 0.55 ? -1 : 1;
        const { w: cardW, h: cardH } = cardSize(c.mode);
        const x = dock === -1 ? leftInset + DOCK_MARGIN : canvasWidth - cardW - DOCK_MARGIN;
        const y = Math.max(topInset, Math.min(canvasHeight - cardH - bottomInset, ay - cardH / 2));

        const visible = screenPos.z < 1
          && screenPos.x > -1.2 && screenPos.x < 1.2
          && screenPos.y > -1.2 && screenPos.y < 1.2;

        const prev = positionsRef.current.get(c.code);
        if (!prev || prev.ax !== ax || prev.ay !== ay || prev.x !== x || prev.y !== y
          || prev.visible !== visible || prev.dock !== dock) {
          positionsRef.current.set(c.code, { x, y, ax, ay, visible, opacity: 1, dock });
          changed = true;
        }
      }
      if (changed) forceUpdate((n) => n + 1);
    };
    update();

    return () => { active = false; cancelAnimationFrame(frameRef.current); };
  }, [camera, callouts, canvasWidth, canvasHeight, leftInset, topInset, bottomInset]);

  const calloutsWithPos = callouts.map((c) => {
    const pos = positionsRef.current.get(c.code);
    if (pos) {
      return {
        ...c,
        screenX: pos.x, screenY: pos.y,
        anchorX: pos.ax, anchorY: pos.ay,
        visible: pos.visible, opacity: pos.opacity,
      };
    }
    return c;
  });

  if (callouts.length === 0) return null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden" }}>
      <svg style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }}>
        {calloutsWithPos.filter((c) => c.visible).map((c) => {
          const placed = positionsRef.current.get(c.code);
          const dock = placed?.dock ?? (c.anchorX > canvasWidth * 0.55 ? -1 : 1);
          const { w: cardW, h: cardH } = cardSize(c.mode);

          // 引导线起点：卡片朝向穴位那条边的中部（垂直夹在卡片高度内）
          const sy = Math.max(c.screenY + 16, Math.min(c.screenY + cardH - 16, c.anchorY));
          const sx = dock === -1 ? c.screenX + cardW : c.screenX;
          const cx = (sx + c.anchorX) / 2;

          return (
            <g key={c.code}>
              <path
                d={`M ${sx} ${sy} Q ${cx} ${sy} ${c.anchorX} ${c.anchorY}`}
                fill="none" stroke="rgba(184,134,11,0.45)" strokeWidth="1" strokeDasharray="4,3"
              />
              <circle cx={c.anchorX} cy={c.anchorY} r="3.5" fill="#b8860b" />
              <circle cx={c.anchorX} cy={c.anchorY} r="7" fill="none" stroke="rgba(184,134,11,0.5)" strokeWidth="1" />
            </g>
          );
        })}
      </svg>
      {calloutsWithPos.map((c) => (
        <PointCallout key={c.code} data={c} viewportWidth={canvasWidth} pointNames={pointNames}
          onDetail={() => props.onDetail(c.code)}
          onClose={() => props.onClose(c.code)}
          onClassic={() => props.onClassic(c.code)}
          onTabChange={(tab) => props.onTabChange(c.code, tab)}
          onRelationPoint={(code) => props.onRelationPoint?.(code)}
          onRelationSymptom={(s) => props.onRelationSymptom?.(s)}
          onRelationMeridian={(id) => props.onRelationMeridian?.(id)}
          onRelationPrinciple={(p) => props.onRelationPrinciple?.(p)}
        />
      ))}
    </div>
  );
}
