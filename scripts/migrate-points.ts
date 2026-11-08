/**
 * migrate-points.ts — 迁移穴位数据（362 标准穴 + 奇穴）
 * Sources: tcm-3d teaching-points.json + meridian-atlas national-standard.json + extra-standard.json + extra-points.ts
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runSQL } from "./schema.ts";

interface TeachingPoint {
  code: string; name: string; pinyin: string;
  meridian: string; meridianId: string;
  position: [number, number, number];
  normal: [number, number, number];
  region: string; midline: boolean; reviewed: boolean;
  generated: boolean; source: string;
  positionProvenance: string;
  originalPosition: [number, number, number];
}

export function migratePoints(db: SqlJsDatabase): void {
  const teachingPoints: TeachingPoint[] = JSON.parse(
    readFileSync(join(process.cwd(), "docs/source/tcm-3d/app/teaching-points.json"), "utf-8")
  );
  const nationalStandard: { points: Record<string, { name: string; clause: string; pdfPage: number }> } = JSON.parse(
    readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/national-standard.json"), "utf-8")
  );
  const extraStandard: { entries: any[] } = JSON.parse(
    readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/extra-standard.json"), "utf-8")
  );
  const extraPointsRaw = readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/extra-points.ts"), "utf-8");
  const extraPointMap = parseExtraPoints(extraPointsRaw);

  const insertSQL = `INSERT OR REPLACE INTO points
    (code, name, pinyin, meridian_id, point_index, bilateral, region,
     standard_clause, standard_page, source_url,
     pos_x, pos_y, pos_z, normal_x, normal_y, normal_z,
     original_pos_x, original_pos_y, original_pos_z,
     position_provenance, reviewed, aliases, roles, catalog)
    VALUES (@code, @name, @pinyin, @meridian_id, @point_index, @bilateral, @region,
            @standard_clause, @standard_page, @source_url,
            @pos_x, @pos_y, @pos_z, @normal_x, @normal_y, @normal_z,
            @original_pos_x, @original_pos_y, @original_pos_z,
            @position_provenance, @reviewed, @aliases, @roles, @catalog)`;

  let standardCount = 0, extraCount = 0;

  db.run("BEGIN TRANSACTION");

  // 1. Standard points from teaching-points.json merged with national-standard.json
  for (const tp of teachingPoints) {
    const ns = nationalStandard.points[tp.code];
    runSQL(db, insertSQL, {
      code: tp.code, name: tp.name, pinyin: tp.pinyin, meridian_id: tp.meridianId,
      point_index: parseInt(tp.code.replace(/^[A-Z]+/, "")) || null,
      bilateral: tp.midline ? 0 : 1, region: tp.region,
      standard_clause: ns?.clause ?? null, standard_page: ns?.pdfPage ?? null,
      source_url: tp.source ?? null,
      pos_x: tp.position[0], pos_y: tp.position[1], pos_z: tp.position[2],
      normal_x: tp.normal?.[0] ?? 0, normal_y: tp.normal?.[1] ?? 0, normal_z: tp.normal?.[2] ?? 1,
      original_pos_x: tp.originalPosition?.[0] ?? tp.position[0],
      original_pos_y: tp.originalPosition?.[1] ?? tp.position[1],
      original_pos_z: tp.originalPosition?.[2] ?? tp.position[2],
      position_provenance: tp.positionProvenance ?? null,
      reviewed: tp.reviewed ? 1 : 0, aliases: null, roles: null, catalog: "standard",
    });
    standardCount++;
  }

  // 2. Extra points from extra-standard.json + extra-points.ts
  for (const es of extraStandard.entries) {
    const ep = extraPointMap.get(es.id);
    const meridianId = deriveExtraMeridianId(es.id);
    runSQL(db, insertSQL, {
      code: es.id, name: es.name, pinyin: null, meridian_id: meridianId,
      point_index: null, bilateral: 1, region: es.region ?? null,
      standard_clause: es.clause ?? null, standard_page: es.pdfPage ?? null,
      source_url: null,
      pos_x: ep?.position[0] ?? null, pos_y: ep?.position[1] ?? null, pos_z: ep?.position[2] ?? null,
      normal_x: 0, normal_y: 0, normal_z: 1,
      original_pos_x: ep?.position[0] ?? null, original_pos_y: ep?.position[1] ?? null, original_pos_z: ep?.position[2] ?? null,
      position_provenance: ep ? "meridian-atlas extra-points" : null,
      reviewed: 0, aliases: null, roles: null, catalog: "extra",
    });
    extraCount++;
  }

  db.run("COMMIT");
  console.log(`[points] Inserted ${standardCount} standard + ${extraCount} extra = ${standardCount + extraCount} total`);
}

function deriveExtraMeridianId(code: string): string {
  if (code.startsWith("EX-HN") || code.startsWith("M-HN")) return "EX-HN";
  if (code.startsWith("EX-B") || code.startsWith("M-B")) return "EX-B";
  if (code.startsWith("EX-UE") || code.startsWith("M-UE")) return "EX-UE";
  if (code.startsWith("EX-LE") || code.startsWith("M-LE")) return "EX-LE";
  return "EX";
}

interface ExtraPointData {
  id: string; name: string;
  position: [number, number, number];
  location?: string; indications?: string; aliases?: string;
}

function parseExtraPoints(source: string): Map<string, ExtraPointData> {
  const map = new Map<string, ExtraPointData>();
  // Match multi-line entries: ['CODE', '名称', [x, y, z], 'location', 'indications', 'aliases'?],
  // Each entry is wrapped in [ ... ] and separated by commas
  const entryRegex = /\[\s*'([^']+)',\s*'([^']+)',\s*\[([\d.\-,\s]+)\]\s*(?:,\s*'([^']*)')?\s*(?:,\s*'([^']*)')?\s*(?:,\s*'([^']*)')?\s*,?\s*\]/g;
  let match;
  while ((match = entryRegex.exec(source)) !== null) {
    const [, id, name, posStr, location, indications, aliases] = match;
    const pos = posStr.split(",").map((s) => parseFloat(s.trim()));
    if (pos.length === 3) {
      map.set(id, { id, name, position: [pos[0], pos[1], pos[2]], location, indications, aliases });
    }
  }
  return map;
}
