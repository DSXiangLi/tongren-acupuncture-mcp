/**
 * align-extra-points.ts — 奇穴坐标姿势配准（外展位 → 下垂位）
 *
 * 背景：
 * - 标准穴（362 个）坐标来自 tcm-3d（teaching-points.json），是「手臂下垂」
 *   解剖学姿势，与渲染模型 body-simple.bin 一致，贴皮。
 * - 奇穴（57 个）坐标来自 meridian-atlas（mesh-registration.json），是「手臂
 *   外展」学习体位姿势——手部 x 高达 0.6~0.84，远超模型手臂范围 ±0.33，
 *   因此悬浮在人体周围。
 *
 * 方案：
 * 用 TPS（Thin Plate Spline）姿势配准，以 362 个标准穴为锚点（两个坐标系
 * 都有坐标），建立「外展位 → 下垂位」的非线性映射，再把 57 个奇穴从外展位
 * 映射到下垂位，更新 DB 的 pos_x/pos_y/pos_z。
 *
 * Usage: npx tsx scripts/align-extra-points.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { createDatabase, saveDatabase } from "./schema.ts";

const ROOT = process.cwd();
const MODELS_DIR = join(ROOT, "data", "models");
const REG_PATH = join(ROOT, "docs", "source", "meridian-atlas", "lib", "mesh-registration.json");

// ---------- 线性代数（高斯消元，部分主元） ----------

function solveLinearSystem(A: number[][], b: number[][]): number[][] {
  const n = A.length;
  const cols = b[0].length;
  // 增广矩阵 [A | b]
  const M: number[][] = A.map((row, i) => [...row, ...b[i]]);
  for (let col = 0; col < n; col++) {
    // 部分主元
    let pivot = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) { maxVal = v; pivot = r; }
    }
    if (maxVal < 1e-14) throw new Error(`矩阵奇异（第 ${col} 列）`);
    if (pivot !== col) [M[col], M[pivot]] = [M[pivot], M[col]];
    const pv = M[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col] / pv;
      if (factor === 0) continue;
      for (let c = col; c < n + cols; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }
  // 归一化
  const x: number[][] = Array.from({ length: n }, () => new Array(cols).fill(0));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < cols; c++) {
      x[r][c] = M[r][n + c] / M[r][r];
    }
  }
  return x;
}

// ---------- TPS ----------

function tpsWeights(src: number[][], dst: number[][]): { w: number[][]; a: number[][] } {
  const N = src.length;
  // 核函数 φ(r) = r（3D TPS）
  const phi = (r: number) => (r < 1e-12 ? 1e-12 : r);

  // K 矩阵
  const K: number[][] = Array.from({ length: N }, () => new Array(N).fill(0));
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const dx = src[i][0] - src[j][0];
      const dy = src[i][1] - src[j][1];
      const dz = src[i][2] - src[j][2];
      K[i][j] = phi(Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
  }

  // P = [1, x, y, z]
  const P: number[][] = src.map((p) => [1, p[0], p[1], p[2]]);

  // L = [[K, P], [P^T, 0]]  (N+4) x (N+4)
  const n = N + 4;
  const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) L[i][j] = K[i][j];
    for (let j = 0; j < 4; j++) L[i][N + j] = P[i][j];
  }
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < N; j++) L[N + i][j] = P[j][i];
  }

  // Y = [[dst], [0]]
  const Y: number[][] = Array.from({ length: n }, () => [0, 0, 0]);
  for (let i = 0; i < N; i++) Y[i] = dst[i];

  const W = solveLinearSystem(L, Y);
  const w = W.slice(0, N);
  const a = W.slice(N);
  return { w, a };
}

function tpsTransform(
  point: number[],
  src: number[][],
  w: number[][],
  a: number[][],
): number[] {
  const N = src.length;
  const phi = (r: number) => (r < 1e-12 ? 1e-12 : r);
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    let f = a[0][c] + a[1][c] * point[0] + a[2][c] * point[1] + a[3][c] * point[2];
    for (let i = 0; i < N; i++) {
      const dx = point[0] - src[i][0];
      const dy = point[1] - src[i][1];
      const dz = point[2] - src[i][2];
      f += w[i][c] * phi(Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
    out[c] = f;
  }
  return out;
}

// ---------- 主流程 ----------

async function main(): Promise<void> {
  const reg = JSON.parse(readFileSync(REG_PATH, "utf-8"));
  const regpts = reg.points as Record<string, { position: number[] }>;
  const tp: any[] = JSON.parse(readFileSync(join(MODELS_DIR, "teaching-points.json"), "utf-8"));
  const tpmap = new Map(tp.map((p) => [p.code, p.position as number[]]));

  // 1. 362 个标准穴锚点：src=外展位(reg)，dst=下垂位(tp)
  const src: number[][] = [];
  const dst: number[][] = [];
  for (const [code, pos] of tpmap) {
    if (regpts[code]) {
      src.push(regpts[code].position);
      dst.push(pos);
    }
  }
  console.log(`[align] 锚点数（标准穴）: ${src.length}`);

  // 2. TPS 求解
  const { w, a } = tpsWeights(src, dst);

  // 3. 57 个奇穴映射
  const extraCodes = Object.keys(regpts).filter((c) => !tpmap.has(c));
  console.log(`[align] 待映射奇穴数: ${extraCodes.length}`);

  const aligned: Record<string, number[]> = {};
  for (const code of extraCodes) {
    aligned[code] = tpsTransform(regpts[code].position, src, w, a);
  }

  // 4. 更新 DB（保留原始坐标为 original_pos，pos 改为对齐后的下垂位坐标）
  const db = await createDatabase();
  const stmt = db.prepare("SELECT code, pos_x, pos_y, pos_z FROM points WHERE catalog = 'extra' AND pos_x IS NOT NULL");
  const rows: any[] = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();

  let updated = 0;
  for (const row of rows) {
    const code = row.code as string;
    const newPos = aligned[code];
    if (!newPos) continue; // EX-HN3 印堂无 reg 坐标，跳过
    // 保留 original_pos（若为空则用当前 pos）
    db.run(
      `UPDATE points SET
        original_pos_x = COALESCE(original_pos_x, pos_x),
        original_pos_y = COALESCE(original_pos_y, pos_y),
        original_pos_z = COALESCE(original_pos_z, pos_z),
        pos_x = ?, pos_y = ?, pos_z = ?,
        position_provenance = COALESCE(position_provenance, 'TPS-aligned') || 'TPS-aligned'
       WHERE code = ?`,
      [newPos[0], newPos[1], newPos[2], code],
    );
    updated++;
  }
  await saveDatabase(db);
  console.log(`[align] 已更新 DB 奇穴坐标: ${updated} 个`);

  // 5. 输出对齐结果供参考
  writeFileSync(join(MODELS_DIR, "extra-aligned.json"), JSON.stringify(aligned, null, 2));
  console.log(`[align] 已输出 data/models/extra-aligned.json`);

  // 6. 打印手部奇穴对齐前后对比
  console.log("\n[align] 手部奇穴 外展位 → 下垂位:");
  for (const code of extraCodes) {
    const regPos = regpts[code].position;
    if (regPos[0] > 0.5) {
      const newPos = aligned[code];
      console.log(`  ${code.padEnd(14)} [${regPos.map((v) => v.toFixed(2)).join(",")}] → [${newPos.map((v) => v.toFixed(2)).join(",")}]`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
