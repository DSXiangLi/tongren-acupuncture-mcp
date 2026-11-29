/**
 * measure-skin-distance.ts — 量经络路径离皮肤多远（只读，不改数据）
 *
 * 用法：`npx tsx scripts/measure-skin-distance.ts [--json]`
 *
 * 输出每条路径的 med / p90 / max（世界单位，≈米），最后给一行总计。
 * 判据（docs/design/26 §3）：贴肤后 med ≤ 0.0005、p90 ≤ 0.0010、max ≤ 0.0030。
 * 改前基线：med 0.0040 / p90 0.0055 / max 0.0181（数据里烘死的 4mm 偏移）。
 *
 * 2026-11-29：判据改为量**渲染体表**（integumentary 全部 part，含耻骨阴毛 FJ2815）。
 * 阴毛比 FJ2810 高 3–5mm，且 `body-viewer-3d.tsx` 把它当皮肤渲染；只量 FJ2810 会把
 * 「为了让腹前经络可见而投到阴毛上」误报成悬空。FJ2810 距离仍打印作参考。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSkinSurface, loadRenderedSurface, closestOnSkin, stats } from "./lib/skin-surface.ts";

const ROOT = process.cwd();
const jsonOnly = process.argv.includes("--json");

const skin = loadSkinSurface(ROOT);
const rendered = loadRenderedSurface(ROOT);
const data = JSON.parse(readFileSync(join(ROOT, "data/models/meridian-surface.json"), "utf-8"));
const paths: Array<{ id: string; vertices: number[] }> = data.paths ?? [];

const rows: Array<{ id: string; n: number; med: number; p90: number; max: number; skinMax: number }> = [];
const all: number[] = [];

for (const p of paths) {
  const ds: number[] = [];
  let skinMax = 0;
  for (let i = 0; i + 2 < p.vertices.length; i += 3) {
    const h = closestOnSkin(rendered, p.vertices[i], p.vertices[i + 1], p.vertices[i + 2]);
    ds.push(h.d);
    skinMax = Math.max(skinMax, closestOnSkin(skin, p.vertices[i], p.vertices[i + 1], p.vertices[i + 2]).d);
  }
  const s = stats(ds);
  rows.push({ id: p.id, ...s, skinMax: +skinMax.toFixed(4) });
  all.push(...ds);
}

const total = stats(all);
if (jsonOnly) {
  console.log(JSON.stringify({ rows, total }, null, 2));
} else {
  console.log(`渲染体表：${rendered.triCount} 个三角面（FJ2810 皮肤 ${skin.triCount} 面 + 眉/发/唇/阴毛）`);
  console.log("id\tn\tmed\tp90\tmax\tFJ2810max");
  for (const r of rows) console.log(`${r.id}\t${r.n}\t${r.med}\t${r.p90}\t${r.max}\t${r.skinMax}`);
  console.log(`\n总计 n=${total.n}  med=${total.med}  p90=${total.p90}  max=${total.max}（世界单位，1 单位≈1 米）`);
  const ok = total.med <= 0.0005 && total.p90 <= 0.001 && total.max <= 0.003;
  console.log(ok ? "✔ 贴肤判据通过（med≤0.0005 / p90≤0.0010 / max≤0.0030）"
    : "✘ 贴肤判据未通过——先跑 scripts/snap-meridian-surface.ts");
  if (!ok) process.exitCode = 1;
}
