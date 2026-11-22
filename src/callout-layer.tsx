/**
 * callout-layer.tsx — 标注卡浮层容器
 * 只在有标注卡时才启动 rAF 跟随循环
 */
import { useEffect, useRef, useState } from "react";
import * as T from "three";
import { PointCallout, type PointCalloutData } from "./point-callout.tsx";

/** 标注卡估算尺寸（用于视口贴边 clamp 与连接线定位） */
function cardSize(mode: "compact" | "expanded"): { w: number; h: number } {
  return mode === "expanded" ? { w: 340, h: 480 } : { w: 220, h: 150 };
}

export interface CalloutLayerProps {
  callouts: PointCalloutData[];
  camera: T.PerspectiveCamera | null;
  canvasWidth: number;
  canvasHeight: number;
  pointNames?: Map<string, string>;
  onDetail: (code: string) => void;
  onClose: (code: string) => void;
  onClassic: (code: string) => void;
  onTabChange: (code: string, tab: "basic" | "ai" | "innervation" | "relations") => void;
  onRelationPoint?: (code: string) => void;
  onRelationSymptom?: (symptom: string) => void;
  onRelationMeridian?: (id: string) => void;
  onRelationPrinciple?: (principle: string) => void;
}

export function CalloutLayer(props: CalloutLayerProps) {
  const { callouts, camera, canvasWidth, canvasHeight, pointNames } = props;
  const [, forceUpdate] = useState(0);
  const frameRef = useRef(0);
  const positionsRef = useRef<Map<string, { x: number; y: number; ax: number; ay: number; visible: boolean; opacity: number }>>(new Map());

  // Only run rAF when there are callouts AND a camera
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
        const isRight = ax > canvasWidth * 0.5;
        const isBottom = ay > canvasHeight * 0.5;

        // 卡片始终放在锚点的"屏幕内侧"，并按卡片尺寸做视口贴边 clamp
        const { w: cardW, h: cardH } = cardSize(c.mode);
        const gap = 24;
        let x = isRight ? ax - cardW - gap : ax + gap;
        let y = isBottom ? ay - cardH - gap : ay + gap;
        x = Math.max(8, Math.min(canvasWidth - cardW - 8, x));
        y = Math.max(8, Math.min(canvasHeight - cardH - 8, y));

        const visible = screenPos.z < 1 && screenPos.x > -1.1 && screenPos.x < 1.1 && screenPos.y > -1.1 && screenPos.y < 1.1;
        // 卡片始终高不透明度（背面 0.92、正面 1.0），确保文字清晰可读
        const opacity = screenPos.z > 0.5 ? 0.92 : 1.0;

        const prev = positionsRef.current.get(c.code);
        if (!prev || prev.ax !== ax || prev.ay !== ay || prev.visible !== visible || prev.opacity !== opacity) {
          positionsRef.current.set(c.code, { x, y, ax, ay, visible, opacity });
          changed = true;
        }
      }
      if (changed) forceUpdate((n) => n + 1);
    };
    update();

    return () => { active = false; cancelAnimationFrame(frameRef.current); };
  }, [camera, callouts, canvasWidth, canvasHeight]);

  // Merge computed positions into callout data
  const calloutsWithPos = callouts.map((c) => {
    const pos = positionsRef.current.get(c.code);
    if (pos) {
      return { ...c, screenX: pos.x, screenY: pos.y, anchorX: pos.ax, anchorY: pos.ay, visible: pos.visible, opacity: pos.opacity };
    }
    return c;
  });

  if (callouts.length === 0) return null;

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden" }}>
      <svg style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }}>
        {calloutsWithPos.filter((c) => c.visible).map((c) => {
          const isRight = c.anchorX > canvasWidth * 0.5;
          const { w: cardW } = cardSize(c.mode);
          return (
            <line key={c.code}
              x1={c.screenX + (isRight ? cardW : 0)} y1={c.screenY + 20}
              x2={c.anchorX} y2={c.anchorY}
              stroke="rgba(184,134,11,0.3)" strokeWidth="1" strokeDasharray="4,3"
            />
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
