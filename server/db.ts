/**
 * db.ts — SQLite 查询层（MCP Server 使用）
 * Uses sql.js (WASM SQLite) due to better-sqlite3 requiring c++20 (unavailable on g++ 8.3)
 */
import initSqlJs, { type Database as SqlJsDatabase } from "sql.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DB_PATH = join(process.cwd(), "data", "tcm.db");

let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;
let dbInstance: SqlJsDatabase | null = null;

async function getSQL() {
  if (!SQL) SQL = await initSqlJs();
  return SQL;
}

export async function getDB(): Promise<SqlJsDatabase> {
  if (dbInstance) return dbInstance;
  const sql = await getSQL();
  const buf = readFileSync(DB_PATH);
  dbInstance = new sql.Database(buf);
  return dbInstance;
}

// Types
export interface Point {
  code: string; name: string; pinyin: string | null;
  meridian_id: string; point_index: number | null;
  bilateral: number; region: string | null;
  standard_clause: string | null; standard_page: number | null;
  source_url: string | null;
  pos_x: number | null; pos_y: number | null; pos_z: number | null;
  normal_x: number; normal_y: number; normal_z: number;
  original_pos_x: number | null; original_pos_y: number | null; original_pos_z: number | null;
  position_provenance: string | null;
  reviewed: number; aliases: string | null; roles: string | null;
  catalog: string;
}

export interface Meridian {
  id: string; name: string; short_name: string | null;
  polarity: string | null; color: string | null;
  hour: number | null; branch: string | null;
  paired_id: string | null; next_id: string | null;
  origin: string | null; belonging: string | null;
  connection: string | null; junction: string | null;
  note: string | null;
}

export interface LocationRelation {
  id: number; point_code: string; ordinal: number;
  kind: string; reference: string | null; direction: string | null;
  cun: number | null; approximate: number;
  line_names: string | null; line_points: string | null;
  space: number | null; detail: string | null;
}

export interface PointCategory {
  point_code: string; category: string;
  sub_category: string | null; note: string | null; source: string | null;
}

// Exported query helpers
export function queryAll(db: SqlJsDatabase, sql: string, params: any[] = []): any[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const results: any[] = [];
  while (stmt.step()) results.push(stmt.getAsObject());
  stmt.free();
  return results;
}

export function queryOne(db: SqlJsDatabase, sql: string, params: any[] = []): any | null {
  const rows = queryAll(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

// Public API
export async function getPoint(code: string): Promise<Point | null> {
  const db = await getDB();
  return queryOne(db, "SELECT * FROM points WHERE code = ?", [code]) as Point | null;
}

export async function getPointLocation(code: string): Promise<{ region: string; relations: LocationRelation[] }> {
  const db = await getDB();
  const fact = queryOne(db, "SELECT * FROM location_facts WHERE point_code = ?", [code]);
  const relations = queryAll(db, "SELECT * FROM location_relations WHERE point_code = ? ORDER BY ordinal", [code]);
  return {
    region: fact?.region ?? "",
    relations: relations as LocationRelation[],
  };
}

export async function getPointCategories(code: string): Promise<PointCategory[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM point_categories WHERE point_code = ?", [code]) as PointCategory[];
}

export async function getMeridian(id: string): Promise<Meridian | null> {
  const db = await getDB();
  return queryOne(db, "SELECT * FROM meridians WHERE id = ?", [id]) as Meridian | null;
}

export async function getMeridianPoints(meridianId: string): Promise<Point[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM points WHERE meridian_id = ? AND catalog = 'standard' ORDER BY point_index", [meridianId]) as Point[];
}

export async function queryByCategory(category: string): Promise<Point[]> {
  const db = await getDB();
  const rows = queryAll(db,
    `SELECT p.* FROM points p JOIN point_categories c ON p.code = c.point_code
     WHERE c.category = ? ORDER BY p.meridian_id, p.point_index`, [category]);
  return rows as Point[];
}

export async function queryByRegion(region: string): Promise<Point[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM points WHERE region = ? ORDER BY meridian_id, point_index", [region]) as Point[];
}

export async function getAllPoints(): Promise<Point[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM points ORDER BY meridian_id, point_index") as Point[];
}

export async function getAllMeridians(): Promise<Meridian[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM meridians ORDER BY hour") as Meridian[];
}

export async function getAnatomySystems(): Promise<any[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM anatomy_systems ORDER BY id");
}

export async function getAnatomyParts(system?: string): Promise<any[]> {
  const db = await getDB();
  if (system) {
    return queryAll(db, "SELECT * FROM anatomy_parts WHERE system = ? ORDER BY id", [system]);
  }
  return queryAll(db, "SELECT * FROM anatomy_parts ORDER BY system, id");
}

export async function getCombinations(disease?: string): Promise<any[]> {
  const db = await getDB();
  if (disease) {
    return queryAll(db, "SELECT * FROM combinations WHERE disease LIKE ?", [`%${disease}%`]);
  }
  return queryAll(db, "SELECT * FROM combinations");
}

export async function getLuoVessels(): Promise<any[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM luo_vessels ORDER BY id");
}

export async function getVessels(): Promise<any[]> {
  const db = await getDB();
  return queryAll(db, "SELECT * FROM vessels ORDER BY id");
}

export async function closeDB(): Promise<void> {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
