/**
 * migrate-categories.ts — 迁移穴类（井荥输经合原络等）
 * Source: meridian-atlas/lib/atlas.ts roleMap + roleNames
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { runSQL } from "./schema.ts";
import { roleMap, roleNames, meridianSeeds } from "./migrate-meridians.ts";

export function migrateCategories(db: SqlJsDatabase): void {
  let count = 0;
  db.run("BEGIN TRANSACTION");
  for (const seed of meridianSeeds) {
    const roles = roleMap[seed.id];
    if (!roles) continue;
    const pointNames = seed.pointNames.split(" ");
    for (let r = 0; r < roleNames.length; r++) {
      const pointIndex = roles[r];
      if (!pointIndex || pointIndex > pointNames.length) continue;
      const pointCode = `${seed.id}${pointIndex}`;
      runSQL(db, `INSERT OR IGNORE INTO point_categories (point_code, category, source)
        VALUES (@point_code, @category, @source)`, {
        point_code: pointCode, category: roleNames[r],
        source: "meridian-atlas/atlas.ts roleMap",
      });
      count++;
    }
  }
  db.run("COMMIT");
  console.log(`[categories] Inserted ${count} point-category entries`);
}
