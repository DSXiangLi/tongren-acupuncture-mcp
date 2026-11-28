/**
 * bridge-meridian-gaps.ts — 修补经络路径里的「意外小断点」
 *
 * 背景（docs/progress/2026-11-28-UI十项问题根因与修复.md §F）：
 * `meridian-surface.json` 的源数据在两类地方会断开：
 *   1. 支脉转换：BL41 / BL55 / KI11 / LR13 / ST9 / GV25（主动断点，0.14~0.96m）；
 *   2. 生成时的射线失败/跳点：手背、面部、脚趾等 0.03~0.12m 的小断点。
 * 第 2 类在渲染层被 `POLYLINE_BREAK = 0.03` 切成独立管子，两端开口，看起来就是「线中间断了」。
 *
 * 做法：
 *   - 对每条路径，去重相邻重复点后，找相邻节点距离 ∈ (0.03, 0.12] 的「意外断点」；
 *   - 在两点之间按 ≤1cm 采样，每个采样用 `closestOnSkin` 投回皮肤并取法线；
 *   - 若采样点离皮肤太远（>0.04，说明直线穿过关节/指缝），放弃这一处，不硬连；
 *   - >0.12m 的断点保留（支脉转换，不能凭空连）。
 *
 * 幂等：已修补的数据不会再有 0.03~0.12 的断点，重复跑不会继续插入。
 *
 * 用法：`npx tsx scripts/bridge-meridian-gaps.ts [--dry]`
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSkinSurface, closestOnSkin } from "./lib/skin-surface.ts";

const ROOT = process.cwd();
const dry = process.argv.includes("--dry");
const FILE = join(ROOT, "data/models/meridian-surface.json");

const GAP_MIN = 0.03;      // 渲染层切段阈值：低于它的跳变本来就不会断
const GAP_MAX = 0.12;      // 超过它的断点按支脉转换保留
const STEP = 0.01;         // 插值步长
const MAX_SNAP = 0.04;     // 插值点离皮肤超过 4cm 就放弃（直线穿关节/指缝）

const skin = loadSkinSurface(ROOT);
const data = JSON.parse(readFileSync(FILE, "utf-8"));
const paths: Array<{ id: string; vertices: number[]; normals?: number[] }> = data.paths ?? [];
if (!paths.length) throw new Error("meridian-surface.json 没有 paths");

interface Node { p: [number, number, number]; n: [number, number, number] }

function toNodes(vertices: number[], normals?: number[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    const p: [number, number, number] = [vertices[i], vertices[i + 1], vertices[i + 2]];
    const last = out[out.length - 1];
    if (last && Math.hypot(last.p[0] - p[0], last.p[1] - p[1], last.p[2] - p[2]) <= 1e-6) continue;
    const n: [number, number, number] = normals
      ? [normals[i], normals[i + 1], normals[i + 2]]
      : [0, 1, 0];
    out.push({ p, n });
  }
  return out;
}

const report: Array<{ id: string; before: number; after: number; inserted: number; bridged: number; skipped: number; keptBig: number }> = [];

/** 一遍桥接：返回新的节点序列与计数。重复跑到没有新插入，处理「桥接后产生的新小缝」。 */
function bridgePass(nodes: Node[]): { out: Node[]; inserted: number; bridged: number; skipped: number; keptBig: number } {
  const out: Node[] = [];
  let inserted = 0, bridged = 0, skipped = 0, keptBig = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    if (i === 0) { out.push(a); continue; }
    const b = nodes[i - 1];
    const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]);

    if (d > GAP_MAX) {
      // 支脉转换：保留断点
      keptBig++;
      out.push(a);
      continue;
    }
    if (d <= GAP_MIN) {
      out.push(a);
      continue;
    }

    // 小断点：尝试沿皮肤桥接
    const steps = Math.max(2, Math.ceil(d / STEP));
    const samples: Node[] = [];
    let ok = true;
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const px = b.p[0] + (a.p[0] - b.p[0]) * t;
      const py = b.p[1] + (a.p[1] - b.p[1]) * t;
      const pz = b.p[2] + (a.p[2] - b.p[2]) * t;
      const h = closestOnSkin(skin, px, py, pz);
      if (h.d > MAX_SNAP) { ok = false; break; }
      samples.push({ p: [h.x, h.y, h.z], n: [h.nx, h.ny, h.nz] });
    }
    if (ok && samples.length) {
      // 桥接后的每一步必须 ≤ 切段阈值，否则说明采样被「最近皮肤」吸回了端点
      // （指缝/关节处：弦从两指之间穿过，最近点只能是两侧），插了也还是断。
      let maxStep = 0;
      const seq = [b, ...samples, a];
      for (let j = 1; j < seq.length; j++) {
        maxStep = Math.max(maxStep, Math.hypot(
          seq[j].p[0] - seq[j - 1].p[0],
          seq[j].p[1] - seq[j - 1].p[1],
          seq[j].p[2] - seq[j - 1].p[2],
        ));
      }
      if (maxStep > GAP_MIN + 1e-3) { ok = false; }
      else { out.push(...samples); inserted += samples.length; bridged++; }
    }
    if (!ok) skipped++;
    out.push(a);
  }
  return { out, inserted, bridged, skipped, keptBig };
}

for (const path of paths) {
  const before = toNodes(path.vertices, path.normals).length;
  let nodes = toNodes(path.vertices, path.normals);
  let inserted = 0, bridged = 0, skipped = 0, keptBig = 0;
  for (let pass = 0; pass < 4; pass++) {
    const r = bridgePass(nodes);
    nodes = r.out;
    inserted += r.inserted;
    bridged += r.bridged;
    skipped += r.skipped;
    if (pass === 0) keptBig = r.keptBig;
    if (r.inserted === 0) break;
  }

  // 输出连续节点（渲染层 toNodes 会按 1e-10 去重，这里不重复写端点）
  path.vertices = nodes.flatMap((nd) => nd.p.map((v) => +v.toFixed(6)));
  path.normals = nodes.flatMap((nd) => nd.n.map((v) => +v.toFixed(4)));
  report.push({
    id: path.id,
    before,
    after: nodes.length,
    inserted, bridged, skipped, keptBig,
  });
}

const totalInserted = report.reduce((n, r) => n + r.inserted, 0);
const totalBridged = report.reduce((n, r) => n + r.bridged, 0);
const totalSkipped = report.reduce((n, r) => n + r.skipped, 0);
const totalBig = report.reduce((n, r) => n + r.keptBig, 0);

console.log("id\tbefore\tafter\tinserted\tbridged\tskipped\tkeptBig");
for (const r of report) {
  console.log(`${r.id}\t${r.before}\t${r.after}\t${r.inserted}\t${r.bridged}\t${r.skipped}\t${r.keptBig}`);
}
console.log(`\n合计：插入 ${totalInserted} 点 / 桥接 ${totalBridged} 处 / 放弃 ${totalSkipped} 处（插值离肤 >${MAX_SNAP}）/ 保留大断点 ${totalBig} 处`);

const out = {
  version: 3,
  generator: "scripts/bridge-meridian-gaps.ts",
  source: data.source ?? "tcm-3d app/meridian-surface.json（BodyParts3D 4.0，CC BY 4.0）",
  note: "顶点已贴肤并写入 normals；0.03–0.12m 的意外小断点已沿皮肤桥接，>0.12m 的支脉断点保留",
  points: data.points,
  paths,
};

if (dry) {
  console.log("\n--dry：未写盘");
} else {
  writeFileSync(FILE, JSON.stringify(out));
  console.log(`\n✔ 已写入 ${FILE}（${(JSON.stringify(out).length / 1024).toFixed(0)} KB）`);
}
