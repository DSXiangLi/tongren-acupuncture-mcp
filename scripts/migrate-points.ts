/**
 * migrate-points.ts — 迁移穴位数据（362 标准穴 + 51 国标奇穴 + 补充奇穴）
 * Sources: data/models/teaching-points.json + meridian-atlas national-standard.json + extra-standard.json + extra-points.ts
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { runSQL } from "./schema.ts";

// meridian-atlas extra-standard.ts 的坐标辅助表（事实数据，不受 AGPL 约束）
// oldKeys：国标条目 id → extra-points.ts 里的旧编号（用于取坐标）
const OLD_KEYS: Record<string, string> = {
  'EX-HN8': 'M-HN14',
  'EX-UE8': 'M-UE24',
  'EX-LE3': 'M-LE34',
};
// additions：口鼻内部等无模型坐标的国标奇穴，手工标注坐标
const ADDITIONS: Record<string, [number, number, number]> = {
  'EX-HN2': [0.067, 1.8, 0.143],
  'EX-HN9': [0.029, 1.674, 0.183],
  'EX-HN10': [0, 1.64, 0.15],
  'EX-HN11': [0, 1.627, 0.145],
  'EXTRA-XINSHE': [0.093, 1.535, -0.072],
  'EXTRA-XUEYADIAN': [0.1, 1.495, -0.092],
  'EXTRA-TITUO': [0.16, 0.944, 0.12],
  'EXTRA-JIEJI': [0, 1.124, -0.164],
  'EX-B6': [0.153, 1.025, -0.13],
  'EX-UE5': [0.71, 0.737, 0.025],
  'EX-UE6': [0.841, 0.69, 0.006],
  'EX-LE1': [0.237, 0.533, 0.115],
  'EX-LE8': [0.148, 0.115, 0.021],
  'EX-LE9': [0.23, 0.103, 0.01],
  'EXTRA-LINEITING': [0.2, 0.008, 0.247],
  'EX-LE11': [0.189, 0.018, 0.283],
  'EX-LE12': [0.193, 0.04, 0.294],
};
// 重复/并入的旧编号（不单独迁移）：玉液并入金津、鼻通=上迎香、落枕=外劳宫、百虫窝、外膝眼=犊鼻
const DUPLICATE_EXTRA_IDS = new Set(['EX-HN13', 'M-HN14', 'M-UE24', 'M-LE34', 'M-LE26']);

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

const INSERT_POINT_SQL = `INSERT OR REPLACE INTO points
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

export function migratePoints(db: SqlJsDatabase): void {
  // teaching-points.json 优先读源项目，回退到 data/models/ 副本
  const teachingPath = existsSync(join(process.cwd(), "docs/source/tcm-3d/app/teaching-points.json"))
    ? join(process.cwd(), "docs/source/tcm-3d/app/teaching-points.json")
    : join(process.cwd(), "data/models/teaching-points.json");
  const teachingPoints: TeachingPoint[] = JSON.parse(readFileSync(teachingPath, "utf-8"));
  const nationalStandard: { points: Record<string, { name: string; clause: string; pdfPage: number }> } = JSON.parse(
    readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/national-standard.json"), "utf-8")
  );

  let standardCount = 0;

  // 1. Standard points from teaching-points.json merged with national-standard.json
  for (const tp of teachingPoints) {
    const ns = nationalStandard.points[tp.code];
    runSQL(db, INSERT_POINT_SQL, {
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

  // 2. Extra points
  const extraCount = migrateExtraPoints(db);

  console.log(`[points] Inserted ${standardCount} standard + ${extraCount} extra = ${standardCount + extraCount} total`);
}

/** 迁移全部奇穴（51 国标 + 独立补充），返回数量 */
export function migrateExtraPoints(db: SqlJsDatabase): number {
  const extraStandard: { entries: any[] } = JSON.parse(
    readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/extra-standard.json"), "utf-8")
  );
  const extraPointsRaw = readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/extra-points.ts"), "utf-8");
  const extraPointMap = parseExtraPoints(extraPointsRaw);

  let extraCount = 0;
  const standardExtraIds = new Set<string>();

  // 2a. 国标奇穴（extra-standard.json entries），坐标用 oldKeys + additions 补齐
  for (const es of extraStandard.entries) {
    const oldId = OLD_KEYS[es.id] ?? es.id;
    const ep = extraPointMap.get(oldId) ?? extraPointMap.get(es.id);
    const pos = ep?.position ?? ADDITIONS[es.id] ?? null;
    standardExtraIds.add(es.id);
    const meridianId = deriveExtraMeridianId(es.id);
    runSQL(db, INSERT_POINT_SQL, {
      code: es.id, name: es.name, pinyin: null, meridian_id: meridianId,
      point_index: null, bilateral: 1, region: es.region ?? null,
      standard_clause: es.clause ?? null, standard_page: es.pdfPage ?? null,
      source_url: null,
      pos_x: pos?.[0] ?? null, pos_y: pos?.[1] ?? null, pos_z: pos?.[2] ?? null,
      normal_x: 0, normal_y: 0, normal_z: 1,
      original_pos_x: pos?.[0] ?? null, original_pos_y: pos?.[1] ?? null, original_pos_z: pos?.[2] ?? null,
      position_provenance: ep ? "meridian-atlas extra-points" : (pos ? "meridian-atlas additions" : null),
      reviewed: 0, aliases: null, roles: null, catalog: "extra",
    });
    extraCount++;
  }

  // 2b. 独立补充奇穴（extra-points.ts 有坐标、非国标、非重复映射）
  for (const [id, ep] of extraPointMap) {
    if (standardExtraIds.has(id) || DUPLICATE_EXTRA_IDS.has(id)) continue;
    const meridianId = deriveExtraMeridianId(id);
    runSQL(db, INSERT_POINT_SQL, {
      code: id, name: ep.name, pinyin: null, meridian_id: meridianId,
      point_index: null, bilateral: 1, region: ep.location ?? null,
      standard_clause: null, standard_page: null, source_url: null,
      pos_x: ep.position[0], pos_y: ep.position[1], pos_z: ep.position[2],
      normal_x: 0, normal_y: 0, normal_z: 1,
      original_pos_x: ep.position[0], original_pos_y: ep.position[1], original_pos_z: ep.position[2],
      position_provenance: "meridian-atlas extra-points (supplement)",
      reviewed: 0, aliases: null, roles: null, catalog: "extra",
    });
    extraCount++;
  }

  return extraCount;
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
