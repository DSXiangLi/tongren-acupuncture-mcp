/**
 * migrate-channel.ts — 十二经「是动病 / 所生病」原文（B2-6）
 *
 * 源：ref/jicheng/book/黃帝內經靈樞集注/3.txt（CC0，书内为「卷二·經脈第十」）
 * 结构：每经先出经文段（`…之脈，起於…是動則病…是主X所生病者…為此諸病`），其后再出注文重复引用。
 * 因此每经只取「第一次出现的 是動則病 → 為此諸病」，注文里的重复一律不要。
 *
 * 写入：meridian_channel（12 正经；督任在《灵枢·经脉》里没有正经病候段，不生成）
 *
 * 事实性验收：
 *   - 必须抽到 12 条，且每条同时含「是動則病」与「所生病」
 *   - 每条文本必须能在源文件中逐字找到
 *   - 打印每经前 30 字，便于人工核对是不是对的那条经
 *
 * Usage: npx tsx scripts/migrate-channel.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { PROJECT_ROOT, DB_PATH } from "../server/paths.ts";

const SRC = join(PROJECT_ROOT, "ref", "jicheng", "book", "黃帝內經靈樞集注", "3.txt");
const BOOK = "黄帝内经灵枢集注";
const CHAPTER = "卷二·经脉第十";

/** 经名片段 → 本项目 meridian_id */
const MERIDIAN_PATTERNS: Array<{ re: RegExp; id: string; name: string }> = [
  { re: /肺手太陰之脈/, id: "LU", name: "手太阴肺经" },
  { re: /大腸手陽明之脈/, id: "LI", name: "手阳明大肠经" },
  { re: /胃足陽明之脈/, id: "ST", name: "足阳明胃经" },
  { re: /脾足太陰之脈/, id: "SP", name: "足太阴脾经" },
  { re: /心手少陰之脈/, id: "HT", name: "手少阴心经" },
  { re: /小腸手太陽之脈/, id: "SI", name: "手太阳小肠经" },
  { re: /膀胱足太陽之脈/, id: "BL", name: "足太阳膀胱经" },
  { re: /腎足少陰之脈/, id: "KI", name: "足少阴肾经" },
  { re: /心主手厥陰心包之脈|心主手厥陰之脈|心主手厥陰心包絡之脈/, id: "PC", name: "手厥阴心包经" },
  { re: /三焦手少陽之脈/, id: "TE", name: "手少阳三焦经" },
  { re: /膽足少陽之脈/, id: "GB", name: "足少阳胆经" },
  { re: /肝足厥陰之脈/, id: "LR", name: "足厥阴肝经" },
];

async function main(): Promise<void> {
  const text = readFileSync(SRC, "utf-8").replace(/\r\n/g, "\n");

  const found = new Map<string, { name: string; body: string; at: number }>();
  for (const m of MERIDIAN_PATTERNS) {
    const hit = m.re.exec(text);
    if (!hit) continue;
    const from = hit.index;
    const seg = text.slice(from, from + 1600);
    // 肝经原文作「是動則為」（為/病 异文），两式都要认
    const sMatch = seg.match(/是動則[病為]/);
    const s = sMatch?.index ?? -1;
    if (s < 0) continue;
    const e = seg.indexOf("為此諸病", s);
    if (e < 0) continue;
    const body = seg.slice(s, e + 4).replace(/\s+/g, "");
    found.set(m.id, { name: m.name, body, at: from + s });
  }

  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  db.run("BEGIN TRANSACTION");
  db.run(`CREATE TABLE IF NOT EXISTS meridian_channel (
    meridian_id TEXT PRIMARY KEY, book TEXT NOT NULL, chapter TEXT, text TEXT NOT NULL)`);
  db.run("DELETE FROM meridian_channel");
  for (const [id, v] of found) {
    db.run("INSERT INTO meridian_channel (meridian_id, book, chapter, text) VALUES (?,?,?,?)", [id, BOOK, CHAPTER, v.body]);
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  if (found.size !== 12) problems.push(`只抽到 ${found.size}/12 经`);

  const merged = text.replace(/\s+/g, "");
  for (const [id, v] of found) {
    if (!/是動則[病為]/.test(v.body)) problems.push(`${id} 缺「是動則病/為」`);
    if (!v.body.includes("所生病")) problems.push(`${id} 缺「所生病」`);
    if (!merged.includes(v.body)) problems.push(`${id} 文本无法在原文逐字定位`);
    if (v.body.length < 40) problems.push(`${id} 文本过短（${v.body.length}）`);
  }

  for (const m of MERIDIAN_PATTERNS) {
    const v = found.get(m.id);
    console.log(`  ${m.id} ${m.name}：${v ? v.body.slice(0, 34) + "…" : "—— 未找到"}`);
  }

  if (problems.length) {
    console.error(`\n[经脉病候] 验收失败 ${problems.length} 项：`);
    for (const p of problems) console.error("  - " + p);
    process.exit(1);
  }
  const lens = [...found.values()].map((v) => v.body.length);
  console.log(`[经脉病候] 验收通过：12 经全部抽出（长度 ${Math.min(...lens)}–${Math.max(...lens)} 字），且逐字可回溯原文`);
}

main().catch((e) => { console.error(e); process.exit(1); });
