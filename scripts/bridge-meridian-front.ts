/**
 * bridge-meridian-front.ts — 用皮肤网格最短路桥接前腹的大断点
 *
 * 问题：KI 在 y≈0.43→0.89、LR 在 y≈0.85→1.06 各有一段 0.23–0.46m 的断点，
 * 位置正好在中下腹。源数据在「相邻穴对距离 >0.3m」时直接跳过，渲染层只能断开。
 *
 * 不能再用直线插值：弦会穿过身体。这里在皮肤网格（FJ2810）上建无向图，
 * 对两个端点跑 Dijkstra，得到沿皮肤的最短路径；只桥接两端都在身体前侧（z>0）的断点，
 * 背侧支脉（BL）与头颈支脉（GB 等）保持原样。
 *
 * 用法：`npx tsx scripts/bridge-meridian-front.ts [--dry]`
 * 幂等：桥完再跑不会重复插点。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSkinSurface, closestOnSkin } from "./lib/skin-surface.ts";

const ROOT = process.cwd();
const dry = process.argv.includes("--dry");
const FILE = join(ROOT, "data/models/meridian-surface.json");
const GAP_MIN = 0.12;   // 小断点已由 bridge-meridian-gaps.ts 处理
const GAP_MAX = 0.60;   // 更大的更可能是支脉，别自作主张
const FRONT_Z = 0.0;    // 两端 z 都 >0 才在身体前侧
const FRONT_GRAPH_Z = 0.005; // 图只用前侧顶点，防止最短路绕到侧/背

const skin = loadSkinSurface(ROOT);
const data = JSON.parse(readFileSync(FILE, "utf-8"));
const paths: Array<{ id: string; vertices: number[]; normals?: number[] }> = data.paths ?? [];
if (!paths.length) throw new Error("meridian-surface.json 没有 paths");

// ---- 皮肤图：三角形边 → 邻接表 ----
const verts: Array<[number, number, number]> = [];
const vertMap = new Map<string, number>();
const keyOf = (x: number, y: number, z: number) =>
  `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
const adj: Array<Array<{ to: number; w: number }>> = [];
function vertexId(x: number, y: number, z: number): number {
  const k = keyOf(x, y, z);
  const hit = vertMap.get(k);
  if (hit !== undefined) return hit;
  const id = verts.length;
  vertMap.set(k, id);
  verts.push([x, y, z]);
  adj.push([]);
  return id;
}
for (let o = 0; o < skin.tri.length; o += 9) {
  const ids = [
    vertexId(skin.tri[o], skin.tri[o + 1], skin.tri[o + 2]),
    vertexId(skin.tri[o + 3], skin.tri[o + 4], skin.tri[o + 5]),
    vertexId(skin.tri[o + 6], skin.tri[o + 7], skin.tri[o + 8]),
  ];
  for (let k = 0; k < 3; k++) {
    const a = ids[k], b = ids[(k + 1) % 3];
    const A = verts[a], B = verts[b];
    // 只保留前侧边，避免最短路绕到侧腹/后背（那会得到 1.5–2m 的假路径）
    if (A[2] <= FRONT_GRAPH_Z || B[2] <= FRONT_GRAPH_Z) continue;
    const w = Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
    adj[a].push({ to: b, w });
    adj[b].push({ to: a, w });
  }
}
console.log(`皮肤图：${verts.length} 顶点 / ${skin.triCount} 三角形`);

function nearestVertex(p: [number, number, number]): number {
  let best = -1, bestD = Infinity;
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    if (v[2] <= FRONT_GRAPH_Z) continue;
    const d = (v[0] - p[0]) ** 2 + (v[1] - p[1]) ** 2 + (v[2] - p[2]) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

class Heap {
  private a: Array<{ d: number; i: number }> = [];
  push(d: number, i: number) { this.a.push({ d, i }); this.up(this.a.length - 1); }
  pop(): { d: number; i: number } | undefined {
    if (!this.a.length) return undefined;
    const top = this.a[0];
    const last = this.a.pop()!;
    if (this.a.length) { this.a[0] = last; this.down(0); }
    return top;
  }
  private up(k: number) { while (k > 0) { const p = (k - 1) >> 1; if (this.a[p].d <= this.a[k].d) break; [this.a[p], this.a[k]] = [this.a[k], this.a[p]]; k = p; } }
  private down(k: number) { for (;;) { let m = k; const l = k * 2 + 1, r = l + 1; if (l < this.a.length && this.a[l].d < this.a[m].d) m = l; if (r < this.a.length && this.a[r].d < this.a[m].d) m = r; if (m === k) break; [this.a[m], this.a[k]] = [this.a[k], this.a[m]]; k = m; } }
}

function shortestPath(start: number, goal: number): number[] | null {
  if (start < 0 || goal < 0) return null;
  const n = verts.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const heap = new Heap();
  dist[start] = 0; heap.push(0, start);
  while (true) {
    const cur = heap.pop();
    if (!cur) break;
    if (cur.d !== dist[cur.i]) continue;
    if (cur.i === goal) break;
    for (const e of adj[cur.i]) {
      const nd = cur.d + e.w;
      if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = cur.i; heap.push(nd, e.to); }
    }
  }
  if (!isFinite(dist[goal])) return null;
  const out: number[] = [];
  for (let v = goal; v >= 0; v = prev[v]) { out.push(v); if (v === start) break; }
  out.reverse();
  return out;
}

interface Node { p: [number, number, number]; n: [number, number, number] }
function toNodes(vertices: number[], normals?: number[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    const p: [number, number, number] = [vertices[i], vertices[i + 1], vertices[i + 2]];
    const last = out[out.length - 1];
    if (last && Math.hypot(last.p[0] - p[0], last.p[1] - p[1], last.p[2] - p[2]) <= 1e-6) continue;
    const n: [number, number, number] = normals ? [normals[i], normals[i + 1], normals[i + 2]] : [0, 1, 0];
    out.push({ p, n });
  }
  return out;
}

/** 直线采样贴肤：Dijkstra 因皮肤分片绕远时的兜底（只接受贴肤且步长连续的路径） */
function straightSnap(from: [number, number, number], to: [number, number, number]): Node[] | null {
  const d = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const steps = Math.max(2, Math.ceil(d / 0.01));
  const pts: Node[] = [];
  let prev: [number, number, number] = from;
  for (let k = 1; k < steps; k++) {
    const t = k / steps;
    const x = from[0] + (to[0] - from[0]) * t;
    const y = from[1] + (to[1] - from[1]) * t;
    const z = from[2] + (to[2] - from[2]) * t;
    const h = closestOnSkin(skin, x, y, z);
    if (h.d > 0.06) return null;
    const p: [number, number, number] = [h.x, h.y, h.z];
    if (Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]) > 0.035) return null;
    prev = p;
    pts.push({ p, n: [h.nx, h.ny, h.nz] });
  }
  return pts.length ? pts : null;
}

const report: Array<{ id: string; gap: number; len: number; inserted: number; skipped: string }> = [];
for (const path of paths) {
  const nodes = toNodes(path.vertices, path.normals);
  const out: Node[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    if (i === 0) { out.push(a); continue; }
    const b = nodes[i - 1];
    const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]);
    if (d <= GAP_MIN || d > GAP_MAX || b.p[2] <= FRONT_Z || a.p[2] <= FRONT_Z) {
      out.push(a);
      continue;
    }
    const start = nearestVertex(b.p);
    const goal = nearestVertex(a.p);
    const ids = shortestPath(start, goal);
    if (!ids || ids.length < 3) {
      report.push({ id: path.id, gap: +d.toFixed(3), len: 0, inserted: 0, skipped: "no-path" });
      out.push(a);
      continue;
    }
    const pts: Node[] = [];
    let len = 0;
    let prev = b.p;
    for (let k = 1; k < ids.length - 1; k++) {
      const v = verts[ids[k]];
      len += Math.hypot(v[0] - prev[0], v[1] - prev[1], v[2] - prev[2]);
      prev = v;
      const h = closestOnSkin(skin, v[0], v[1], v[2]);
      pts.push({ p: [h.x, h.y, h.z], n: [h.nx, h.ny, h.nz] });
    }
    // 走到身体背面就放弃：说明最短路径绕了后半身
    if (pts.some((p) => p.p[2] < -0.02)) {
      report.push({ id: path.id, gap: +d.toFixed(3), len: +len.toFixed(3), inserted: 0, skipped: "backside" });
      out.push(a);
      continue;
    }
    // 绕路过长（正常贴肤路径不会超过弦长 2.2 倍）：改用直线采样贴肤兜底
    if (len > d * 2.2 + 0.15) {
      const fallback = straightSnap(b.p, a.p);
      if (fallback) {
        out.push(...fallback);
        out.push(a);
        report.push({ id: path.id, gap: +d.toFixed(3), len: +len.toFixed(3), inserted: fallback.length, skipped: "dijkstra-detour→straightSnap" });
      } else {
        report.push({ id: path.id, gap: +d.toFixed(3), len: +len.toFixed(3), inserted: 0, skipped: "detour" });
        out.push(a);
      }
      continue;
    }
    out.push(...pts);
    out.push(a);
    report.push({ id: path.id, gap: +d.toFixed(3), len: +len.toFixed(3), inserted: pts.length, skipped: "" });
  }
  path.vertices = out.flatMap((nd) => nd.p.map((v) => +v.toFixed(6)));
  path.normals = out.flatMap((nd) => nd.n.map((v) => +v.toFixed(4)));
}

console.log("id\tgap\tpathLen\tinserted\tskipped");
for (const r of report) console.log(`${r.id}\t${r.gap}\t${r.len}\t${r.inserted}\t${r.skipped || "-"}`);
const inserted = report.reduce((n, r) => n + r.inserted, 0);
console.log(`\n合计插入 ${inserted} 点 / 桥接 ${report.filter((r) => r.inserted).length} 处 / 跳过 ${report.filter((r) => r.skipped).length} 处`);

const outData = {
  version: 4,
  generator: "scripts/bridge-meridian-front.ts",
  source: data.source ?? "tcm-3d app/meridian-surface.json（BodyParts3D 4.0，CC BY 4.0）",
  note: "贴肤 + normals；0.03–0.12m 小断点已桥接；0.12–0.6m 前腹断点按皮肤最短路桥接；背侧/支脉断点保留",
  points: data.points,
  paths,
};
if (dry) console.log("\n--dry：未写盘");
else {
  writeFileSync(FILE, JSON.stringify(outData));
  console.log(`\n✔ 已写入 ${FILE}（${(JSON.stringify(outData).length / 1024).toFixed(0)} KB）`);
}
