/**
 * migrate-template.ts — 迁移脚本骨架模板
 *
 * 照 migrate-technique.ts / migrate-clinical-guidelines.ts 模式。
 * 复制本文件后改名为 migrate-<name>.ts，按注释填入业务逻辑。
 *
 * Usage: npx tsx scripts/migrate-<name>.ts [--dry]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, PROJECT_ROOT } from "../server/paths.ts";
import { buildPointIndex } from "./lib/point-match.ts";

const DRY = process.argv.includes("--dry");
const SOURCE_NAME = "<来源名称>";
const SOURCE_LICENSE = "<CC0 | AGPL-3.0 | MIT | ...>";

// === 断言工具 ===
function assert(cond: boolean, msg: string) {
  if (!cond) { console.error(`!! 断言失败：${msg}`); process.exit(1); }
}

async function main() {
  // 1. 读取源数据（从 ref/ 或 data/books/ 读）
  const srcPath = join(PROJECT_ROOT, "ref", "<source-dir>", "<source-file>");
  // const raw = readFileSync(srcPath, "utf-8");
  // 解析源数据...

  // 2. 打开 DB
  const sql = await initSqlJs({
    locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f),
    useOldExtensionFunctions: false,
  });
  const db = new sql.Database(readFileSync(DB_PATH));

  // 3. 建表（如果 schema.ts 还没加，这里补；正式流程应加在 schema.ts）
  db.run(`CREATE TABLE IF NOT EXISTS <table_name> (
    id INTEGER PRIMARY KEY,
    point_code TEXT NOT NULL,
    <fields>,
    source TEXT NOT NULL
  )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_<table>_point ON <table_name>(point_code)`);

  // 4. 穴名解析（如果数据含穴名）
  const idx = buildPointIndex(db);
  const nameMap = new Map<string, string>();
  for (const r of db.exec("SELECT code, name FROM points")[0]?.values ?? []) {
    nameMap.set(String(r[0]), String(r[1]));
  }

  // 5. 逐条解析 + 断言
  const records: any[] = [];
  let mapped = 0, unmapped = 0;

  // for (const row of sourceRows) {
  //   const pointCode = idx.resolve(pointName); // 穴名解析
  //   if (!pointCode) { unmapped++; continue; }
  //   mapped++;
  //   records.push({ pointCode, ...fields });
  // }

  // 6. 验收断言
  assert(records.length >= 1, `行数异常：${records.length}`);
  // assert(mapped / (mapped + unmapped) >= 0.9, `映射率 ${mapped}/${mapped + unmapped} < 90%`);

  console.log(`解析完成：${records.length} 条，映射 ${mapped}，未映射 ${unmapped}`);

  if (DRY) {
    console.log("[dry] 不写库");
    db.close();
    return;
  }

  // 7. 写入 DB
  const stmt = db.prepare(`INSERT INTO <table_name> (point_code, <fields>, source) VALUES (?, ..., ?)`);
  for (const r of records) {
    stmt.run([r.pointCode, /* ...r.fields, */ SOURCE_NAME]);
  }
  stmt.free();

  // 8. 写后验收
  const count = db.exec("SELECT COUNT(*) FROM <table_name>")[0].values[0][0];
  console.log(`写入完成：${count} 行`);

  // spot check
  const spot = db.exec("SELECT * FROM <table_name> WHERE point_code = 'LI4'");
  console.log("Spot check LI4:", spot[0]?.values[0] ?? "无");

  // 9. 保存 DB
  const buf = Buffer.from(db.export());
  readFileSync; // 确保引用（模板用）
  const { writeFileSync } = await import("node:fs");
  writeFileSync(DB_PATH, buf);
  db.close();
  console.log("Done.");
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
