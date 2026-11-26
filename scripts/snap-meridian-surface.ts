/**
 * snap-meridian-surface.ts — 把经络路径重投影回皮肤，并写入逐顶点法线
 *
 * 用法：`npx tsx scripts/snap-meridian-surface.ts [--dry]`
 *
 * 为什么必须做（docs/design/26 §3）：`meridian-surface.json` 来自 tcm-3d 的预投影，
 * 顶点被烘成「恒定离肤 4mm」（实测 med 0.0040 / p90 0.0055 / max 0.0181，世界单位≈米）。
 * 那是给 1px 线框防 z-fighting 用的；现在经络是有半径的管子，这 4mm 就成了一条看得见的浮桥。
 *
 * 做法：
 *   1. 每个顶点求「到皮肤（FJ2810，5368 面）的最近点」→ 新坐标就取最近点（偏移 0）；
 *   2. 同时存下该处法线（三顶点法线按重心权重插值后归一）→ 运行时按管半径沿法线顶出：
 *      `P + N × (0.55 × radius)`，于是管子底沿埋进皮肤 0.45r、顶沿露出 1.55r，看起来是「长在体表」。
 *   3. schema 向后兼容：只**新增** `normals` 字段，`vertices` / `points` 结构不变，前端读旧数据也不会崩。
 *
 * 幂等：重复跑结果一致（最近点映射是确定性的）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSkinSurface, closestOnSkin, stats } from "./lib/skin-surface.ts";

const ROOT = process.cwd();
const dry = process.argv.includes("--dry");
const FILE = join(ROOT, "data/models/meridian-surface.json");

const skin = loadSkinSurface(ROOT);
const data = JSON.parse(readFileSync(FILE, "utf-8"));
const paths: Array<{ id: string; vertices: number[]; normals?: number[] }> = data.paths ?? [];
if (!paths.length) throw new Error("meridian-surface.json 没有 paths");

const beforeAll: number[] = [];
const report: Array<{ id: string; n: number; medBefore: number; p90Before: number; maxBefore: number; maxStep: number }> = [];

for (const p of paths) {
  const v = p.vertices;
  const n = v.length;
  const outPos = new Float32Array(n);
  const outNrm = new Float32Array(n);
  const dsBefore: number[] = [];
  let maxStep = 0;
  let prev: [number, number, number] | null = null;

  for (let i = 0; i + 2 < n; i += 3) {
    const h = closestOnSkin(skin, v[i], v[i + 1], v[i + 2]);
    dsBefore.push(h.d);
    outPos[i] = h.x; outPos[i + 1] = h.y; outPos[i + 2] = h.z;
    outNrm[i] = h.nx; outNrm[i + 1] = h.ny; outNrm[i + 2] = h.nz;
    if (prev) {
      // 只在「原始也连续」的点对之间量步长：数据是 LineSegments 顶点对，段与段之间本来就会跳
      // （BL 有 0.96 的回跳），把段间跳变算进来会得到 0.18~0.23 的假异常。
      const origStep = Math.hypot(v[i] - v[i - 3], v[i + 1] - v[i - 2], v[i + 2] - v[i - 1]);
      if (origStep > 0 && origStep < 0.03) {
        maxStep = Math.max(maxStep, Math.hypot(h.x - prev[0], h.y - prev[1], h.z - prev[2]));
      }
    }
    prev = [h.x, h.y, h.z];
  }

  const sb = stats(dsBefore);
  beforeAll.push(...dsBefore);
  report.push({
    id: p.id, n: dsBefore.length,
    medBefore: sb.med, p90Before: sb.p90, maxBefore: sb.max,
    maxStep: +maxStep.toFixed(4),
  });

  p.vertices = Array.from(outPos, (x) => +x.toFixed(6));
  p.normals = Array.from(outNrm, (x) => +x.toFixed(4));
}

const b = stats(beforeAll);
console.log(`皮肤面：FJ2810 · ${skin.triCount} 面 · 路径 ${paths.length} 条 · 顶点 ${b.n} 个`);
console.log("id\tn\t改前med\t改前p90\t改前max\t贴肤后最大步长");
for (const r of report) {
  console.log(`${r.id}\t${r.n}\t${r.medBefore}\t${r.p90Before}\t${r.maxBefore}\t${r.maxStep}`);
}
console.log(`\n改前总计 med=${b.med} p90=${b.p90} max=${b.max}`);

const out = {
  version: 2,
  generator: "scripts/snap-meridian-surface.ts",
  source: data.source ?? "tcm-3d app/meridian-surface.json（BodyParts3D 4.0，CC BY 4.0）",
  note: "顶点已重投影到皮肤（FJ2810）；normals 供运行时按管半径沿法线顶出 P+N*0.55r",
  points: data.points,
  paths,
};

if (dry) {
  console.log("\n--dry：未写盘");
} else {
  writeFileSync(FILE, JSON.stringify(out));
  console.log(`\n✔ 已写入 ${FILE}（${(JSON.stringify(out).length / 1024).toFixed(0)} KB）`);
}
