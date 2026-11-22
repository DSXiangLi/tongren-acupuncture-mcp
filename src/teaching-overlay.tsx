/**
 * teaching-overlay.tsx — 穴位标记 + 经络线 + Raycasting
 * 使用 meridian-surface.json 中烘焙好的皮肤表面投影坐标
 * - 选中/高亮穴位显示中文名标签（canvas sprite，始终面向相机）
 * - 点击空白处（未命中穴位）触发 onEmptyClick 取消选中
 */
import * as T from "three";
import { useEffect, useRef } from "react";

export interface PointData {
  code: string;
  name: string;
  meridianId: string;
  position: [number, number, number];
  normal: [number, number, number];
  midline: boolean;
}

export interface MeridianData {
  id: string;
  name: string;
  color: string;
}

export interface TeachingOverlayProps {
  scene: T.Scene;
  camera: T.PerspectiveCamera;
  renderer: T.WebGLRenderer;
  points: PointData[];
  meridians: MeridianData[];
  meridianSurfaceData?: any;
  highlightedPoints: string[];
  highlightedMeridian: string | null;
  showPoints: boolean;
  showMeridians: boolean;
  onPointClick?: (code: string, side: 1 | -1) => void;
  onEmptyClick?: () => void;
}

/** 绘制圆角矩形路径（兼容不支持 ctx.roundRect 的环境） */
function roundRectPath(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

/** 生成中文名标签 sprite（canvas → texture） */
function makeLabelSprite(text: string): T.Sprite {
  const fontSize = 56;
  const font = `${fontSize}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
  const canvas = document.createElement("canvas");
  const measure = canvas.getContext("2d")!;
  measure.font = font;
  const textW = Math.ceil(measure.measureText(text).width);
  const padX = 24, padY = 16;
  canvas.width = textW + padX * 2;
  canvas.height = fontSize + padY * 2;

  const c = canvas.getContext("2d")!;
  c.font = font;
  c.textBaseline = "middle";
  c.fillStyle = "rgba(20,20,36,0.9)";
  c.beginPath();
  roundRectPath(c, 0, 0, canvas.width, canvas.height, 14);
  c.fill();
  c.strokeStyle = "rgba(233,174,88,0.85)";
  c.lineWidth = 2;
  c.stroke();
  c.fillStyle = "#e9ae58";
  c.textAlign = "center";
  c.fillText(text, canvas.width / 2, canvas.height / 2 + 2);

  const tex = new T.CanvasTexture(canvas);
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
  const sprite = new T.Sprite(mat);
  const h = 0.09; // 世界单位高度
  sprite.scale.set(h * (canvas.width / canvas.height), h, 1);
  sprite.renderOrder = 999;
  return sprite;
}

function disposeLabelGroup(group: T.Group) {
  for (const o of group.children) {
    const s = o as T.Sprite;
    (s.material as T.SpriteMaterial).map?.dispose();
    (s.material as T.SpriteMaterial).dispose();
  }
  group.clear();
}

export function useTeachingOverlay(props: TeachingOverlayProps) {
  const {
    scene, camera, renderer, points, meridians,
    meridianSurfaceData, highlightedPoints, highlightedMeridian,
    showPoints, showMeridians, onPointClick, onEmptyClick,
  } = props;

  const rootRef = useRef<T.Group | null>(null);
  const markersRef = useRef<T.Mesh[]>([]);
  const labelGroupRef = useRef<T.Group | null>(null);
  const meridianRootRef = useRef<T.Group | null>(null);

  useEffect(() => {
    if (!scene) return;

    const root = new T.Group();
    root.name = "teaching-overlay";
    scene.add(root);
    rootRef.current = root;

    const dots = new T.Group();
    root.add(dots);

    // 中文名标签层（动态重建）
    const labelGroup = new T.Group();
    labelGroup.name = "labels";
    root.add(labelGroup);
    labelGroupRef.current = labelGroup;

    const sphere = new T.SphereGeometry(0.007, 12, 10);
    const normalMat = new T.MeshStandardMaterial({
      color: "#4e958b", emissive: "#24463e", emissiveIntensity: 0.25, roughness: 0.3,
    });

    const meridianMats = new Map<string, T.MeshStandardMaterial>();
    for (const m of meridians) {
      meridianMats.set(m.id, new T.MeshStandardMaterial({ color: m.color, roughness: 0.4 }));
    }

    // Build baked position lookup from meridian-surface.json
    const bakedPositions = new Map<string, { position: number[]; normal: number[] }>();
    if (meridianSurfaceData?.points) {
      for (const bp of meridianSurfaceData.points) {
        const target = bp.target;
        if (target && target.position) {
          bakedPositions.set(bp.key, {
            position: target.position,
            normal: target.normal || [0, 0, 1],
          });
        }
      }
    }

    const markers: T.Mesh[] = [];
    markersRef.current = markers;

    // Create point markers using baked surface positions when available
    for (const point of points) {
      const sides = point.midline ? [1] : [1, -1] as (1 | -1)[];
      for (const side of sides) {
        const dot = new T.Mesh(sphere, normalMat.clone());
        dot.userData = { point: point.code, name: point.name, side, meridianId: point.meridianId };

        // Try baked position first (skin-projected), fall back to original
        const bakeKey = `${point.code}:${point.midline ? 1 : side}`;
        const baked = bakedPositions.get(bakeKey);
        let pos: number[];
        if (baked) {
          pos = baked.position;
        } else {
          // Use original position
          pos = point.position;
        }

        // For left side (side=-1), mirror X if using original coords
        // Baked coords are already correctly sided
        if (!baked && side === -1) {
          dot.position.set(-pos[0], pos[1], pos[2]);
        } else {
          dot.position.set(pos[0], pos[1], pos[2]);
        }

        // Offset slightly along normal to avoid z-fighting
        if (baked) {
          const n = baked.normal;
          dot.position.x += n[0] * 0.003;
          dot.position.y += n[1] * 0.003;
          dot.position.z += n[2] * 0.003;
        }

        dots.add(dot);
        markers.push(dot);
      }
    }

    // Create meridian lines from baked surface data
    const meridianRoot = new T.Group();
    meridianRoot.name = "meridian-paths";
    root.add(meridianRoot);
    meridianRootRef.current = meridianRoot;

    if (meridianSurfaceData?.paths) {
      for (const path of meridianSurfaceData.paths) {
        const meridian = meridians.find((m) => m.id === path.id);
        if (!meridian || !path.vertices) continue;
        const line = new T.LineSegments(
          new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(path.vertices, 3)),
          new T.LineBasicMaterial({ color: meridian.color, transparent: true, opacity: 0.8, linewidth: 3 })
        );
        line.userData.meridian = path.id;
        meridianRoot.add(line);
      }
    }

    // Raycasting（带拖拽检测：只有"点击"（位移小）才命中穴位/触发空白取消）
    const raycaster = new T.Raycaster();
    const pointer = new T.Vector2();
    let downX = 0, downY = 0, down = false;

    const onPointerDown = (e: PointerEvent) => {
      down = true;
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      const moved = dx * dx + dy * dy > 36; // 超过 6px 视为拖拽
      down = false;
      if (moved) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(pointer, camera);

      const visibleMarkers = markers.filter((m) => m.visible);
      const hits = raycaster.intersectObjects(visibleMarkers, false);
      if (hits.length > 0) {
        const hit = hits[0];
        const code = hit.object.userData.point;
        const side = hit.object.userData.side as 1 | -1;
        onPointClick?.(code, side);
      } else {
        onEmptyClick?.();
      }
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    return () => {
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      markers.forEach((m) => { m.geometry.dispose(); (m.material as T.Material).dispose(); });
      normalMat.dispose();
      meridianMats.forEach((m) => m.dispose());
      meridianRoot.children.forEach((o) => {
        const l = o as T.LineSegments;
        l.geometry.dispose();
        (l.material as T.Material).dispose();
      });
      disposeLabelGroup(labelGroup);
      scene.remove(root);
    };
  }, [scene, points, meridians, meridianSurfaceData, onPointClick, onEmptyClick]);

  // Update highlight state（含中文名标签重建）
  useEffect(() => {
    if (!rootRef.current) return;
    const dots = rootRef.current.children[0] as T.Group;
    const labelGroup = labelGroupRef.current;
    if (!dots || !labelGroup) return;

    for (const dot of dots.children as unknown as T.Mesh[]) {
      const code = dot.userData.point;
      const meridianId = dot.userData.meridianId;
      const isSelected = highlightedPoints.includes(code);
      const isMeridianHighlighted = highlightedMeridian === meridianId;

      dot.visible = showPoints;
      const mat = dot.material as T.MeshStandardMaterial;
      if (isSelected) {
        mat.color.set("#e9ae58");
        mat.emissive.set("#b17830");
        mat.emissiveIntensity = 0.5;
      } else if (isMeridianHighlighted) {
        const m = meridians.find((mm) => mm.id === meridianId);
        mat.color.set(m?.color ?? "#4e958b");
        mat.emissive.set("#24463e");
        mat.emissiveIntensity = 0.2;
      } else {
        mat.color.set("#4e958b");
        mat.emissive.set("#24463e");
        mat.emissiveIntensity = 0.2;
      }
      mat.roughness = 0.3;
      dot.scale.setScalar(isSelected ? 1.4 : 1);
    }

    // 重建选中穴位的中文名标签
    disposeLabelGroup(labelGroup);
    if (showPoints) {
      for (const dot of dots.children as unknown as T.Mesh[]) {
        const code = dot.userData.point;
        const name = dot.userData.name;
        if (!name || !highlightedPoints.includes(code)) continue;
        const sprite = makeLabelSprite(name);
        sprite.position.copy(dot.position);
        sprite.position.y += 0.07;
        labelGroup.add(sprite);
      }
    }
  }, [highlightedPoints, highlightedMeridian, showPoints, meridians]);

  // Update meridian visibility
  useEffect(() => {
    const meridianRoot = meridianRootRef.current;
    if (!meridianRoot) return;
    meridianRoot.visible = showMeridians;
    for (const line of meridianRoot.children as unknown as T.LineSegments[]) {
      const meridianId = line.userData.meridian;
      line.visible = !highlightedMeridian || highlightedMeridian === meridianId;
      if (line.material instanceof T.LineBasicMaterial) {
        line.material.opacity = highlightedMeridian === meridianId ? 1.0 : 0.7;
      }
    }
  }, [showMeridians, highlightedMeridian]);

  return { rootRef, markersRef };
}
