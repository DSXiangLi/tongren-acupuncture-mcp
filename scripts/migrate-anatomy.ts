/**
 * migrate-anatomy.ts — 迁移 BodyParts3D 解剖模型元数据
 * Source: tcm-3d/public/models/atlas.json (2234 parts, 15 systems)
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runSQL } from "./schema.ts";

const systemNameZh: Record<string, string> = {
  skeletal: "骨骼", muscular: "肌肉", arterial: "动脉", venous: "静脉",
  nervous: "神经", digestive: "消化", respiratory: "呼吸", cardiac: "心脏",
  endocrine: "内分泌", integumentary: "皮肤", lymphatic: "淋巴",
  reproductive: "生殖", sensory: "感觉", urinary: "泌尿", connective: "结缔组织",
};

const systemColors: Record<string, string> = {
  skeletal: "#f0f0e8", muscular: "#d94848", arterial: "#c23030", venous: "#3040b0",
  nervous: "#e0c040", digestive: "#d0a060", respiratory: "#a0d0e0", cardiac: "#d04060",
  endocrine: "#e080a0", integumentary: "#e8c8a0", lymphatic: "#80c080",
  reproductive: "#e0a0c0", sensory: "#c0a0e0", urinary: "#c0c040", connective: "#c0c0c0",
};

const visibleByDefault = new Set(["skeletal", "muscular", "integumentary"]);

export function migrateAnatomy(db: SqlJsDatabase): void {
  const data: { version: string; parts: any[] } = JSON.parse(
    readFileSync(join(process.cwd(), "docs/source/tcm-3d/public/models/atlas.json"), "utf-8")
  );

  const systemsSet = new Set<string>();
  for (const p of data.parts) systemsSet.add(p.system);

  const systemChunks: Record<string, Set<number>> = {};
  for (const p of data.parts) {
    if (!systemChunks[p.system]) systemChunks[p.system] = new Set();
    systemChunks[p.system].add(p.chunk);
  }

  const modelsDir = join(process.cwd(), "docs/source/tcm-3d/public/models");
  let sysCount = 0, partCount = 0;

  db.run("BEGIN TRANSACTION");

  for (const system of systemsSet) {
    const chunks = [...systemChunks[system]].sort((a, b) => a - b);
    const chunkFile = `body-${chunks[0]}.bin`;
    let chunkBytes = 0;
    try { chunkBytes = statSync(join(modelsDir, chunkFile)).size; } catch {}
    runSQL(db, `INSERT OR REPLACE INTO anatomy_systems
      (id, name_zh, name_en, color, chunk_file, chunk_gz, chunk_bytes, visible_by_default)
      VALUES (@id, @name_zh, @name_en, @color, @chunk_file, @chunk_gz, @chunk_bytes, @visible_by_default)`, {
      id: system, name_zh: systemNameZh[system] ?? system, name_en: system,
      color: systemColors[system] ?? "#c0c0c0",
      chunk_file: chunkFile, chunk_gz: `${chunkFile}.gz`,
      chunk_bytes: chunkBytes, visible_by_default: visibleByDefault.has(system) ? 1 : 0,
    });
    sysCount++;
  }

  for (const p of data.parts) {
    runSQL(db, `INSERT OR REPLACE INTO anatomy_parts
      (id, name, system, concept_id, chunk, vertex_count, index_count, bounds_min, bounds_max)
      VALUES (@id, @name, @system, @concept_id, @chunk, @vertex_count, @index_count, @bounds_min, @bounds_max)`, {
      id: p.id, name: p.name, system: p.system,
      concept_id: p.conceptId ?? null, chunk: p.chunk,
      vertex_count: p.vertexCount ?? 0, index_count: p.indexCount ?? 0,
      bounds_min: JSON.stringify(p.bounds?.[0] ?? []),
      bounds_max: JSON.stringify(p.bounds?.[1] ?? []),
    });
    partCount++;
  }

  db.run("COMMIT");
  console.log(`[anatomy] Inserted ${sysCount} systems + ${partCount} parts`);
}
