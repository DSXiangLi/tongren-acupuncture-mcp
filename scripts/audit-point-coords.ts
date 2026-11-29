/**
 * audit-point-coords.ts — 核对「3D 里显示的穴位坐标」与参考坐标
 *
 * 为什么单独审计：`data/tcm.db` 的 pos_x/y/z 与 `docs/source/tcm-3d` 的
 * `teaching-points.json` 逐位一致（362/362，0mm），但 3D 实际画的是
 * `meridian-surface.json.points` / `extra-surface.json` 里的**贴肤投影**。
 * 这层投影曾长期沿用 tcm-3d 在另一版模型/姿态上烘的数据，偏移中位数 15.6mm、
 * 最大 113.6mm，并在腹股沟折痕处落到背面 → 穴位被皮肤深度剔除（用户看到的「不显示」）。
 *
 * 本脚本不修数据，只逐项核对；`npm run snap:meridian` 负责重投影。
 *
 * 用法：`npx tsx scripts/audit-point-coords.ts`
 *   退出码 1 = must 项失败；warn 项只报告。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { loadRenderedSurface, closestOnSkin } from "./lib/skin-surface.ts";

const ROOT = process.cwd();
const MODELS = join(ROOT, "data/models");
let failed = 0;
let warned = 0;
const failures: string[] = [];

function must(name: string, ok: boolean, detail = ""): void {
  if (ok) console.log(`  ✔ ${name}${detail ? " — " + detail : ""}`);
  else { failed++; failures.push(name); console.log(`  ✘ ${name}${detail ? " — " + detail : ""}`); }
}
function warn(name: string, ok: boolean, detail = ""): void {
  if (!ok) warned++;
  console.log(`  ${ok ? "✔" : "⚠"} ${name}${detail ? " — " + detail : ""}`);
}

const teaching: any[] = JSON.parse(readFileSync(join(MODELS, "teaching-points.json"), "utf-8"));
const ms = JSON.parse(readFileSync(join(MODELS, "meridian-surface.json"), "utf-8"));
const extra = JSON.parse(readFileSync(join(MODELS, "extra-surface.json"), "utf-8"));
const display = new Map<string, any>();
for (const p of [...(ms.points ?? []), ...(extra.points ?? [])]) display.set(p.key, p.target);

const SQL = await initSqlJs();
const db = new SQL.Database(readFileSync(join(ROOT, "data/tcm.db")));
const rows = db.exec(
  "SELECT code,name,bilateral,pos_x,pos_y,pos_z,normal_x,normal_y,normal_z FROM points WHERE pos_x IS NOT NULL",
)[0];
const cols = rows.columns;
const dbPoints = rows.values.map((v: any[]) => Object.fromEntries(cols.map((c, i) => [c, v[i]])));
const dup = new Set<string>();
try {
  const d = db.exec("SELECT point_code FROM point_duplicates")[0];
  for (const r of d?.values ?? []) dup.add(String(r[0]));
} catch { /* 表不存在时忽略 */ }
db.close();

const ref = new Map<string, any>(teaching.map((p: any) => [p.code, p]));
const fmt = (n: number, digits = 3) => n.toFixed(digits);

console.log("=== 3D 穴位坐标审计 ===\n");

// 1. 库坐标 vs 参考坐标（362 标准穴）
let maxDb = 0;
let missingRef = 0;
for (const p of dbPoints) {
  const r = ref.get(String(p.code));
  if (!r) continue;
  const d = Math.hypot(Number(p.pos_x) - r.position[0], Number(p.pos_y) - r.position[1], Number(p.pos_z) - r.position[2]);
  maxDb = Math.max(maxDb, d);
}
for (const p of teaching) if (!dbPoints.some((q: any) => q.code === p.code)) missingRef++;
must("库坐标与参考 teaching-points.json 一致", maxDb < 1e-6 && missingRef === 0,
  `最大差 ${fmt(maxDb * 1000, 2)}mm · 缺 ${missingRef}`);

// 2. 每个库穴位都有显示目标（双侧）
const missing: string[] = [];
for (const p of dbPoints) {
  const sides = Number(p.bilateral) === 0 ? [1] : [1, -1];
  for (const side of sides) if (!display.has(`${p.code}:${side}`)) missing.push(`${p.code}:${side}`);
}
must("显示坐标覆盖全部穴位/双侧", missing.length === 0, missing.slice(0, 12).join(" ") || `${display.size} 个目标`);

// 3. 左右不串侧 + 参考距离分布
const offsets: Array<{ key: string; code: string; name: string; d: number; ref: boolean }> = [];
let flips = 0;
for (const p of dbPoints) {
  const r = ref.get(String(p.code));
  const sides = Number(p.bilateral) === 0 ? [1] : [1, -1];
  for (const side of sides) {
    const t = display.get(`${p.code}:${side}`);
    if (!t) continue;
    const rx = (r ? r.position[0] : Number(p.pos_x)) * side;
    const ry = r ? r.position[1] : Number(p.pos_y);
    const rz = r ? r.position[2] : Number(p.pos_z);
    if (Math.abs(t.position[0]) > 0.01 && Math.sign(t.position[0]) !== Math.sign(rx)) flips++;
    offsets.push({
      key: `${p.code}:${side}`, code: String(p.code), name: String(p.name),
      d: Math.hypot(t.position[0] - rx, t.position[1] - ry, t.position[2] - rz),
      ref: !!r,
    });
  }
}
must("双侧穴不串侧", flips === 0, `翻转 ${flips}`);

// 3b. 显示位置必须落在同经路径上（2026-11-29：路径为骨架重锚后，点-线应 ≈0）
const pathEntries: Array<{ id: string; segs: Array<{ v: number[][]; n: number[][] }> }> = [];
for (const p of ms.paths ?? []) {
  const vs: number[][] = [], ns: number[][] = [];
  for (let i = 0; i < p.vertices.length; i += 3) {
    vs.push([p.vertices[i], p.vertices[i + 1], p.vertices[i + 2]]);
    ns.push(p.normals ? [p.normals[i], p.normals[i + 1], p.normals[i + 2]] : [0, 1, 0]);
  }
  const segs: Array<{ v: number[][]; n: number[][] }> = [];
  let cv: number[][] = [], cn: number[][] = [];
  for (let i = 0; i < vs.length; i++) {
    if (cv.length) {
      const last = cv[cv.length - 1];
      if (Math.hypot(vs[i][0] - last[0], vs[i][1] - last[1], vs[i][2] - last[2]) > 0.03) {
        if (cv.length > 1) segs.push({ v: cv, n: cn });
        cv = []; cn = [];
      }
    }
    cv.push(vs[i]); cn.push(ns[i]);
  }
  if (cv.length > 1) segs.push({ v: cv, n: cn });
  pathEntries.push({ id: String(p.id), segs });
}
let maxPath = 0;
let badPath = 0;
const badPathSamples: string[] = [];
for (const p of dbPoints) {
  const r = ref.get(String(p.code));
  if (!r) continue;
  const sides = Number(p.bilateral) === 0 ? [1] : [1, -1];
  for (const side of sides) {
    const t = display.get(`${p.code}:${side}`);
    if (!t) continue;
    let best = Infinity;
    for (const e of pathEntries) {
      if (e.id !== String(p.meridianId ?? r.meridianId ?? "")) continue;
      for (const seg of e.segs) {
        for (let i = 1; i < seg.v.length; i++) {
          const a = seg.v[i - 1], b = seg.v[i];
          const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
          const apx = t.position[0] - a[0], apy = t.position[1] - a[1], apz = t.position[2] - a[2];
          const l = abx * abx + aby * aby + abz * abz;
          let u = l ? (abx * apx + aby * apy + abz * apz) / l : 0;
          u = Math.max(0, Math.min(1, u));
          const d = Math.hypot(t.position[0] - (a[0] + abx * u), t.position[1] - (a[1] + aby * u), t.position[2] - (a[2] + abz * u));
          if (d < best) best = d;
        }
      }
    }
    if (!isFinite(best)) continue;
    maxPath = Math.max(maxPath, best);
    if (best > 0.005) {
      badPath++;
      if (badPathSamples.length < 8) badPathSamples.push(`${p.code}:${side}=${fmt(best * 1000, 1)}mm`);
    }
  }
}
must("显示位置落在同经路径上（≤5mm）", badPath === 0, `max ${fmt(maxPath * 1000, 1)}mm ${badPathSamples.join(" ")}`);

const std = offsets.filter((o) => o.ref && !dup.has(o.code)).map((o) => o.d).sort((a, b) => a - b);
const ext = offsets.filter((o) => !o.ref && !dup.has(o.code)).map((o) => o.d).sort((a, b) => a - b);
const q = (a: number[], p: number) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;
console.log(`  · 标准穴贴肤位移：p50 ${fmt(q(std, 0.5) * 1000, 1)}mm · p90 ${fmt(q(std, 0.9) * 1000, 1)}mm · max ${fmt(q(std, 0.99999) * 1000, 1)}mm`);
console.log(`  · 奇穴贴肤位移：p50 ${fmt(q(ext, 0.5) * 1000, 1)}mm · p90 ${fmt(q(ext, 0.9) * 1000, 1)}mm · max ${fmt(q(ext, 0.99999) * 1000, 1)}mm`);
warn("标准穴显示位置不偏离参考 >80mm（路径为骨架构，参考只是种子）", q(std, 0.99999) <= 0.08,
  `${fmt(q(std, 0.99999) * 1000, 1)}mm`);
warn("奇穴显示位置不偏离参考 >80mm（EX-HN3 重复登记已排除）", q(ext, 0.99999) <= 0.08,
  `${fmt(q(ext, 0.99999) * 1000, 1)}mm`);

const worst = offsets.filter((o) => !dup.has(o.code)).sort((a, b) => b.d - a.d).slice(0, 8);
if (worst.length) {
  console.log("  · 偏移最大的 8 个：" + worst.map((o) => `${o.key} ${fmt(o.d * 1000, 0)}mm`).join(" · "));
}

// 4. 显示坐标确实落在渲染体表上（阴毛层也算）
const skin = loadRenderedSurface(ROOT);
let maxOnSkin = 0;
let badOnSkin = 0;
const badSamples: string[] = [];
for (const [key, t] of display) {
  if (dup.has(key.split(":")[0])) continue;
  const h = closestOnSkin(skin, t.position[0], t.position[1], t.position[2]);
  maxOnSkin = Math.max(maxOnSkin, h.d);
  if (h.d > 0.002) {
    badOnSkin++;
    if (badSamples.length < 8) badSamples.push(`${key}=${fmt(h.d * 1000, 1)}mm`);
  }
}
must("显示坐标落在渲染体表（≤2mm）", badOnSkin === 0, `max ${fmt(maxOnSkin * 1000, 1)}mm ${badSamples.join(" ")}`);

// 5. 法线是单位向量
let badNormal = 0;
for (const [, t] of display) {
  const l = Math.hypot(t.normal[0], t.normal[1], t.normal[2]);
  if (!(l > 0.9 && l < 1.1)) badNormal++;
}
must("显示法线已单位化", badNormal === 0, `${display.size} 个目标`);

console.log(`\n[坐标审计] ${failed ? "失败" : "通过"}${warned ? ` · ${warned} 条警告` : ""}`);
if (failed) {
  console.log("失败项：" + failures.join(" / "));
  process.exit(1);
}
