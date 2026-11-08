/**
 * teaching-overlay.tsx — 穴位标记 + 经络线 + Raycasting
 * 使用 meridian-surface.json 中烘焙好的皮肤表面投影坐标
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
}

export function useTeachingOverlay(props: TeachingOverlayProps) {
  const {
    scene, camera, renderer, points, meridians,
    meridianSurfaceData, highlightedPoints, highlightedMeridian,
    showPoints, showMeridians, onPointClick,
  } = props;

  const rootRef = useRef<T.Group | null>(null);
  const markersRef = useRef<T.Mesh[]>([]);

  useEffect(() => {
    if (!scene) return;

    const root = new T.Group();
    root.name = "teaching-overlay";
    scene.add(root);
    rootRef.current = root;

    const dots = new T.Group();
    root.add(dots);

    const sphere = new T.SphereGeometry(0.003, 10, 8);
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
        dot.userData = { point: point.code, side, meridianId: point.meridianId };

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

    // Raycasting
    const raycaster = new T.Raycaster();
    const pointer = new T.Vector2();

    const onPointerUp = (e: PointerEvent) => {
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
      }
    };

    renderer.domElement.addEventListener("pointerup", onPointerUp);

    return () => {
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      markers.forEach((m) => { m.geometry.dispose(); (m.material as T.Material).dispose(); });
      normalMat.dispose();
      meridianMats.forEach((m) => m.dispose());
      meridianRoot.children.forEach((o) => {
        const l = o as T.LineSegments;
        l.geometry.dispose();
        (l.material as T.Material).dispose();
      });
      scene.remove(root);
    };
  }, [scene, points, meridians, meridianSurfaceData, onPointClick]);

  // Update highlight state
  useEffect(() => {
    if (!rootRef.current) return;
    const dots = rootRef.current.children[0] as T.Group;
    if (!dots) return;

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
  }, [highlightedPoints, highlightedMeridian, showPoints, meridians]);

  // Update meridian visibility
  useEffect(() => {
    if (!rootRef.current) return;
    const meridianRoot = rootRef.current.children[1] as T.Group;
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
