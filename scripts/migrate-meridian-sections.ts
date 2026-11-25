/**
 * migrate-meridian-sections.ts — 从 data/books/lingshu 抽十二经循行，写入 meridian_sections
 *
 * 数据路径（docs/design/22 §1）：
 *   L1 data/books/lingshu/v1.json（《靈樞》81 篇） → L2 meridian_sections
 *
 * 做法：定位《經脈第十》里 12 个「X手/足Y之脈」起点，每经取到「是動則病」之前为「循行」。
 *      病候（是动/所生病）不在此表重复——它在 meridian_channel（来源《灵枢集注》）。
 *
 * 断言（跑完即验）：
 *   1. 12 经全部命中，缺一经即失败；
 *   2. 每段 80–1200 字（防止错误切分把整篇塞进去）；
 *   3. 每段必须以「之脈」开头附近含「起於/起于」；
 *   4. text 与 data/books 对应段落逐字一致（拼接回读比对）。
 *
 * Usage: npx tsx scripts/migrate-meridian-sections.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, DATA_DIR } from "../server/paths.ts";

const BOOK_ID = "lingshu";
const CHAPTER_TITLE = "經脈第十";

/** 12 经在原文里的起句（顺序即流注顺序） */
const STARTS: Array<{ id: string; key: string }> = [
  { id: "LU", key: "肺手太陰之脈" },
  { id: "LI", key: "大腸手陽明之脈" },
  { id: "ST", key: "胃足陽明之脈" },
  { id: "SP", key: "脾足太陰之脈" },
  { id: "HT", key: "心手少陰之脈" },
  { id: "SI", key: "小腸手太陽之脈" },
  { id: "BL", key: "膀胱足太陽之脈" },
  { id: "KI", key: "腎足少陰之脈" },
  { id: "PC", key: "心主手厥陰心包絡之脈" },
  { id: "TE", key: "三焦手少陽之脈" },
  { id: "GB", key: "膽足少陽之脈" },
  { id: "LR", key: "肝足厥陰之脈" },
];

type Vol = { bookId: string; bookName: string; vol: number; title: string; sections: Array<{ title: string; paragraphs: string[] }> };

function fail(msg: string): never {
  console.error("❌ " + msg);
  process.exit(1);
}

async function main() {
  const vol: Vol = JSON.parse(readFileSync(join(DATA_DIR, "books", BOOK_ID, "v1.json"), "utf-8"));
  const chapter = vol.sections.find((s) => s.title.includes("經脈"));
  if (!chapter) fail("《靈樞》未找到「經脈」篇");

  // 段落下标 = sections[i].paragraphs 的下标（跳过章节分隔标记，但要能映射回原下标）
  const raw = chapter!.paragraphs;
  const idxMap: number[] = [];
  const paras: string[] = [];
  raw.forEach((p, i) => {
    if (/^====/.test(p.trim())) return;
    idxMap.push(i);
    paras.push(p);
  });

  const found = STARTS.map(({ id, key }) => {
    const i = paras.findIndex((p) => p.includes(key));
    if (i < 0) fail(`未找到 ${id}（${key}）`);
    return { id, key, start: i };
  });

  const rows: Array<{ id: string; paraStart: number; paraEnd: number; text: string }> = [];
  for (let k = 0; k < found.length; k++) {
    const s = found[k];
    const blockEnd = k + 1 < found.length ? found[k + 1].start : paras.length;
    let d = -1;
    for (let j = s.start; j < blockEnd; j++) {
      if (paras[j].includes("是動則病")) { d = j; break; }
    }
    if (d < 0) fail(`${s.id} 块内未找到「是動則病」，无法确定循行边界`);
    // 「是動則病」常与循行尾句同段（如「出大指之端…出其端。是動則病…」），需段内切
    const cut = paras[d].indexOf("是動則病");
    const tail = cut > 0 ? paras[d].slice(0, cut) : "";
    const text = [...paras.slice(s.start, d), tail].filter(Boolean).join("\n").trim();
    if (text.length < 80) fail(`${s.id} 循行过短（${text.length} 字），切分可疑`);
    if (text.length > 1200) fail(`${s.id} 循行过长（${text.length} 字），切分可疑`);
    if (!/起於|起于/.test(text.slice(0, 60))) fail(`${s.id} 循行开头未见「起於」`);
    rows.push({ id: s.id, paraStart: idxMap[s.start], paraEnd: idxMap[d], text });
  }
  if (rows.length !== 12) fail(`应为 12 经，实得 ${rows.length}`);

  // 回读校验：每段必须是原文全串的连续子串（逐字一致，不改写）
  const full = paras.join("\n");
  for (const r of rows) {
    if (!full.includes(r.text)) fail(`${r.id} 与原文不一致（para ${r.paraStart}-${r.paraEnd}）`);
  }

  const sql = await initSqlJs({ locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f), useOldExtensionFunctions: false });
  const db = new sql.Database(readFileSync(DB_PATH));

  // 老库补列（CREATE TABLE IF NOT EXISTS 不会加列）
  const cols = new Set<string>();
  const info = db.exec("PRAGMA table_info(meridian_sections)");
  if (info.length) for (const row of info[0].values) cols.add(String(row[1]));
  for (const c of ["book_id TEXT", "volume TEXT", "chapter TEXT", "para_start INTEGER", "para_end INTEGER", "text TEXT"]) {
    if (!cols.has(c.split(" ")[0])) db.run(`ALTER TABLE meridian_sections ADD COLUMN ${c}`);
  }

  db.run("DELETE FROM meridian_sections WHERE section_type = 'course'");
  const stmt = db.prepare(
    `INSERT INTO meridian_sections
       (meridian_id, ordinal, label, summary, section_type, book_id, volume, chapter, para_start, para_end, text)
     VALUES (?, 1, '循行', ?, 'course', ?, ?, ?, ?, ?, ?)`,
  );
  for (const r of rows) {
    stmt.run([r.id, null, BOOK_ID, "靈樞", CHAPTER_TITLE, r.paraStart, r.paraEnd, r.text]);
  }
  stmt.free();

  writeFileSync(DB_PATH, Buffer.from(db.export()));
  db.close();

  console.log(`✅ meridian_sections：${rows.length} 经循行入库`);
  for (const r of rows) console.log(`   ${r.id} ${r.text.length} 字（para ${r.paraStart}-${r.paraEnd}）`);
}

main().catch((e) => { console.error(e); process.exit(1); });
