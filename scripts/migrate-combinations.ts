/**
 * migrate-combinations.ts — 迁移配穴方案
 * Source: meridian-atlas/lib/combinations.ts (消渴病配穴)
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { runSQL } from "./schema.ts";

export function migrateCombinations(db: SqlJsDatabase): void {
  const diabetesUrl = "https://wjw.shanxi.gov.cn/tzgg/zcwj/202203/P020220311553533901443.pdf#page=106";
  const diabetesTitle = "山西省卫生健康委员会公开诊疗方案 · 消渴病";
  const diabetesCore = ["EX-B3", "BL13", "BL20", "BL23", "SP6", "KI3"];
  const diabetesPatterns = [
    { id: "upper", name: "上消", points: ["LU9", "HT8"], explanation: "在基础穴组上加入太渊、少府。" },
    { id: "middle", name: "中消", points: ["ST44", "SP8"], explanation: "在基础穴组上加入内庭、地机。" },
    { id: "lower", name: "下消", points: ["KI7", "LR3"], explanation: "在基础穴组上加入复溜、太冲。" },
  ];

  let comboCount = 0, pointCount = 0;
  db.run("BEGIN TRANSACTION");

  // Core combination
  runSQL(db, `INSERT OR REPLACE INTO combinations (id, name, disease, pattern, source, source_name, note)
    VALUES (@id, @name, @disease, @pattern, @source, @source_name, @note)`, {
    id: "diabetes-core", name: "消渴病基础配穴", disease: "消渴", pattern: "基础",
    source: diabetesUrl, source_name: diabetesTitle,
    note: "该公开方案将背俞穴与足少阴、足太阴经相关穴位配合。",
  });
  comboCount++;
  for (const code of diabetesCore) {
    runSQL(db, `INSERT OR REPLACE INTO combination_points (combination_id, point_code, role)
      VALUES (@combination_id, @point_code, @role)`, {
      combination_id: "diabetes-core", point_code: code, role: "core",
    });
    pointCount++;
  }

  // Pattern-specific
  for (const pat of diabetesPatterns) {
    const comboId = `diabetes-${pat.id}`;
    runSQL(db, `INSERT OR REPLACE INTO combinations (id, name, disease, pattern, source, source_name, note)
      VALUES (@id, @name, @disease, @pattern, @source, @source_name, @note)`, {
      id: comboId, name: `消渴病·${pat.name}`, disease: "消渴", pattern: pat.name,
      source: diabetesUrl, source_name: diabetesTitle, note: pat.explanation,
    });
    comboCount++;
    for (const code of pat.points) {
      runSQL(db, `INSERT OR REPLACE INTO combination_points (combination_id, point_code, role)
        VALUES (@combination_id, @point_code, @role)`, {
        combination_id: comboId, point_code: code, role: "addition",
      });
      pointCount++;
    }
  }

  // Classical
  runSQL(db, `INSERT OR REPLACE INTO combinations (id, name, disease, pattern, source, source_name, note)
    VALUES (@id, @name, @disease, @pattern, @source, @source_name, @note)`, {
    id: "diabetes-classical", name: "消渴·《针灸大成》", disease: "消渴", pattern: "古籍",
    source: "https://zh.wikisource.org/wiki/針灸大成/卷十#鼻口門",
    source_name: "《针灸大成》鼻口门 · 消渴条", note: "古籍配穴，仅用于文献比照。",
  });
  comboCount++;
  for (const code of ["GV26", "SP6", "KI3", "BL23"]) {
    runSQL(db, `INSERT OR REPLACE INTO combination_points (combination_id, point_code, role)
      VALUES (@combination_id, @point_code, @role)`, {
      combination_id: "diabetes-classical", point_code: code, role: "classical",
    });
    pointCount++;
  }

  db.run("COMMIT");
  console.log(`[combinations] Inserted ${comboCount} combinations, ${pointCount} points`);
}
