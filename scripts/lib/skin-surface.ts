/**
 * skin-surface.ts — 皮肤网格的「最近点 + 法线」查询（构建期工具）
 *
 * 两条查询口径：
 *   - `loadSkinSurface`：基础皮肤 `FJ2810`（5368 面），用于路径贴肤的最近点与法线；
 *   - `loadRenderedSurface`：`body-viewer-3d.tsx` 实际合并渲染的 integumentary 全部 part
 *     （皮肤 + 眉/发/唇/耻骨阴毛），用于「用户看到的体表」上的可见性/投影基准。
 *
 * 为什么需要：`data/models/meridian-surface.json` 来自 tcm-3d 的预投影，
 * 顶点被烘成「恒定离肤 4mm」（实测 med 0.0040 / 世界单位≈米），那是给 1px 线框防 z-fighting 用的。
 * 现在经络是有半径的管子，4mm 的空隙会变成一条看得见的「浮桥」，所以必须把顶点贴回皮肤，
 * 并把法线一起存进数据 —— 运行时按管半径沿法线把管子顶出（P + N × 0.55r），才能半埋半露地「长在」体表。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as T from "three";

export interface SkinSurface {
  /** 三角形顶点坐标，每 9 个 float 一个三角形 */
  tri: Float32Array;
  /** 三角形三个顶点的法线（与 tri 对齐，每 9 个 float 一个三角形） */
  triNormals: Float32Array;
  triCount: number;
}

export interface Hit {
  /** 到皮肤的最近距离（世界单位，≈米） */
  d: number;
  /** 最近点坐标 */
  x: number;
  y: number;
  z: number;
  /** 最近点处的法线（三顶点法线按最近点权重插值后归一） */
  nx: number;
  ny: number;
  nz: number;
}

/** 读模型与 atlas，返回皮肤三角面（含顶点法线） */
export function loadSkinSurface(root = process.cwd()): SkinSurface {
  const atlas = JSON.parse(readFileSync(join(root, "data/models/atlas-simple.json"), "utf-8"));
  const ab = readModelBuffer(root);

  const skin = (atlas.parts ?? []).find((p: any) => p.id === "FJ2810" && p.system === "integumentary");
  if (!skin) throw new Error("atlas-simple.json 里找不到皮肤面 FJ2810");
  return extractParts(ab, [skin]);
}

/**
 * 读「实际渲染出来的体表」：integumentary 的全部 part（皮肤 + 眉/发/唇/阴毛）。
 *
 * 为什么单独要这个：`body-viewer-3d.tsx` 把所有 integumentary 合并成 `body-skin` 参与深度测试，
 * 而 `FJ2810` 只是基础皮肤。耻骨区上方的阴毛（FJ2815）比皮肤高 3–5mm，
 * 只投到 FJ2810 的经络/穴位会被这层「皮肤色的毛」挡住（用户看到的腹前无颜色段）。
 */
export function loadRenderedSurface(root = process.cwd()): SkinSurface {
  const atlas = JSON.parse(readFileSync(join(root, "data/models/atlas-simple.json"), "utf-8"));
  const ab = readModelBuffer(root);
  const parts = (atlas.parts ?? []).filter((p: any) => p.system === "integumentary");
  if (!parts.length) throw new Error("atlas-simple.json 里没有 integumentary part");
  return extractParts(ab, parts);
}

function readModelBuffer(root: string): ArrayBuffer {
  const buf = readFileSync(join(root, "data/models/body-simple.bin"));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function extractParts(ab: ArrayBuffer, parts: any[]): SkinSurface {
  let triCount = 0;
  for (const p of parts) triCount += p.indexCount / 3;
  const tri = new Float32Array(triCount * 9);
  const triNormals = new Float32Array(triCount * 9);
  let o = 0;
  for (const part of parts) {
    const pos = new Float32Array(ab, part.positions, part.vertexCount * 3);
    // 顶点法线是 Int16 归一化（three 用 normalized attribute 解回来），这里手工 /32767
    const nrmRaw = new Int16Array(ab, part.normals, part.vertexCount * 3);
    const idx = new Uint32Array(ab, part.indices, part.indexCount);
    for (let t = 0; t < part.indexCount / 3; t++) {
      for (let k = 0; k < 3; k++) {
        const v = idx[t * 3 + k];
        tri[o + k * 3] = pos[v * 3];
        tri[o + k * 3 + 1] = pos[v * 3 + 1];
        tri[o + k * 3 + 2] = pos[v * 3 + 2];
        triNormals[o + k * 3] = nrmRaw[v * 3] / 32767;
        triNormals[o + k * 3 + 1] = nrmRaw[v * 3 + 1] / 32767;
        triNormals[o + k * 3 + 2] = nrmRaw[v * 3 + 2] / 32767;
      }
      o += 9;
    }
  }
  return { tri, triNormals, triCount };
}

interface NearestOut { x: number; y: number; z: number; wa: number; wb: number; wc: number }

/** 点到三角形的最近点（Ericson, Real-Time Collision Detection），顺带回传重心权重 */
function closestOnTri(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: NearestOut,
): void {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;

  let qx: number, qy: number, qz: number, wa = 0, wb = 0, wc = 0;
  if (d1 <= 0 && d2 <= 0) {
    qx = ax; qy = ay; qz = az; wa = 1;
  } else {
    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) {
      qx = bx; qy = by; qz = bz; wb = 1;
    } else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const v = d1 / (d1 - d3);
        qx = ax + v * abx; qy = ay + v * aby; qz = az + v * abz; wa = 1 - v; wb = v;
      } else {
        const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
        const d5 = abx * cpx + aby * cpy + abz * cpz;
        const d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) {
          qx = cx; qy = cy; qz = cz; wc = 1;
        } else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) {
            const w = d2 / (d2 - d6);
            qx = ax + w * acx; qy = ay + w * acy; qz = az + w * acz; wa = 1 - w; wc = w;
          } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
              qx = bx + w * (cx - bx); qy = by + w * (cy - by); qz = bz + w * (cz - bz); wb = 1 - w; wc = w;
            } else {
              const denom = 1 / (va + vb + vc);
              const v = vb * denom, w = vc * denom;
              qx = ax + abx * v + acx * w;
              qy = ay + aby * v + acy * w;
              qz = az + abz * v + acz * w;
              wa = 1 - v - w; wb = v; wc = w;
            }
          }
        }
      }
    }
  }
  out.x = qx; out.y = qy; out.z = qz; out.wa = wa; out.wb = wb; out.wc = wc;
}

/** 查询某点的最近皮肤点与插值法线 */
export function closestOnSkin(s: SkinSurface, px: number, py: number, pz: number): Hit {
  let best = Infinity;
  let bx = 0, by = 0, bz = 0, bnx = 0, bny = 0, bnz = 1;
  const tmp: NearestOut = { x: 0, y: 0, z: 0, wa: 0, wb: 0, wc: 0 };
  const { tri, triNormals } = s;

  for (let o = 0; o < tri.length; o += 9) {
    closestOnTri(
      px, py, pz,
      tri[o], tri[o + 1], tri[o + 2],
      tri[o + 3], tri[o + 4], tri[o + 5],
      tri[o + 6], tri[o + 7], tri[o + 8],
      tmp,
    );
    const dx = px - tmp.x, dy = py - tmp.y, dz = pz - tmp.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < best) {
      best = d2;
      bx = tmp.x; by = tmp.y; bz = tmp.z;
      let nx = triNormals[o] * tmp.wa + triNormals[o + 3] * tmp.wb + triNormals[o + 6] * tmp.wc;
      let ny = triNormals[o + 1] * tmp.wa + triNormals[o + 4] * tmp.wb + triNormals[o + 7] * tmp.wc;
      let nz = triNormals[o + 2] * tmp.wa + triNormals[o + 5] * tmp.wb + triNormals[o + 8] * tmp.wc;
      const len = Math.hypot(nx, ny, nz) || 1;
      bnx = nx / len; bny = ny / len; bnz = nz / len;
    }
  }
  return { d: Math.sqrt(best), x: bx, y: by, z: bz, nx: bnx, ny: bny, nz: bnz };
}

/** 皮肤三角面做成 three Mesh（射线查询用；法线用顶点法线，保持与数据一致） */
export function skinMesh(s: SkinSurface): T.Mesh {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(s.tri, 3));
  g.setAttribute("normal", new T.BufferAttribute(s.triNormals, 3));
  g.computeBoundingSphere();
  return new T.Mesh(g, new T.MeshBasicMaterial({ side: T.DoubleSide }));
}

/** 从正前方（+Z）打一条射线，返回该 (x,y) 上最靠前的皮肤点 */
export function frontMostOnSkin(
  mesh: T.Mesh, raycaster: T.Raycaster, x: number, y: number,
): { x: number; y: number; z: number; nx: number; ny: number; nz: number } | null {
  raycaster.set(new T.Vector3(x, y, 0.6), new T.Vector3(0, 0, -1));
  const hit = raycaster.intersectObject(mesh, false)[0];
  if (!hit) return null;
  const n = hit.face?.normal ?? new T.Vector3(0, 0, 1);
  return { x: hit.point.x, y: hit.point.y, z: hit.point.z, nx: n.x, ny: n.y, nz: n.z };
}

/** 统计一列距离的 med / p90 / max */
export function stats(ds: number[]): { n: number; med: number; p90: number; max: number } {
  const s = [...ds].sort((a, b) => a - b);
  return {
    n: s.length,
    med: s.length ? +s[s.length >> 1].toFixed(4) : 0,
    p90: s.length ? +s[Math.floor(s.length * 0.9)].toFixed(4) : 0,
    max: s.length ? +s[s.length - 1].toFixed(4) : 0,
  };
}
