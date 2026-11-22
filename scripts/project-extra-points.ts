/**
 * project-extra-points.ts — 把奇穴坐标投影到皮肤表面
 *
 * meridian-surface.json 只覆盖 361 个标准穴的皮肤投影，58 个奇穴 + GV28
 * 没有投影坐标，前端回退用「原始标注点」导致浮在皮肤外。
 * 本脚本用 three.js Raycaster 把奇穴沿「指向身体中心轴」的方向投影到
 * 皮肤（integumentary）网格，生成 data/models/extra-surface.json。
 *
 * Usage: npx tsx scripts/project-extra-points.ts
 */
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";

const ROOT = process.cwd();
const MODELS_DIR = join(ROOT, "data", "models");

async function main(): Promise<void> {
  // 1. 加载皮肤（integumentary）几何
  const atlas = JSON.parse(readFileSync(join(MODELS_DIR, "atlas-simple.json"), "utf-8"));
  const bin = readFileSync(join(MODELS_DIR, "body-simple.bin"));
  const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);

  const skinGeoms: T.BufferGeometry[] = [];
  for (const p of atlas.parts) {
    if (p.system !== "integumentary") continue;
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(buffer, p.positions, p.vertexCount * 3), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Int16Array(buffer, p.normals, p.vertexCount * 3), 3, true));
    g.setIndex(new T.BufferAttribute(new Uint32Array(buffer, p.indices, p.indexCount), 1));
    g.computeBoundingSphere();
    skinGeoms.push(g);
  }
  const skin = mergeGeometries(skinGeoms, false);
  if (!skin) throw new Error("未找到皮肤几何");
  const skinMesh = new T.Mesh(skin, new T.MeshBasicMaterial());
  skinMesh.updateMatrixWorld();
  console.log(`[extra] 皮肤网格：${skinGeoms.length} parts 已合并`);

  // 2. 读奇穴坐标（含 GV28 等无投影的标准穴）
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(join(ROOT, "data", "tcm.db")));
  const stmt = db.prepare(
    "SELECT code, name, bilateral, pos_x, pos_y, pos_z FROM points WHERE pos_x IS NOT NULL",
  );
  const all: any[] = [];
  while (stmt.step()) all.push(stmt.getAsObject());
  stmt.free();
  db.close();

  // 已有 baked 投影的穴位（从 meridian-surface.json），无需重新投影
  const existing = new Set<string>();
  const ms = JSON.parse(readFileSync(join(MODELS_DIR, "meridian-surface.json"), "utf-8"));
  for (const p of ms.points) existing.add(p.key.split(":")[0]);
  const extras = all.filter((p) => !existing.has(p.code));
  console.log(`[extra] 需投影穴位：${extras.length} 个`);

  // 3. 投影
  const raycaster = new T.Raycaster();
  const results: any[] = [];
  let hitCount = 0;

  for (const ex of extras) {
    const sides = ex.bilateral === 0 ? [1] : [1, -1];
    for (const side of sides) {
      const x = ex.pos_x * side; // 左侧镜像 X
      // 皮肤 mesh 最高点约 1.730，头部奇穴原始 y 偏高（印堂 1.758 等），夹紧到皮肤范围
      const clampedY = Math.max(0.01, Math.min(ex.pos_y, 1.72));
      const origin = new T.Vector3(x, clampedY, ex.pos_z);

      // 多方向 raycast，按「高度最接近 + 距离最近」评分选择（避免头部穴位被投影到胸腹）
      const dirs = [
        new T.Vector3(0, clampedY, 0).sub(origin), // 水平向内（保持高度）
        new T.Vector3(0, -1, 0),                   // 向下
        new T.Vector3(0, 1, 0),                    // 向上
      ];
      let best: T.Intersection | null = null;
      let bestScore = Infinity;
      for (const d of dirs) {
        if (d.lengthSq() < 1e-12) continue;
        d.normalize();
        raycaster.set(origin, d);
        const hits = raycaster.intersectObject(skinMesh, false);
        for (const h of hits) {
          const dy = Math.abs(h.point.y - clampedY);
          const score = dy * 10 + h.distance; // 高度差权重更高
          if (score < bestScore) {
            best = h;
            bestScore = score;
          }
        }
      }

      // 只接受近距离投影（贴皮肤）；距离过远说明坐标姿势不一致（如手部 x 超出皮肤范围），回退原始坐标
      if (best && best.distance <= 0.2) {
        const n = best.face?.normal ?? new T.Vector3(0, 0, 1);
        results.push({
          key: `${ex.code}:${side}`,
          target: {
            position: [best.point.x, best.point.y, best.point.z],
            normal: [n.x, n.y, n.z],
          },
        });
        hitCount++;
      } else {
        results.push({ key: `${ex.code}:${side}`, target: { position: [x, clampedY, ex.pos_z], normal: [0, 0, 1] } });
      }
    }
  }

  writeFileSync(join(MODELS_DIR, "extra-surface.json"), JSON.stringify({ points: results }, null, 2));
  console.log(`[extra] 输出 ${results.length} 个投影（${hitCount} 命中皮肤，${results.length - hitCount} 回退原始坐标）`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
