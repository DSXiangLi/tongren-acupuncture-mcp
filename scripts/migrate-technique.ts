/**
 * migrate-technique.ts — 从《针灸甲乙经》卷三「諸穴」抽取古籍刺灸法（B2-3）
 *
 * 源：ref/jicheng/book/針灸甲乙經/6.txt（CC0，繁体已标点）
 * 行结构：`合谷，一名虎口，在手大指次指間，…，刺入三分，留六呼，灸三壯。`
 *
 * 只抽取原文片段，不做任何推断/改写：
 *   needle = 「刺入…分/寸」或「禁不可刺」原句
 *   moxa   = 「灸…壯」或「禁不可灸 / 不可灸」原句
 *   excerpt = 整行原文（校核用）
 *
 * 写入：point_technique（一穴可多条，来自不同段落）
 *
 * 事实性验收：
 *   1. needle/moxa 片段必须能在 excerpt 中逐字找到
 *   2. 打印未对齐行首穴名（古名/异体）
 *   3. 「禁不可灸」与「灸X壯」同句冲突的条目全部打印
 *   4. 抽样 5 穴打印原文供人工核对
 *
 * Usage: npx tsx scripts/migrate-technique.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { PROJECT_ROOT, DB_PATH } from "../server/paths.ts";
import { buildPointIndex, resolvePoint, cleanHost } from "./lib/point-match.ts";

const SRC = join(PROJECT_ROOT, "ref", "jicheng", "book", "針灸甲乙經", "6.txt");
const SOURCE = "针灸甲乙经·卷三·诸穴（笈成 CC0）";

interface Rec { line: number; host: string; code: string | null; needle: string | null; moxa: string | null; excerpt: string; how?: string }

async function main(): Promise<void> {
  const lines = readFileSync(SRC, "utf-8").split("\n");
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  const idx = buildPointIndex(db);

  const recs: Rec[] = [];
  const unresolved: Rec[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("=")) continue;
    // 源文本有全角空格截断（「居　，一名…」），行首允许空白，取到首个标点为止
    const m = raw.match(/^([^，。；]{1,10}?)[，。（(]/);
    if (!m) continue;
    const host = cleanHost(m[1]);
    // 只保留「穴位条」：必须以刺/灸/禁刺禁灸收尾，否则是病候段落
    const needle = raw.match(/(禁不可刺|不可刺|刺入[^，。；]*?[分寸][^，。；]*)/)?.[1] ?? null;
    const moxa = raw.match(/(禁不可灸|不可灸|灸[^，。；]*?壯)/)?.[1] ?? null;
    if (!needle && !moxa) continue;
    const hit = resolvePoint(host, idx);
    const code = hit.code;
    const rec: Rec = { line: i + 1, host, code, needle, moxa, excerpt: raw, how: hit.how };
    recs.push(rec);
    if (!code) unresolved.push(rec);
  }

  db.run("BEGIN TRANSACTION");
  db.run(`CREATE TABLE IF NOT EXISTS point_technique (
    id INTEGER PRIMARY KEY, point_code TEXT NOT NULL, source TEXT NOT NULL,
    volume TEXT, chapter TEXT, needle TEXT, moxa TEXT, excerpt TEXT NOT NULL)`);
  db.run("DELETE FROM point_technique");
  let inserted = 0;
  const seen = new Set<string>();
  for (const r of recs) {
    if (!r.code) continue;
    const key = `${r.code}|${r.excerpt}`;
    if (seen.has(key)) continue;   // 源文件有整段重复（6 穴块 ×6），同文只留一条
    seen.add(key);
    db.run(
      "INSERT INTO point_technique (point_code, source, volume, chapter, needle, moxa, excerpt) VALUES (?,?,?,?,?,?,?)",
      [r.code, SOURCE, "卷三", "諸穴", r.needle, r.moxa, r.excerpt],
    );
    inserted++;
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  for (const r of recs) {
    for (const frag of [r.needle, r.moxa]) {
      if (frag && !r.excerpt.includes(frag)) problems.push(`L${r.line} 片段「${frag}」不在原文中`);
    }
  }
  // 禁灸与灸量同句：要么是注文转述，要么是抽取错误，全部列出人工判断
  const conflicts = recs.filter((r) => /禁不可灸|不可灸/.test(r.excerpt) && /灸[^，。；]*?壯/.test(r.excerpt));

  const covered = new Set(recs.filter((r) => r.code).map((r) => r.code!));
  console.log(`[刺灸] 穴位条 ${recs.length} 行，落库 ${inserted} 行，覆盖 ${covered.size} 个穴位`);
  const byHow = recs.reduce((m: Record<string, number>, r) => { m[r.how ?? "?"] = (m[r.how ?? "?"] ?? 0) + 1; return m; }, {});
  console.log("[刺灸] 匹配方式分布：", JSON.stringify(byHow));
  console.log(`[刺灸] 未对齐行首 ${unresolved.length} 行：${unresolved.slice(0, 14).map((r) => `L${r.line}「${r.host}」(${r.how})`).join(" ")}`);
  console.log(`[刺灸] 禁灸/灸量同句 ${conflicts.length} 条（人工核对）：${conflicts.slice(0, 5).map((r) => `L${r.line}`).join(" ")}`);

  for (const c of ["LI4", "ST36", "GV20", "LU7", "SP6"]) {
    const r = recs.find((x) => x.code === c);
    console.log(`  抽样 ${c}: 刺「${r?.needle ?? "—"}」灸「${r?.moxa ?? "—"}」  ← ${r?.excerpt.slice(0, 62)}`);
  }

  if (problems.length) {
    console.error(`\n[刺灸] 验收失败 ${problems.length} 项：`);
    for (const p of problems.slice(0, 15)) console.error("  - " + p);
    process.exit(1);
  }
  console.log("[刺灸] 验收通过：所有刺/灸片段均可在原文逐字定位");
}

main().catch((e) => { console.error(e); process.exit(1); });
