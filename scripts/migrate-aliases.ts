/**
 * migrate-aliases.ts — 从《针灸甲乙经》卷三「諸穴」抽取穴位别名（B2-2）
 *
 * 源：ref/jicheng/book/針灸甲乙經/6.txt（CC0，繁体已标点）
 * 结构：`百會，一名三陽五會，在前頂後一寸五分…`（一行一穴，可含多个「一名X」）
 *
 * 只做「抽取 + 归一到国标穴名」，不做任何改写：
 *   1. 先剥掉括号内的注文（注文里会出现别的穴的别名，例如齦交行内注提到地倉「一名會維」）
 *   2. 行首穴名用 scripts/lib/chinese.ts 的 pointNameKey 对齐 points 表
 *   3. 其余「一名X」全部收下（一行多别名时都保留）
 *
 * 写入：points.aliases（JSON 数组，简体）
 *
 * 事实性验收：
 *   - 每条别名必须能在源行中原样找到（还原繁体比对，防止截断/错位）
 *   - 未对齐的行首穴名全部打印，人工判断是"异体/古名"还是"段落噪声"
 *   - 打印 5 条抽样（源行 → 别名）供人工核对
 *
 * Usage: npx tsx scripts/migrate-aliases.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { PROJECT_ROOT, DB_PATH } from "../server/paths.ts";
import { toSimp, pointNameKey } from "./lib/chinese.ts";

const SRC = join(PROJECT_ROOT, "ref", "jicheng", "book", "針灸甲乙經", "6.txt");

interface Row { line: number; host: string; hostKey: string; code: string | null; aliases: string[] }

async function main(): Promise<void> {
  const text = readFileSync(SRC, "utf-8");
  const lines = text.split("\n");

  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  const points = db.exec("SELECT code, name FROM points")[0]?.values ?? [];
  const byKey = new Map<string, string>();
  for (const [code, name] of points as [string, string][]) byKey.set(pointNameKey(name), code);

  const rows: Row[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.includes("一名")) continue;
    // 1) 行首穴名与「一名X」都从原始行取。
    //    注意：不能先删括号——「一名顳（音熱）（音儒）」这种读音注夹在别名中间，
    //    删括号会把别名切碎；正确做法是先取整段，再逐条清掉读音注。
    const m = raw.match(/^\s*([^，。；\s]{1,6})，/);
    if (!m) continue;
    const host = m[1];
    const tail = raw.slice(raw.indexOf("，") + 1);
    const aliases = [...tail.matchAll(/一名([^，。；]+)/g)]
      .map((x) => x[1].replace(/（[^）]*）/g, "").replace(/\([^)]*\)/g, "").replace(/[\s\u3000]/g, "").trim())
      .filter((a) => a.length >= 2);   // 单字基本是源文本截断（如「顳」缺「顬」），不入库
    if (!aliases.length) continue;
    const hostKey = pointNameKey(host);
    let code = byKey.get(hostKey) ?? null;
    let finalAliases = aliases;
    if (!code) {
      // 行首是古名（如「腹屈」），但它的「一名」恰好是现代标准名（腹結）→ 反向定位
      const canonical = aliases.find((a) => byKey.has(pointNameKey(a)));
      if (canonical) {
        code = byKey.get(pointNameKey(canonical))!;
        finalAliases = aliases.filter((a) => a !== canonical);
        // 古名本身也该收为该穴的别名
        finalAliases.unshift(host);
      }
    }
    rows.push({ line: i + 1, host, hostKey, code, aliases: finalAliases });
  }

  // 古籍异体/异写：原文用的字形与国标正名不同（鬲/膈、附/跗、裡/里），
  // 收为别名而非改原文。每条都必须能在对应书卷原文里逐字找到，见下面的验收。
  const VARIANT_ALIASES: Array<{ code: string; alias: string; book: string; vol: number; note: string }> = [
    { code: "BL17", alias: "鬲俞", book: "zhenjiu_dajeng", vol: 6, note: "《大成》卷六作「鬲俞」" },
    { code: "BL59", alias: "附阳", book: "zhenjiu_dajeng", vol: 6, note: "《大成》卷六作「附陽」" },
    { code: "LI13", alias: "五里", book: "zhenjiu_dajeng", vol: 6, note: "《大成》卷六作「五裡」" },
    { code: "GB22", alias: "渊液", book: "zhenjiu_dajeng", vol: 7, note: "《大成》卷七作「淵液」（液/腋 异写）" },
    { code: "GV3", alias: "阳关", book: "zhenjiu_dajeng", vol: 7, note: "《大成》卷七作「陽關」（省称，与膝阳关同名）" },
    { code: "GB33", alias: "阳关", book: "zhenjiu_dajeng", vol: 7, note: "《大成》卷七作「陽關」（省称，与腰阳关同名）" },
    { code: "BL66", alias: "通谷", book: "zhenjiu_dajeng", vol: 6, note: "《大成》卷六作「通谷」（省称，与腹通谷同名）" },
    { code: "KI20", alias: "通谷", book: "zhenjiu_dajeng", vol: 6, note: "《大成》卷六作「通谷」（省称，与足通谷同名）" },
  ];

  // 2) 写回 points.aliases（同一穴多条合并）
  const perPoint = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.code) continue;
    const list = perPoint.get(r.code) ?? [];
    for (const a of r.aliases) {
      const s = toSimp(a);
      if (s && !list.includes(s)) list.push(s);
    }
    perPoint.set(r.code, list);
  }
  for (const v of VARIANT_ALIASES) {
    const list = perPoint.get(v.code) ?? [];
    if (!list.includes(v.alias)) list.push(v.alias);
    perPoint.set(v.code, list);
  }
  db.run("BEGIN TRANSACTION");
  db.run("UPDATE points SET aliases = NULL");
  for (const [code, list] of perPoint) {
    db.run("UPDATE points SET aliases = ? WHERE code = ?", [JSON.stringify(list), code]);
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  const unresolved = rows.filter((r) => !r.code);

  // 2a) 每个别名必须能在原始行（剥括号前）里原样找到
  for (const r of rows) {
    const raw = lines[r.line - 1];
    for (const a of r.aliases) if (!raw.includes(a)) problems.push(`L${r.line} 别名「${a}」在原文找不到`);
  }
  // 2b) 回读数据库，确认落盘内容与抽取结果一致
  for (const [code, list] of perPoint) {
    const got = db.exec("SELECT aliases FROM points WHERE code = ?", [code])[0]?.values?.[0]?.[0] as string;
    if (got !== JSON.stringify(list)) problems.push(`${code} 落盘不一致`);
  }

  console.log(`[别名] 命中行 ${rows.length}，抽出别名 ${rows.reduce((n, r) => n + r.aliases.length, 0)} 条，落到 ${perPoint.size} 个穴位`);
  console.log(`[别名] 行首穴名未能对齐 ${unresolved.length} 行：`);
  for (const u of unresolved.slice(0, 20)) console.log(`   L${u.line} 「${u.host}」→「${u.hostKey}」 别名=${u.aliases.join("/")}`);

  for (const s of ["GV20", "BL7", "GB19", "GV16", "BL10"]) {
    const r = rows.find((x) => x.code === s);
    if (r) console.log(`  抽样 ${s}: L${r.line} ${r.host} → ${r.aliases.join("、")}  |  ${lines[r.line - 1].slice(0, 60)}`);
  }

  if (problems.length) {
    console.error(`\n[别名] 验收失败 ${problems.length} 项：`);
    for (const p of problems.slice(0, 15)) console.error("  - " + p);
    process.exit(1);
  }
  // 2c) 异体别名必须在声明的书卷原文里逐字存在（繁简归一后比对）
  for (const v of VARIANT_ALIASES) {
    const fp = join(PROJECT_ROOT, "data", "books", v.book, `v${v.vol}.json`);
    const raw = toSimp(JSON.parse(readFileSync(fp, "utf-8")).sections.flatMap((s: any) => s.paragraphs).join(""));
    if (!raw.replace(/\s+/g, "").includes(v.alias)) problems.push(`${v.code} 异体别名「${v.alias}」在 ${v.book} 卷${v.vol} 找不到（${v.note}）`);
  }
  if (problems.length) {
    console.error(`\n[别名] 验收失败 ${problems.length} 项：`);
    for (const p of problems.slice(0, 15)) console.error("  - " + p);
    process.exit(1);
  }
  console.log("[别名] 验收通过：全部别名可在原文原样定位，落盘一致");
}

main().catch((e) => { console.error(e); process.exit(1); });
