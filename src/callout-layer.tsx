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
import { PerspectiveCamera, Vector3 } from "three";
import { PointCallout, type PointCalloutData } from "./point-callout.tsx";
import { placeDocked } from "./dock.ts";

/** 标注卡尺寸（必须与 point-callout.tsx 里的真实宽高一致） */
function cardSize(mode: "compact" | "expanded", compactW = 220): { w: number; h: number } {
  return mode === "expanded" ? { w: 340, h: 480 } : { w: compactW, h: 196 };
}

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
  camera: PerspectiveCamera | null;
  canvasWidth: number;
  canvasHeight: number;
  /** 每帧读 canvas 真实矩形；返回 null 时退回 canvasWidth/Height */
  getCanvasRect?: () => { width: number; height: number } | null;
  /** 引线锚点：最正对相机的可见实例世界坐标（不用数据库原始坐标，避免指错侧） */
  anchorWorldOf?: (code: string, side?: 1 | -1) => [number, number, number] | null;
  /** 左侧被抽屉占用时，左停靠要避开，否则卡片会被压在面板底下 */
  leftInset?: number;
  /** 右侧被书架占用时，右停靠要避开（书架宽度可拖，必须由外部算好传进来） */
  rightInset?: number;
  /** code → 本经第 N 穴 / 共 M 穴（由 meridian-info 注入，卡片据此显示序位与导航） */
  pointSeq?: Map<string, { index: number; total: number }>;
  /** 本经上一穴 / 下一穴 */
  onNav?: (code: string, dir: -1 | 1) => void;
  /** 顶部被视图控件占用（卡片头部/× 会被压住） */
  topInset?: number;
  /** 底部被工具栏占用 */
  bottomInset?: number;
  pointNames?: Map<string, string>;
  onDetail: (code: string) => void;
  onClose: (code: string) => void;
  onClassic: (code: string, book?: string) => void;
  onTabChange: (code: string, tab: "basic" | "indications" | "classics" | "relations") => void;
  onRelationPoint?: (code: string, keepHighlight?: boolean) => void;
  onRelationSymptom?: (symptom: string) => void;
  onRelationMeridian?: (id: string) => void;
  onRelationPrinciple?: (principle: string) => void;
  onRelationCombo?: (codes: string[]) => void;
  /** 就这个穴问 AI */
  onAsk?: (code: string) => void;
}

export function CalloutLayer(props: CalloutLayerProps) {
  const { callouts, camera, canvasWidth, canvasHeight, getCanvasRect, anchorWorldOf, pointNames, leftInset = 0, rightInset = 0, topInset = 12, bottomInset = 12 } = props;
  const [, forceUpdate] = useState(0);
  const frameRef = useRef(0);
  const positionsRef = useRef<Map<string, Placed>>(new Map());

  useEffect(() => {
    if (!camera || callouts.length === 0) return;
    let active = true;

    const update = () => {
      if (!active) return;
      frameRef.current = requestAnimationFrame(update);

      const rect = getCanvasRect?.();
      const cw = rect?.width ?? canvasWidth;
      const ch = rect?.height ?? canvasHeight;

      let changed = false;
      // 窄视口让紧凑卡收窄，减少遮挡面积（渲染宽度必须与这里一致）
      const compactW = cw < 900 ? 200 : 220;
      for (const c of callouts) {
        // 锚点用「当前最正对相机的可见实例」，与发光/hover/点击同一选例；
        // 数据库原始坐标在侧视时可能指向身体另一侧（双侧穴镜像）。
        const world = anchorWorldOf?.(c.code, c.side) ?? c.position;
        const worldPos = new Vector3(world[0], world[1], world[2]);
        const screenPos = worldPos.clone().project(camera);

        const ax = (screenPos.x * 0.5 + 0.5) * cw;
        const ay = (-screenPos.y * 0.5 + 0.5) * ch;

        // 停靠到锚点的对侧：锚点在右半边 → 卡片停左边，保证卡片不压住穴位
        // （算法与名牌层共用 dock.ts，避免两处实现漂移）
        const { w: cardW, h: cardH } = cardSize(c.mode, compactW);
        const { x, y, dock } = placeDocked({
          ax, ay, w: cardW, h: cardH,
          canvasWidth: cw, canvasHeight: ch, leftInset, rightInset, topInset, bottomInset,
        });

        const visible = screenPos.z < 1
          && screenPos.x > -1.2 && screenPos.x < 1.2
          && screenPos.y > -1.2 && screenPos.y < 1.2;
        // 亚像素量化：相机阻尼收敛时锚点每帧只动零点几个像素，若照原样写入 state，
        // 卡片 DOM 会被每帧重排（React 每帧 forceUpdate），既费 CPU 又让 Playwright
        // 判定元素「一直在动」而点不中。取到 0.5px 后收敛即静止。
        const qx = Math.round(x * 2) / 2;
        const qy = Math.round(y * 2) / 2;
        const qax = Math.round(ax * 2) / 2;
        const qay = Math.round(ay * 2) / 2;

        const prev = positionsRef.current.get(c.code);
        if (!prev || prev.ax !== qax || prev.ay !== qay || prev.x !== qx || prev.y !== qy
          || prev.visible !== visible || prev.dock !== dock) {
          positionsRef.current.set(c.code, { x: qx, y: qy, ax: qax, ay: qay, visible, opacity: 1, dock });
          changed = true;
        }
      }
      if (changed) forceUpdate((n) => n + 1);
    };
    update();

    return () => { active = false; cancelAnimationFrame(frameRef.current); };
  }, [camera, callouts, canvasWidth, canvasHeight, getCanvasRect, anchorWorldOf, leftInset, rightInset, topInset, bottomInset]);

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

  const cw = getCanvasRect?.()?.width ?? canvasWidth;
  const compactW = cw < 900 ? 200 : 220;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden" }}>
      <svg style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }}>
        {calloutsWithPos.filter((c) => c.visible).map((c) => {
          const placed = positionsRef.current.get(c.code);
          const dock = placed?.dock ?? (c.anchorX > cw * 0.55 ? -1 : 1);
          const { w: cardW, h: cardH } = cardSize(c.mode, compactW);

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
      {calloutsWithPos.map((c) => {
        const seq = props.pointSeq?.get(c.code);
        return (
          <PointCallout key={c.code}
            data={seq ? { ...c, pointIndex: seq.index, pointTotal: seq.total } : { ...c, pointIndex: null }}
            viewportWidth={canvasWidth}
            cardWidth={c.mode === "compact" ? compactW : 340}
            pointNames={pointNames}
            onDetail={() => props.onDetail(c.code)}
            onClose={() => props.onClose(c.code)}
            onNav={(dir) => props.onNav?.(c.code, dir)}
            onClassic={(book) => props.onClassic(c.code, book)}
            onTabChange={(tab) => props.onTabChange(c.code, tab)}
            onRelationPoint={(code, keep) => props.onRelationPoint?.(code, keep)}
            onRelationSymptom={(s) => props.onRelationSymptom?.(s)}
            onRelationMeridian={(id) => props.onRelationMeridian?.(id)}
            onRelationPrinciple={(p) => props.onRelationPrinciple?.(p)}
            onRelationCombo={(codes) => props.onRelationCombo?.(codes)}
            onAsk={() => props.onAsk?.(c.code)}
          />
        );
      })}
    </div>
  );
}
