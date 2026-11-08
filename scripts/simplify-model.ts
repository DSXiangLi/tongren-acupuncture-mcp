/**
 * simplify-model.ts — 简化 BodyParts3D 模型
 *
 * 策略：
 * 1. 只保留 skeletal + integumentary（骨骼+皮肤），丢弃其余 13 个系统
 * 2. 用 meshoptimizer 四边形误差度量简化，保留 15% 三角形
 * 3. 合并为单个 body.bin 文件
 * 4. 输出新 atlas.json（精简版）
 *
 * 预期：228万三角形 → ~10万三角形，91MB → ~5MB
 */
import { MeshoptSimplifier } from "meshoptimizer";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MODELS_DIR = join(ROOT, "data", "models");
const KEEP_SYSTEMS = new Set(["skeletal", "integumentary"]);
const SIMPLIFY_RATIO = 0.12; // 保留 12% 三角形
const MAX_ERROR = 0.002; // 相对误差上限

async function main() {
  await MeshoptSimplifier.ready;
  console.log("=== Model Simplification ===\n");

  // Load original atlas
  const atlas = JSON.parse(readFileSync(join(MODELS_DIR, "atlas.json"), "utf-8"));
  console.log(`Original: ${atlas.parts.length} parts, ${atlas.triangles} triangles`);

  // Filter parts: only keep skeletal + integumentary
  const keepParts = atlas.parts.filter((p: any) => KEEP_SYSTEMS.has(p.system));
  console.log(`Keeping ${keepParts.length} parts (skeletal + integumentary)`);

  // Group by chunk to load source data
  const chunkMap = new Map<number, ArrayBuffer>();
  for (const part of keepParts) {
    if (!chunkMap.has(part.chunk)) {
      const buf = readFileSync(join(MODELS_DIR, `body-${part.chunk}.bin`));
      chunkMap.set(part.chunk, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    }
  }
  console.log(`Loaded ${chunkMap.size} source chunks`);

  // Simplify each part
  let totalTriangles = 0;
  let totalVertices = 0;
  const simplifiedParts: any[] = [];

  // Build single merged buffer
  const segments: Buffer[] = [];
  let bytes = 0;

  const append = (arr: Float32Array | Int16Array | Uint32Array): number => {
    const padding = (4 - bytes % 4) % 4;
    if (padding) { segments.push(Buffer.alloc(padding)); bytes += padding; }
    const offset = bytes;
    const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    segments.push(b);
    bytes += b.length;
    return offset;
  };

  for (const p of keepParts) {
    if (p.indexCount < 3 || p.vertexCount < 3) continue; // skip degenerate parts

    const buf = chunkMap.get(p.chunk)!;
    const pos = new Float32Array(buf, p.positions, p.vertexCount * 3);
    const normal = new Int16Array(buf, p.normals, p.vertexCount * 3);
    const indices = new Uint32Array(buf, p.indices, p.indexCount);

    // Simplify: target 12% of original triangles, minimum 32
    const targetCount = Math.max(32, Math.floor(p.indexCount * SIMPLIFY_RATIO / 3) * 3);
    let simplified: Uint32Array;
    try {
      const result = MeshoptSimplifier.simplify(indices, pos, 3, Math.min(indices.length, targetCount), MAX_ERROR);
      simplified = result[0];
    } catch {
      // If simplification fails, use original indices (rare edge case)
      simplified = indices;
    }
    const [remap, count] = MeshoptSimplifier.compactMesh(simplified);

    const positions = new Float32Array(count * 3);
    const normals = new Int16Array(count * 3);
    for (let old = 0; old < remap.length; old++) {
      const n = remap[old];
      if (n === 0xffffffff) continue;
      positions.set(pos.subarray(old * 3, old * 3 + 3), n * 3);
      normals.set(normal.subarray(old * 3, old * 3 + 3), n * 3);
    }

    const partTriangles = simplified.length / 3;
    totalTriangles += partTriangles;
    totalVertices += count;

    simplifiedParts.push({
      id: p.id,
      name: p.name,
      conceptId: p.conceptId,
      system: p.system,
      chunk: 0, // single chunk
      positions: append(positions),
      normals: append(normals),
      indices: append(simplified),
      vertexCount: count,
      indexCount: simplified.length,
      bounds: p.bounds,
    });

    if (simplifiedParts.length % 50 === 0) {
      console.log(`  Simplified ${simplifiedParts.length}/${keepParts.length} parts...`);
    }
  }

  // Write single body.bin
  const bodyBin = Buffer.concat(segments);
  writeFileSync(join(MODELS_DIR, "body-simple.bin"), bodyBin);
  console.log(`\nSimplified: ${totalVertices} vertices, ${totalTriangles} triangles`);
  console.log(`Buffer: ${(bytes / 1024 / 1024).toFixed(1)}MB`);

  // Write new atlas
  const newAtlas = {
    version: "BodyParts3D 4.0 (simplified)",
    parts: simplifiedParts,
    chunks: [{ url: "body-simple.bin", bytes: bytes }],
    triangles: totalTriangles,
    optimized: {
      method: "meshoptimizer quadric simplification",
      ratio: SIMPLIFY_RATIO,
      keptSystems: [...KEEP_SYSTEMS],
    },
  };
  writeFileSync(join(MODELS_DIR, "atlas-simple.json"), JSON.stringify(newAtlas));
  console.log(`atlas-simple.json written (${(JSON.stringify(newAtlas).length / 1024).toFixed(0)}KB)`);
  console.log("\n=== Done ===");
}

main().catch((e) => { console.error(e); process.exit(1); });
