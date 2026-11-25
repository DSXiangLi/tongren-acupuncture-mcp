/**
 * schema.ts — SQLite schema management using sql.js (WASM SQLite)
 * Replaces better-sqlite3 which requires c++20 (unavailable on this system's g++ 8.3)
 */
import initSqlJs, { type Database as SqlJsDatabase } from "sql.js";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

export const DB_PATH = join(process.cwd(), "data", "tcm.db");

let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;

export async function getSQL() {
  if (!SQL) {
    SQL = await initSqlJs();
  }
  return SQL;
}

export async function createDatabase(dbPath: string = DB_PATH): Promise<SqlJsDatabase> {
  const sql = await getSQL();
  mkdirSync(dirname(dbPath), { recursive: true });
  if (existsSync(dbPath)) {
    const buf = readFileSync(dbPath);
    return new sql.Database(buf);
  }
  return new sql.Database();
}

export async function saveDatabase(db: SqlJsDatabase, dbPath: string = DB_PATH): Promise<void> {
  const data = db.export();
  mkdirSync(dirname(dbPath), { recursive: true });
  writeFileSync(dbPath, Buffer.from(data));
}

const SCHEMA_SQL = `
  -- points: 穴位主表（362 标准穴 + 51 国标奇穴 + 7 补充 = 420）
  CREATE TABLE IF NOT EXISTS points (
      code            TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      pinyin          TEXT,
      meridian_id     TEXT NOT NULL,
      point_index     INTEGER,
      bilateral       INTEGER DEFAULT 1,
      region          TEXT,
      standard_clause TEXT,
      standard_page   INTEGER,
      source_url      TEXT,
      pos_x REAL, pos_y REAL, pos_z REAL,
      normal_x REAL DEFAULT 0, normal_y REAL DEFAULT 0, normal_z REAL DEFAULT 1,
      original_pos_x REAL, original_pos_y REAL, original_pos_z REAL,
      position_provenance TEXT,
      reviewed        INTEGER DEFAULT 0,
      aliases         TEXT,
      roles           TEXT,
      catalog         TEXT DEFAULT 'standard'
  );
  CREATE INDEX IF NOT EXISTS idx_points_meridian ON points(meridian_id);
  CREATE INDEX IF NOT EXISTS idx_points_region ON points(region);
  CREATE INDEX IF NOT EXISTS idx_points_catalog ON points(catalog);

  CREATE TABLE IF NOT EXISTS location_facts (
      point_code  TEXT PRIMARY KEY,
      region      TEXT NOT NULL,
      clause      TEXT,
      pdf_page    INTEGER,
      posture_note TEXT
  );

  CREATE TABLE IF NOT EXISTS location_relations (
      id          INTEGER PRIMARY KEY,
      point_code  TEXT NOT NULL,
      ordinal     INTEGER NOT NULL,
      kind        TEXT NOT NULL,
      reference   TEXT,
      direction   TEXT,
      cun         REAL,
      approximate INTEGER DEFAULT 0,
      line_names  TEXT,
      line_points TEXT,
      space       INTEGER,
      detail      TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_loc_rel_point ON location_relations(point_code);

  CREATE TABLE IF NOT EXISTS meridians (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      short_name      TEXT,
      english_name    TEXT,
      polarity        TEXT,
      color           TEXT,
      hour            INTEGER,
      branch          TEXT,
      paired_id       TEXT,
      next_id         TEXT,
      origin          TEXT,
      belonging       TEXT,
      connection      TEXT,
      junction        TEXT,
      source_url      TEXT,
      note            TEXT
  );

  -- 经脉循行分节（《灵枢·经脉第十》，按经切分，带段落定位）
  CREATE TABLE IF NOT EXISTS meridian_sections (
      id          INTEGER PRIMARY KEY,
      meridian_id TEXT NOT NULL,
      ordinal     INTEGER NOT NULL,
      label       TEXT,
      summary     TEXT,
      section_type TEXT,
      book_id     TEXT,
      volume      TEXT,
      chapter     TEXT,
      para_start  INTEGER,
      para_end    INTEGER,
      text        TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_meridian_sections_meridian ON meridian_sections(meridian_id);

  CREATE TABLE IF NOT EXISTS section_points (
      section_id  INTEGER NOT NULL,
      point_code  TEXT NOT NULL,
      PRIMARY KEY (section_id, point_code)
  );

  CREATE TABLE IF NOT EXISTS point_categories (
      point_code  TEXT NOT NULL,
      category    TEXT NOT NULL,
      sub_category TEXT,
      note        TEXT,
      source      TEXT,
      PRIMARY KEY (point_code, category, sub_category)
  );

  CREATE TABLE IF NOT EXISTS vessels (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      chapter         TEXT,
      source_url      TEXT,
      note            TEXT
  );

  CREATE TABLE IF NOT EXISTS vessel_confluent (
      point_code      TEXT PRIMARY KEY,
      vessel_id       TEXT NOT NULL,
      pair_point_code TEXT
  );

  CREATE TABLE IF NOT EXISTS vessel_members (
      vessel_id   TEXT NOT NULL,
      point_code  TEXT NOT NULL,
      source_name TEXT,
      ordinal     INTEGER,
      PRIMARY KEY (vessel_id, point_code)
  );

  CREATE TABLE IF NOT EXISTS luo_vessels (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      parent_meridian TEXT NOT NULL,
      point_code  TEXT NOT NULL,
      connection  TEXT,
      summary     TEXT,
      excerpt     TEXT,
      source_url  TEXT,
      note        TEXT
  );

  CREATE TABLE IF NOT EXISTS innervation (
      point_code      TEXT PRIMARY KEY,
      nerve           TEXT,
      spinal_segment  TEXT,
      target_tissue   TEXT,
      evidence_tier   TEXT,
      source          TEXT
  );

  CREATE TABLE IF NOT EXISTS combinations (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      disease     TEXT,
      pattern     TEXT,
      source      TEXT,
      source_name TEXT,
      note        TEXT
  );

  CREATE TABLE IF NOT EXISTS combination_points (
      combination_id  TEXT NOT NULL,
      point_code      TEXT NOT NULL,
      role            TEXT,
      PRIMARY KEY (combination_id, point_code)
  );

  -- 现代主治（WHO 2008 + TARA 整理，经 meridian-atlas point-reference 迁移）
  CREATE TABLE IF NOT EXISTS point_indications_modern (
      point_code  TEXT PRIMARY KEY,
      indications TEXT NOT NULL,
      region      TEXT,
      source_id   TEXT,
      reference   TEXT,
      page        INTEGER,
      curation    TEXT
  );

  -- 古籍刺灸法（甲乙經卷三「諸穴」：刺入X分 / 灸X壯）
  CREATE TABLE IF NOT EXISTS point_technique (
      id          INTEGER PRIMARY KEY,
      point_code  TEXT NOT NULL,
      source      TEXT NOT NULL,
      volume      TEXT,
      chapter     TEXT,
      needle      TEXT,
      moxa        TEXT,
      excerpt     TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_point_technique_point ON point_technique(point_code);

  -- 多书古籍条文（按穴位聚合，带书名/卷/篇/行号）
  CREATE TABLE IF NOT EXISTS point_classics (
      id          INTEGER PRIMARY KEY,
      point_code  TEXT NOT NULL,
      book_id     TEXT NOT NULL,
      book_name   TEXT NOT NULL,
      volume      TEXT,
      chapter     TEXT,
      line_start  INTEGER,
      line_end    INTEGER,
      excerpt     TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_point_classics_point ON point_classics(point_code);
  CREATE INDEX IF NOT EXISTS idx_point_classics_book ON point_classics(book_id);

  -- 现代循证临床指南（Acu-EBG 数据集整理；原始指南《循证针灸临床实践指南》，AGPL-3.0 见 data/AGPL-NOTICE.md）
  CREATE TABLE IF NOT EXISTS clinical_guidelines (
      id              TEXT PRIMARY KEY,
      guideline_name  TEXT NOT NULL,
      disease_modern  TEXT NOT NULL,
      disease_tcm     TEXT,
      pattern         TEXT,
      population      TEXT,
      intervention    TEXT,
      points_raw      TEXT,
      points_json     TEXT,
      points_unmapped TEXT,
      manipulation    TEXT,
      course          TEXT,
      precautions     TEXT,
      outcome_measures TEXT,
      recommendation  TEXT,
      grade           TEXT,
      evidence_note   TEXT,
      source_name     TEXT NOT NULL,
      source_license  TEXT NOT NULL,
      source_row      INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_cg_disease ON clinical_guidelines(disease_modern);

  CREATE TABLE IF NOT EXISTS guideline_points (
      guideline_id TEXT NOT NULL,
      point_code   TEXT NOT NULL,
      role         TEXT,
      PRIMARY KEY (guideline_id, point_code)
  );
  CREATE INDEX IF NOT EXISTS idx_gp_point ON guideline_points(point_code);

  -- 经脉病候（灵枢·经脉：是动则病 / 所生病）
  CREATE TABLE IF NOT EXISTS meridian_channel (
      meridian_id TEXT PRIMARY KEY,
      book        TEXT NOT NULL,
      chapter     TEXT,
      text        TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS anatomy_systems (
      id          TEXT PRIMARY KEY,
      name_zh     TEXT NOT NULL,
      name_en     TEXT,
      color       TEXT,
      chunk_file  TEXT,
      chunk_gz    TEXT,
      chunk_bytes INTEGER,
      visible_by_default INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS anatomy_parts (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      system      TEXT NOT NULL,
      concept_id  TEXT,
      chunk       INTEGER,
      vertex_count INTEGER,
      index_count  INTEGER,
      bounds_min  TEXT,
      bounds_max  TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_anatomy_system ON anatomy_parts(system);
  CREATE INDEX IF NOT EXISTS idx_anatomy_chunk ON anatomy_parts(chunk);
`;

export function initSchema(db: SqlJsDatabase): void {
  db.exec(SCHEMA_SQL);
}

export async function resetDatabase(dbPath: string = DB_PATH): Promise<SqlJsDatabase> {
  const sql = await getSQL();
  const db = new sql.Database();
  initSchema(db);
  return db;
}

// Helper: run a prepared statement with named params (sql.js uses positional ? params)
// We provide a simple wrapper that converts named param SQL to positional
export function runSQL(db: SqlJsDatabase, sql: string, params: Record<string, any> = {}): void {
  // Convert @name placeholders to positional ? and extract values in order
  const paramNames: string[] = [];
  const positionalSQL = sql.replace(/@(\w+)/g, (_, name) => {
    paramNames.push(name);
    return "?";
  });
  const values = paramNames.map((n) => params[n] ?? null);
  db.run(positionalSQL, values);
}

export function queryAll(db: SqlJsDatabase, sql: string, params: Record<string, any> = {}): any[] {
  const paramNames: string[] = [];
  const positionalSQL = sql.replace(/@(\w+)/g, (_, name) => {
    paramNames.push(name);
    return "?";
  });
  const values = paramNames.map((n) => params[n] ?? null);
  const stmt = db.prepare(positionalSQL);
  stmt.bind(values);
  const results: any[] = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

export function queryOne(db: SqlJsDatabase, sql: string, params: Record<string, any> = {}): any | null {
  const rows = queryAll(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}
