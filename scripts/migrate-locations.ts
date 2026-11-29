/**
 * migrate-locations.ts — 迁移结构化定位数据
 * Source: meridian-atlas/lib/standard-location-facts.json
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runSQL } from "./schema.ts";

export function migrateLocations(db: SqlJsDatabase): void {
  const data: { points: Record<string, any> } = JSON.parse(
    readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/standard-location-facts.json"), "utf-8")
  );

  let factCount = 0, relCount = 0, postureCount = 0;

  db.run("BEGIN TRANSACTION");
  // 定位关系没有稳定业务主键（id 是自增），整表重建才能重跑幂等
  db.run("DELETE FROM location_relations");
  for (const [code, fact] of Object.entries(data.points)) {
    runSQL(db, `INSERT OR REPLACE INTO location_facts
      (point_code, region, clause, pdf_page, posture_note)
      VALUES (@point_code, @region, @clause, @pdf_page, @posture_note)`, {
      point_code: code, region: fact.region,
      clause: fact.clause ?? null, pdf_page: fact.pdfPage ?? null,
      posture_note: fact.postureNote ?? null,
    });
    factCount++;
    if (fact.postureNote) postureCount++;

    fact.relations.forEach((rel: any, i: number) => {
      // 源文件 line 类型的字段名是 names / pointIds（见 standard-locations.ts），不是 line_names
      const lineNames = rel.names ?? rel.line_names;
      const linePoints = rel.pointIds ?? rel.line_points;
      runSQL(db, `INSERT INTO location_relations
        (point_code, ordinal, kind, reference, direction, cun, approximate,
         line_names, line_points, space, detail)
        VALUES (@point_code, @ordinal, @kind, @reference, @direction, @cun, @approximate,
                @line_names, @line_points, @space, @detail)`, {
        point_code: code, ordinal: i, kind: rel.kind,
        reference: rel.reference ?? null, direction: rel.direction ?? null,
        cun: rel.cun ?? null, approximate: rel.approximate ? 1 : 0,
        line_names: lineNames ? JSON.stringify(lineNames) : null,
        line_points: linePoints ? JSON.stringify(linePoints) : null,
        space: rel.space ?? null, detail: rel.detail ?? null,
      });
      relCount++;
    });
  }
  db.run("COMMIT");
  console.log(`[locations] Inserted ${factCount} facts + ${relCount} relations (${postureCount} posture notes)`);
}
