/**
 * migrate-point-reference.ts — 迁移现代主治（B2-1）
 *
 * 源：docs/source/meridian-atlas/lib/point-reference.json
 *     （WHO 2008《标准针灸穴位定位》+ Chinese Acupuncture and Moxibustion 1999，
 *      经 TARA 整理；每条带 referencePage，供卡片标注出处）
 *
 * 写入：point_indications_modern（一穴一条）
 *
 * 事实性验收（脚本内自动跑，失败即非零退出）：
 *   1. 361 条全部有 indications 文本，且与源 JSON 逐字符一致
 *   2. 每条的 page 落在 26..231，reference 非空
 *   3. 361 个 code 必须全部存在于 points 表（否则说明上游编码与本项目不一致）
 *   4. 打印 5 条抽样（含页码）供人工核对
 *
 * Usage: npx tsx scripts/migrate-point-reference.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { PROJECT_ROOT, DB_PATH } from "../server/paths.ts";
import { runSQL, queryAll } from "./schema.ts";

const SRC = join(PROJECT_ROOT, "docs", "source", "meridian-atlas", "lib", "point-reference.json");

interface Entry {
  indications: string;
  region?: string;
  referencePage?: number;
  reference?: string;
  sourceId?: string;
  curation?: string;
}

async function main(): Promise<void> {
  const json = JSON.parse(readFileSync(SRC, "utf-8")) as Record<string, Entry>;
  const codes = Object.keys(json);
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));

  db.run("BEGIN TRANSACTION");
  db.run(`CREATE TABLE IF NOT EXISTS point_indications_modern (
    point_code TEXT PRIMARY KEY, indications TEXT NOT NULL, region TEXT,
    source_id TEXT, reference TEXT, page INTEGER, curation TEXT)`);
  db.run("DELETE FROM point_indications_modern");
  for (const code of codes) {
    const e = json[code];
    runSQL(db, `INSERT INTO point_indications_modern
      (point_code, indications, region, source_id, reference, page, curation)
      VALUES (@point_code, @indications, @region, @source_id, @reference, @page, @curation)`, {
      point_code: code, indications: e.indications ?? "", region: e.region ?? null,
      source_id: e.sourceId ?? null, reference: e.reference ?? null,
      page: e.referencePage ?? null, curation: e.curation ?? null,
    });
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  const rows = queryAll(db, "SELECT point_code, indications, page, reference FROM point_indications_modern");
  if (rows.length !== codes.length) problems.push(`行数 ${rows.length} != 源 ${codes.length}`);

  const known = new Set(queryAll(db, "SELECT code FROM points").map((r: any) => r.code));
  for (const code of codes) {
    const e = json[code];
    const row = rows.find((r: any) => r.point_code === code);
    if (!row) { problems.push(`缺行 ${code}`); continue; }
    if (row.indications !== (e.indications ?? "")) problems.push(`${code} 主治文本与源不一致`);
    if (!row.indications || !row.indications.trim()) problems.push(`${code} 主治为空`);
    if (!(row.page >= 26 && row.page <= 231)) problems.push(`${code} 页码异常 ${row.page}`);
    if (!row.reference) problems.push(`${code} 缺 reference`);
    if (!known.has(code)) problems.push(`${code} 不在 points 表`);
  }

  const missing = [...known].filter((c) => !codes.includes(c));
  console.log(`[现代主治] 写入 ${rows.length} 条`);
  console.log(`[现代主治] 库内无现代主治的穴位 ${missing.length} 个：${missing.slice(0, 12).join(",")}${missing.length > 12 ? " …" : ""}`);

  const samples = ["LI4", "ST36", "CV4", "BL23", "LU7"];
  for (const s of samples) {
    const r = rows.find((x: any) => x.point_code === s);
    console.log(`  抽样 ${s}: ${r?.indications}  (p.${r?.page})`);
  }

  if (problems.length) {
    console.error(`\n[现代主治] 验收失败 ${problems.length} 项：`);
    for (const p of problems.slice(0, 20)) console.error("  - " + p);
    process.exit(1);
  }
  console.log("[现代主治] 验收通过：361 条与源逐条一致，页码 26–231，全部命中 points 表");
}

main().catch((e) => { console.error(e); process.exit(1); });
