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

  let factCount = 0, relCount = 0;

  db.run("BEGIN TRANSACTION");
  for (const [code, fact] of Object.entries(data.points)) {
    runSQL(db, `INSERT OR REPLACE INTO location_facts
      (point_code, region, clause, pdf_page)
      VALUES (@point_code, @region, @clause, @pdf_page)`, {
      point_code: code, region: fact.region,
      clause: fact.clause ?? null, pdf_page: fact.pdfPage ?? null,
    });
    factCount++;

    fact.relations.forEach((rel: any, i: number) => {
      runSQL(db, `INSERT INTO location_relations
        (point_code, ordinal, kind, reference, direction, cun, approximate,
         line_names, line_points, space, detail)
        VALUES (@point_code, @ordinal, @kind, @reference, @direction, @cun, @approximate,
                @line_names, @line_points, @space, @detail)`, {
        point_code: code, ordinal: i, kind: rel.kind,
        reference: rel.reference ?? null, direction: rel.direction ?? null,
        cun: rel.cun ?? null, approximate: rel.approximate ? 1 : 0,
        line_names: rel.line_names ? JSON.stringify(rel.line_names) : null,
        line_points: rel.line_points ? JSON.stringify(rel.line_points) : null,
        space: rel.space ?? null, detail: rel.detail ?? null,
      });
      relCount++;
    });
  }
  db.run("COMMIT");
  console.log(`[locations] Inserted ${factCount} facts + ${relCount} relations`);
}
