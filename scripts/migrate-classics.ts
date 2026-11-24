/**
 * migrate-classics.ts — 多书古籍条文索引（B2-5，v2）
 *
 * 分两路取源：
 *   1. 《针灸大成》卷六：已有逐条校勘过的锚点（wiki/points/*.md 的「古籍记载」段，
 *      带篇次与原文），直接解析比正则扫原文可靠；
 *   2. 《针灸甲乙经》《针灸资生经》《针灸聚英》：解析全文，按「穴条 / 主治句式」抽取，
 *      并做上下文过滤（穴位名里有一批与普通词同形：太阳、气穴、血…，纯字符串匹配假阳性极高）。
 *
 * 抽取规则（确定性，可复核）：
 *   A. 穴条：行首穴名 + （「，」/「在」/「（」/「二穴。」）+ 后 100 字内出现 在|刺|灸|主之|禁
 *   B. 主治：`X主之`，且 X 前是行首或句读
 *   C. 大成：wiki 锚点段落
 *
 * 写入：point_classics（excerpt 保留繁体原文）
 *
 * 事实性验收：每条 excerpt 必须包含该穴名或其别名（回读逐条校验）；每部书打印覆盖数。
 *
 * Usage: npx tsx scripts/migrate-classics.ts
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { PROJECT_ROOT, DB_PATH } from "../server/paths.ts";
import { toSimp, pointNameKey } from "./lib/chinese.ts";

const BOOK_DIR = join(PROJECT_ROOT, "ref", "jicheng", "book");
const WIKI_POINTS = join(PROJECT_ROOT, "wiki", "points");

const TEXT_BOOKS = [
  { id: "zhenjiu_jiaji", name: "针灸甲乙经", dir: "針灸甲乙經" },
  { id: "zhenjiu_zisheng", name: "针灸资生经", dir: "針灸資生經" },
  { id: "zhenjiu_juying", name: "针灸聚英", dir: "針灸聚英" },
];

interface Row {
  code: string; bookId: string; bookName: string;
  volume: string | null; chapter: string | null;
  line: number | null; excerpt: string;
}

function acceptText(line: string, at: number, word: string): boolean {
  const before = line.slice(0, at);
  const after = line.slice(at + word.length);
  if (/^主之/.test(after)) {
    const head = before.trim();
    if (head === "" || /[，、；。：]$/.test(head)) return true;
  }
  if (before.trim() !== "") return false;
  if (!/^(，|在|（|\(|[一二三四五六七八九十]?穴[。，])/.test(after)) return false;
  // 「（一名X）」是明确的穴条开头，不必再等定位字样
  if (/^（一名/.test(after)) return true;
  return /在|刺|灸|主之|禁/.test(line.slice(at, at + 160));
}

function sentence(line: string, simp: string, at: number): string {
  const lb = Math.max(simp.lastIndexOf("。", at), simp.lastIndexOf("；", at));
  const start = lb >= 0 ? lb + 1 : 0;
  const r1 = simp.indexOf("。", at), r2 = simp.indexOf("；", at);
  const end = Math.min(r1 >= 0 ? r1 + 1 : simp.length, r2 >= 0 ? r2 + 1 : simp.length);
  const sameLength = Math.abs(simp.length - line.length) <= Math.max(2, line.length * 0.02);
  return (sameLength ? line.slice(start, end) : line).trim().slice(0, 240);
}

async function main(): Promise<void> {
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  const points = db.exec("SELECT code, name, aliases FROM points")[0]?.values ?? [];

  const variants = new Map<string, string[]>();
  const surface = new Map<string, string>();
  // 两遍建表：正名先占 key，别名只补空缺。
  // 否则「迎香（一名衝陽）」会抢走 ST42 冲阳的正名，导致冲阳条文挂到迎香名下。
  for (const [code, name, al] of points as [string, string, string | null][]) {
    const list = [name];
    if (al) { try { for (const a of JSON.parse(al) as string[]) list.push(a); } catch { /* ignore */ } }
    variants.set(code, list);
    if (!surface.has(name)) surface.set(name, code);
  }
  for (const [code, , al] of points as [string, string, string | null][]) {
    if (!al) continue;
    try { for (const a of JSON.parse(al) as string[]) if (!surface.has(a)) surface.set(a, code); } catch { /* ignore */ }
  }
  const words = [...surface.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");

  const rows: Row[] = [];
  const wikiBlocks = new Map<string, string>();   // code → 「古籍记载」段原文（验收大成 excerpt 用）

  // ---------- A. 大成：wiki 锚点 ----------
  for (const f of readdirSync(WIKI_POINTS).filter((x) => x.endsWith(".md"))) {
    const code = f.match(/^([A-Z0-9+\-]+)-/)?.[1];
    if (!code) continue;
    const md = readFileSync(join(WIKI_POINTS, f), "utf-8").replace(/\r\n/g, "\n");
    const block = md.split("## 古籍记载")[1];
    if (!block || block.includes("待古籍编译填充")) continue;
    wikiBlocks.set(code, block);
    const lines = block.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const h = lines[i].match(/^###\s*《([^》]+)》\s*(.+)$/);
      if (!h) continue;
      const quote = lines.slice(i + 1).find((l) => l.startsWith(">"))?.replace(/^>\s?/, "").trim();
      if (!quote) continue;
      // wiki 标题里出现过「卷六·卷六·十四」这种重复前缀，展示层收敛成「卷六·十四」
      const chapter = h[2].trim().replace(/^卷([一二三四五六七八九十]+)[·.]卷\1[·.]/, "卷$1·");
      rows.push({
        code, bookId: "zhenjiu_dajeng", bookName: "针灸大成",
        volume: "卷六", chapter, line: null, excerpt: quote,
      });
    }
  }

  // ---------- B. 全文三书 ----------
  for (const book of TEXT_BOOKS) {
    const dir = join(BOOK_DIR, book.dir);
    let files: string[] = [];
    try { files = readdirSync(dir).filter((f) => /^\d+\.txt$/.test(f)).sort((a, b) => Number(a.split(".")[0]) - Number(b.split(".")[0])); } catch { continue; }
    for (const f of files) {
      const raw = readFileSync(join(dir, f), "utf-8");
      const lines = raw.split("\n");
      const simpLines = toSimp(raw).split("\n");
      let volume: string | null = null;
      let chapter: string | null = null;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith("======")) { volume = line.replace(/=/g, "").trim(); chapter = null; continue; }
        if (line.startsWith("=====")) { chapter = line.replace(/=/g, "").trim(); continue; }
        if (!line.trim() || line.startsWith("<")) continue;
        const simp = simpLines[i] ?? toSimp(line);
        pattern.lastIndex = 0;
        if (!pattern.test(simp)) continue;
        pattern.lastIndex = 0;
        const hits = new Map<string, number>();
        let m: RegExpExecArray | null;
        while ((m = pattern.exec(simp))) {
          const code = surface.get(m[0]);
          if (code && acceptText(simp, m.index, m[0])) hits.set(code, m.index);
          if (m.index === pattern.lastIndex) pattern.lastIndex++;
        }
        if (!hits.size) continue;
        for (const [code, at] of hits) {
          rows.push({ code, bookId: book.id, bookName: book.name, volume, chapter, line: i + 1, excerpt: sentence(line, simp, at) });
        }
      }
    }
  }

  // ---------- 写库 ----------
  db.run("BEGIN TRANSACTION");
  db.run(`CREATE TABLE IF NOT EXISTS point_classics (
    id INTEGER PRIMARY KEY, point_code TEXT NOT NULL, book_id TEXT NOT NULL, book_name TEXT NOT NULL,
    volume TEXT, chapter TEXT, line_start INTEGER, line_end INTEGER, excerpt TEXT NOT NULL)`);
  db.run("DELETE FROM point_classics");
  const seen = new Set<string>();
  let inserted = 0;
  for (const r of rows) {
    const key = `${r.code}|${r.bookId}|${r.volume}|${r.chapter}|${r.excerpt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    db.run("INSERT INTO point_classics (point_code, book_id, book_name, volume, chapter, line_start, line_end, excerpt) VALUES (?,?,?,?,?,?,?,?)",
      [r.code, r.bookId, r.bookName, r.volume, r.chapter, r.line, r.line, r.excerpt]);
    inserted++;
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  const stored = db.exec("SELECT point_code, book_id, book_name, volume, chapter, line_start, excerpt FROM point_classics")[0]?.values ?? [];
  if (stored.length !== inserted) problems.push(`落库 ${stored.length} != 写入 ${inserted}`);
  for (const r of stored as any[][]) {
    const [code, bookId, , , , , excerpt] = r;
    if (bookId === "zhenjiu_dajeng") {
      // 大成的 excerpt 是「### 穴名（篇次）」标题下的主治原文，穴名在标题里
      if (!wikiBlocks.get(code)?.includes(String(excerpt))) problems.push(`大成/${code} 片段不在该穴原文块中：${String(excerpt).slice(0, 30)}`);
      continue;
    }
    const keys = (variants.get(code) ?? []).map((n) => pointNameKey(n)).filter(Boolean);
    const textKey = pointNameKey(toSimp(String(excerpt)));
    if (!keys.some((k) => textKey.includes(k))) problems.push(`${bookId}/${code} 片段不含该穴名：${String(excerpt).slice(0, 36)}`);
  }

  const books = [{ id: "zhenjiu_dajeng", name: "针灸大成" }, ...TEXT_BOOKS];
  for (const b of books) {
    const ofBook = stored.filter((r: any) => r[1] === b.id);
    const covered = new Set(ofBook.map((r: any) => r[0]));
    console.log(`[古籍·${b.name}] ${ofBook.length} 条，覆盖 ${covered.size}/420 穴`);
    for (const r of ofBook.slice(0, 2) as any[]) {
      console.log(`    ${r[0]} ${r[3] ?? ""}${r[4] ?? ""}${r[5] ? " L" + r[5] : ""}：${String(r[6]).slice(0, 40)}…`);
    }
  }

  if (problems.length) {
    console.error(`\n[古籍] 验收失败 ${problems.length} 项：`);
    for (const p of problems.slice(0, 12)) console.error("  - " + p);
    process.exit(1);
  }
  console.log("[古籍] 验收通过：每条片段都能找到对应穴名（含别名）");
}

main().catch((e) => { console.error(e); process.exit(1); });
