/**
 * snap-meridian-surface.ts — 把经络路径与穴位坐标重投影到当前皮肤，并写入逐顶点法线
 *
 * 用法：`npx tsx scripts/snap-meridian-surface.ts [--dry]`
 *
 * 为什么必须做（docs/design/26 §3）：
 *   `meridian-surface.json` 的路径顶点来自 tcm-3d 的预投影（恒定离肤 4mm），
 *   `points` 则是 tcm-3d 在**另一版模型/姿态**上烘的坐标。换成简化模型 body-simple 后，
 *   两者都会偏离体表；腹股沟/生殖器这种深折痕处，最近点还会落到折痕背面，
 *   法线朝后 → 管子被前侧皮肤深度剔除，用户看到「经络缺一段、穴位不显示」。
 *
 * 做法：
 *   1. 路径顶点 → 最近皮肤点（FJ2810）并取法线；
 *   2. **腹前窗口纠正**（y 0.75–1.12，|x| ≤ 0.16，z > -0.02）：
 *      若最近点落在折痕背面（法线非侧向且朝后），改投到该 (x,y) 的**最前皮肤点**，
 *      保证 Ren/Liver/Stomach/Spleen/Kidney 在生殖器上方、下方都贴着可见体表；
 *   3. 穴位坐标 → 以 `teaching-points.json`（标准穴）和 `data/tcm.db`（奇穴）为参考，
 *      投到渲染体表的最近点；法线用 `point-normal-hints.json`（旧 tcm-3d 目标法线）定向
 *      —— 网格自带法线在胸/后脑/部分肢体方向不一致，参考法线对肢体又太粗；
 *   4. 输出 `meridian-surface.json`（路径 + 标准穴）与 `extra-surface.json`（奇穴）；
 *      定向提示表 `point-normal-hints.json` 已入库，删除后会用参考法线重新定向（精度下降）。
 *
 * 幂等：重复跑结果一致（最近点映射是确定性的；腹前纠正只在「仍在背面」时触发）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as T from "three";
import initSqlJs from "sql.js";
import {
  loadRenderedSurface, closestOnSkin, skinMesh, frontMostOnSkin, stats,
} from "./lib/skin-surface.ts";

const ROOT = process.cwd();
const dry = process.argv.includes("--dry");
const FILE = join(ROOT, "data/models/meridian-surface.json");
const EXTRA_FILE = join(ROOT, "data/models/extra-surface.json");
const POINTS_REF = join(ROOT, "data/models/teaching-points.json");
const HINTS_FILE = join(ROOT, "data/models/point-normal-hints.json");

/** 实际渲染的体表（含阴毛层）：路径贴肤、腹前纠正、穴位投影统一以它为准 */
const rendered = loadRenderedSurface(ROOT);
const renderedMesh = skinMesh(rendered);
const raycaster = new T.Raycaster();

const data = JSON.parse(readFileSync(FILE, "utf-8"));
const paths: Array<{ id: string; vertices: number[]; normals?: number[] }> = data.paths ?? [];
if (!paths.length) throw new Error("meridian-surface.json 没有 paths");

/** 腹前窗口：生殖器/腹股沟所在的正面区域（世界单位≈米） */
const FRONT_WINDOW = { yMin: 0.75, yMax: 1.12, xAbs: 0.16, zMin: -0.02 };
const isFrontWindow = (x: number, y: number, z: number) =>
  y > FRONT_WINDOW.yMin && y < FRONT_WINDOW.yMax &&
  Math.abs(x) <= FRONT_WINDOW.xAbs && z > FRONT_WINDOW.zMin;

const beforeAll: number[] = [];
const report: Array<{ id: string; n: number; medBefore: number; p90Before: number; maxBefore: number; maxStep: number; corrected: number }> = [];

for (const p of paths) {
  const v = p.vertices;
  const n = v.length;
  const outPos = new Float32Array(n);
  const outNrm = new Float32Array(n);
  const dsBefore: number[] = [];
  let maxStep = 0;
  let prev: [number, number, number] | null = null;
  let corrected = 0;

  for (let i = 0; i + 2 < n; i += 3) {
    const h = closestOnSkin(rendered, v[i], v[i + 1], v[i + 2]);
    dsBefore.push(h.d);
    let x = h.x, y = h.y, z = h.z;
    let nx = h.nx, ny = h.ny, nz = h.nz;

    if (isFrontWindow(v[i], v[i + 1], v[i + 2]) && Math.abs(nx) < 0.7) {
      // 最近点在折痕背面（朝后）→ 改投该 (x,y) 的最前皮肤点
      const front = frontMostOnSkin(renderedMesh, raycaster, v[i], v[i + 1]);
      if (front && front.z > z + 0.002) {
        x = front.x; y = front.y; z = front.z;
        nx = front.nx; ny = front.ny; nz = front.nz;
        if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
        corrected++;
      }
    }

    outPos[i] = x; outPos[i + 1] = y; outPos[i + 2] = z;
    outNrm[i] = nx; outNrm[i + 1] = ny; outNrm[i + 2] = nz;
    if (prev) {
      // 只在「原始也连续」的点对之间量步长：数据是 LineSegments 顶点对，段与段之间本来就会跳
      // （BL 有 0.96 的回跳），把段间跳变算进来会得到 0.18~0.23 的假异常。
      const origStep = Math.hypot(v[i] - v[i - 3], v[i + 1] - v[i - 2], v[i + 2] - v[i - 1]);
      if (origStep > 0 && origStep < 0.03) {
        maxStep = Math.max(maxStep, Math.hypot(x - prev[0], y - prev[1], z - prev[2]));
      }
    }
    prev = [x, y, z];
  }

  const sb = stats(dsBefore);
  beforeAll.push(...dsBefore);
  report.push({
    id: p.id, n: dsBefore.length,
    medBefore: sb.med, p90Before: sb.p90, maxBefore: sb.max,
    maxStep: +maxStep.toFixed(4), corrected,
  });

  p.vertices = Array.from(outPos, (x) => +x.toFixed(6));
  p.normals = Array.from(outNrm, (x) => +x.toFixed(4));
}

const b = stats(beforeAll);
console.log(`渲染体表：${rendered.triCount} 面 · 路径 ${paths.length} 条 · 顶点 ${b.n} 个`);
console.log("id\tn\t改前med\t改前p90\t改前max\t贴肤后最大步长\t腹前纠正");
for (const r of report) {
  console.log(`${r.id}\t${r.n}\t${r.medBefore}\t${r.p90Before}\t${r.maxBefore}\t${r.maxStep}\t${r.corrected}`);
}
console.log(`\n改前总计 med=${b.med} p90=${b.p90} max=${b.max}`);

// ---------- 穴位：以经络路径为骨架重锚 ----------
interface RefPoint {
  code: string; x: number; y: number; z: number; side: 1 | -1;
  meridianId: string; midline: boolean;
  /** 参考法线（标准穴来自 teaching-points.json；奇穴没有可靠法线，用 P−S 定向） */
  hint: [number, number, number] | null;
}
const refs: RefPoint[] = [];
const teaching: any[] = JSON.parse(readFileSync(POINTS_REF, "utf-8"));
const standardCodes = new Set<string>();
for (const p of teaching) {
  standardCodes.add(p.code);
  for (const side of p.midline ? [1] : [1, -1]) {
    const rn = p.normal ?? [0, 0, 1];
    refs.push({
      code: p.code, x: p.position[0] * side, y: p.position[1], z: p.position[2], side: side as 1 | -1,
      meridianId: p.meridianId, midline: !!p.midline,
      hint: [rn[0] * side, rn[1], rn[2]],
    });
  }
}

const SQL = await initSqlJs();
const db = new SQL.Database(readFileSync(join(ROOT, "data/tcm.db")));
const stmt = db.prepare(
  "SELECT code, bilateral, pos_x, pos_y, pos_z, meridian_id FROM points WHERE pos_x IS NOT NULL",
);
const extraRefs: RefPoint[] = [];
while (stmt.step()) {
  const row = stmt.getAsObject() as any;
  if (standardCodes.has(String(row.code))) continue;
  for (const side of row.bilateral === 0 ? [1] : [1, -1]) {
    extraRefs.push({
      code: String(row.code),
      x: Number(row.pos_x) * side,
      y: Number(row.pos_y),
      z: Number(row.pos_z),
      side: side as 1 | -1,
      meridianId: String(row.meridian_id ?? ""),
      midline: Number(row.bilateral) === 0,
      hint: null,
    });
  }
}
stmt.free();
db.close();

// ---------- 经络路径索引：连续段（跳变 >0.03 处切开，与渲染层一致）----------
interface PathSeg { v: Array<[number, number, number]>; n: Array<[number, number, number]> }
interface PathEntry { id: string; meanX: number; segs: PathSeg[] }

function buildPathEntries(): PathEntry[] {
  const out: PathEntry[] = [];
  for (const p of paths) {
    const vs: Array<[number, number, number]> = [];
    const ns: Array<[number, number, number]> = [];
    for (let i = 0; i < p.vertices.length; i += 3) {
      vs.push([p.vertices[i], p.vertices[i + 1], p.vertices[i + 2]]);
      ns.push(p.normals ? [p.normals[i], p.normals[i + 1], p.normals[i + 2]] : [0, 1, 0]);
    }
    if (vs.length < 2) continue;
    const meanX = vs.reduce((sum, v) => sum + v[0], 0) / vs.length;
    const segs: PathSeg[] = [];
    let cv: Array<[number, number, number]> = [];
    let cn: Array<[number, number, number]> = [];
    for (let i = 0; i < vs.length; i++) {
      if (cv.length) {
        const last = cv[cv.length - 1];
        const jump = Math.hypot(vs[i][0] - last[0], vs[i][1] - last[1], vs[i][2] - last[2]);
        if (jump > 0.03) {
          if (cv.length > 1) segs.push({ v: cv, n: cn });
          cv = []; cn = [];
        }
      }
      cv.push(vs[i]); cn.push(ns[i]);
    }
    if (cv.length > 1) segs.push({ v: cv, n: cn });
    out.push({ id: p.id, meanX, segs });
  }
  return out;
}

interface SurfacePoint { d: number; x: number; y: number; z: number; nx: number; ny: number; nz: number }

function nearestOnPath(r: RefPoint, entries: PathEntry[]): SurfacePoint | null {
  let cand = entries.filter((e) => e.id === r.meridianId);
  if (!r.midline) {
    const sameSide = cand.filter((e) => e.meanX * r.side > 0.01);
    if (sameSide.length) cand = sameSide;
  }
  let best: SurfacePoint | null = null;
  for (const e of cand) {
    for (const seg of e.segs) {
      for (let i = 1; i < seg.v.length; i++) {
        const a = seg.v[i - 1], b = seg.v[i];
        const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
        const apx = r.x - a[0], apy = r.y - a[1], apz = r.z - a[2];
        const l = abx * abx + aby * aby + abz * abz;
        let t = l ? (abx * apx + aby * apy + abz * apz) / l : 0;
        t = Math.max(0, Math.min(1, t));
        const qx = a[0] + abx * t, qy = a[1] + aby * t, qz = a[2] + abz * t;
        const d = Math.hypot(r.x - qx, r.y - qy, r.z - qz);
        if (!best || d < best.d) {
          const na = seg.n[i - 1], nb = seg.n[i];
          let nx = na[0] + (nb[0] - na[0]) * t;
          let ny = na[1] + (nb[1] - na[1]) * t;
          let nz = na[2] + (nb[2] - na[2]) * t;
          const nl = Math.hypot(nx, ny, nz) || 1;
          nx /= nl; ny /= nl; nz /= nl;
          best = { d, x: qx, y: qy, z: qz, nx, ny, nz };
        }
      }
    }
  }
  return best;
}

// ---------- CV1：把会阴点接回当前路径起点（否则点永远比线低 59mm）----------
function bridgeCv1(): void {
  const cv = paths.find((p) => p.id === "CV");
  const cv1 = refs.find((r) => r.code === "CV1");
  if (!cv || !cv1) return;
  const hit = closestOnSkin(rendered, cv1.x, cv1.y, cv1.z);
  const start = [cv.vertices[0], cv.vertices[1], cv.vertices[2]] as [number, number, number];
  const d = Math.hypot(start[0] - hit.x, start[1] - hit.y, start[2] - hit.z);
  if (d <= 0.03) return;
  const steps = Math.max(2, Math.ceil(d / 0.009));
  const pts: Array<[number, number, number]> = [];
  const nrms: Array<[number, number, number]> = [];
  for (let k = 0; k < steps; k++) {
    const t = k / steps;
    const p = [hit.x + (start[0] - hit.x) * t, hit.y + (start[1] - hit.y) * t, hit.z + (start[2] - hit.z) * t];
    const s = closestOnSkin(rendered, p[0], p[1], p[2]);
    if (s.d > 0.04) return; // 直线穿过关节/体腔太远，放弃桥接（宁可留缺口也不穿模）
    // 这条桥沿阴囊/耻骨表面走：法线用「从身体中心向外」的径向，避免最近点在折痕两面来回翻。
    let nx = s.x, ny = s.y - 0.95, nz = s.z - 0;
    const nl = Math.hypot(nx, ny, nz) || 1;
    pts.push([+s.x.toFixed(6), +s.y.toFixed(6), +s.z.toFixed(6)]);
    nrms.push([+(nx / nl).toFixed(4), +(ny / nl).toFixed(4), +(nz / nl).toFixed(4)]);
  }
  const verts: number[] = [];
  const normals: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    verts.push(...pts[i]); normals.push(...nrms[i]);
  }
  for (let i = 0; i < cv.vertices.length; i++) {
    verts.push(cv.vertices[i]);
    normals.push(cv.normals ? cv.normals[i] : 0);
  }
  cv.vertices = verts;
  cv.normals = normals;
  console.log(`CV1 桥接：会阴点接回路径起点，插入 ${pts.length} 个贴肤节点`);
}

const hints = new Map<string, [number, number, number]>();
try {
  const data = JSON.parse(readFileSync(HINTS_FILE, "utf-8"));
  for (const [k, v] of Object.entries(data.hints ?? {})) {
    if (Array.isArray(v) && v.length === 3) hints.set(k, [Number(v[0]), Number(v[1]), Number(v[2])]);
  }
} catch { /* 首次生成时没有提示文件，退回参考法线/P−S */ }

bridgeCv1();
const pathEntries = buildPathEntries();

const project = (list: RefPoint[], usePath: boolean) => {
  const out: Array<{ key: string; target: { position: number[]; normal: number[]; meshId: string } }> = [];
  const moves: number[] = [];
  const outliers: Array<[string, number]> = [];
  let flips = 0;
  for (const r of list) {
    const key = `${r.code}:${r.side}`;
    let h: SurfacePoint | null = usePath ? nearestOnPath(r, pathEntries) : null;
    if (h) {
      // 路径是折线；弦的中点可能离曲面 3–5mm（指尖/肩头）。再贴一次渲染体表，
      // 点位始终在体表上；与路径的偏差只剩弦高（≤~5mm，审计单独量）。
      const s = closestOnSkin(rendered, h.x, h.y, h.z);
      if (r.code === "CV1") {
        // CV1 的桥接法线是刻意的（从身体中心向外），保留；位置取贴肤点
        h = { d: Math.hypot(r.x - s.x, r.y - s.y, r.z - s.z), x: s.x, y: s.y, z: s.z, nx: h.nx, ny: h.ny, nz: h.nz };
      } else {
        h = { d: Math.hypot(r.x - s.x, r.y - s.y, r.z - s.z), x: s.x, y: s.y, z: s.z, nx: s.nx, ny: s.ny, nz: s.nz };
      }
    }
    if (!h) h = closestOnSkin(rendered, r.x, r.y, r.z);
    moves.push(h.d);
    // 网格/路径法线在胸、后脑、部分肢体方向不一致，不能直接信；用定向提示表统一朝向。
    // CV1 的桥接法线是刻意选的（从身体中心向外），不再被旧提示翻回去。
    let { nx, ny, nz } = h;
    const hint = r.code === "CV1" ? null : (hints.get(key) ?? r.hint ?? (h.d > 0.002 ? [r.x - h.x, r.y - h.y, r.z - h.z] : null));
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
    if (h.d > 0.06) outliers.push([key, h.d * 1000]);
    if (Math.abs(r.x) > 0.01 && Math.abs(h.x) > 0.01 && Math.sign(h.x) !== Math.sign(r.x)) flips++;
    out.push({
      key,
      target: {
        position: [+h.x.toFixed(6), +h.y.toFixed(6), +h.z.toFixed(6)],
        normal: [+nx.toFixed(4), +ny.toFixed(4), +nz.toFixed(4)],
        meshId: "FJ2810",
      },
    });
  }
  const s = stats(moves);
  return { out, stats: s, flips, outliers };
};

const std = project(refs, true);
const extra = project(extraRefs, false);
console.log(`\n标准穴 ${std.out.length} 个（路径为骨架）：离参考 med=${(std.stats.med * 1000).toFixed(1)}mm ` +
  `p90=${(std.stats.p90 * 1000).toFixed(1)}mm max=${(std.stats.max * 1000).toFixed(1)}mm 左右翻转=${std.flips}`);
console.log(`奇穴 ${extra.out.length} 个（无经线，最近体表）：离参考 med=${(extra.stats.med * 1000).toFixed(1)}mm ` +
  `p90=${(extra.stats.p90 * 1000).toFixed(1)}mm max=${(extra.stats.max * 1000).toFixed(1)}mm 左右翻转=${extra.flips}`);
for (const [tag, res] of [["标准", std], ["奇穴", extra]] as const) {
  if (res.outliers.length) {
    console.log(`${tag}偏移 >60mm（${res.outliers.length}）：` +
      res.outliers.sort((a, b) => b[1] - a[1]).map(([k, d]) => `${k}=${d.toFixed(0)}mm`).join(" "));
  }
}

const out = {
  version: 4,
  generator: "scripts/snap-meridian-surface.ts",
  source: data.source ?? "tcm-3d app/meridian-surface.json（BodyParts3D 4.0，CC BY 4.0）",
  note: "路径贴肤到渲染体表（含阴毛层）；腹前窗口改投最前体表；CV1 桥接回会阴；穴位以同经、同侧路径为骨架重锚；normals 供运行时按管半径顶出 P+N*0.55r",
  points: std.out,
  paths,
};

if (dry) {
  console.log("\n--dry：未写盘");
} else {
  writeFileSync(FILE, JSON.stringify(out));
  writeFileSync(EXTRA_FILE, JSON.stringify({ points: extra.out }, null, 2));
  console.log(`\n✔ 已写入 ${FILE}（${(JSON.stringify(out).length / 1024).toFixed(0)} KB）`);
  console.log(`✔ 已写入 ${EXTRA_FILE}（${extra.out.length} 个奇穴投影）`);
}
