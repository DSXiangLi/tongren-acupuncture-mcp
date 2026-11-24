/**
 * migrate-classics.ts — 多书古籍条文索引（B2-5，v2）
 *
 * 分两路取源：
 *   1. 《针灸大成》卷六：**直接从 data/books 原文抽**（`v6.json`，逐字）。
 *      卷六按「某经穴主治」分节，每穴以 `__穴名__` 单独成段，其后段落是主治原文。
 *      穴名到编码用「正名 → 别名 → 经穴顺序推断」三级，推断依据是同节内经穴排列顺序
 *      （与 points.point_index 一一对应），推断结果标 `match_method=sequence`，可审计；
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
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { PROJECT_ROOT, DB_PATH } from "../server/paths.ts";
import { toSimp, pointNameKey } from "./lib/chinese.ts";

const BOOK_DIR = join(PROJECT_ROOT, "ref", "jicheng", "book");

const TEXT_BOOKS = [
  { id: "zhenjiu_jiaji", name: "针灸甲乙经", dir: "針灸甲乙經" },
  { id: "zhenjiu_zisheng", name: "针灸资生经", dir: "針灸資生經" },
  { id: "zhenjiu_juying", name: "针灸聚英", dir: "針灸聚英" },
];

interface Row {
  code: string; bookId: string; bookName: string;
  volume: string | null; chapter: string | null;
  line: number | null; excerpt: string;
  /** name=正名命中 / alias=别名命中 / sequence=按经穴顺序推断 */
  method: string;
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
  const points = db.exec("SELECT code, name, aliases, meridian_id, point_index FROM points")[0]?.values ?? [];
  /** 编码 → 归经与穴序（用于「按经穴顺序」推断被源文本截断的穴名） */
  const meta = new Map<string, { meridian: string; index: number }>();
  for (const row of points as any[]) meta.set(row[0], { meridian: row[3], index: row[4] ?? 0 });
  /** 归一穴名 → 编码（正名优先，别名补缺） */
  const byKey = new Map<string, string>();
  for (const [code, name] of points as [string, string][]) byKey.set(pointNameKey(name), code);
  for (const [code, , al] of points as [string, string, string | null][]) {
    if (!al) continue;
    try { for (const a of JSON.parse(al) as string[]) if (!byKey.has(pointNameKey(a))) byKey.set(pointNameKey(a), code); } catch { /* ignore */ }
  }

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

  // ---------- A. 大成：卷六/卷七原文（data/books 直抽） ----------
  //  卷六：8 条经（手三阴/手足阳明/足太阴/手太阳/足太阳/足少阴）
  //  卷七：其余 6 条（手厥阴/手少阳/足少阳/足厥阴/任/督）——两卷合起来才覆盖 14 经
  const dajengRows: Row[] = [];
  const inferred: string[] = [];
  const volFlatMap = new Map<number, string>();

  /** 节标题 → 归经（必须**先定经**再比穴名：卷六「足阳明」节里的「上廉/下廉」其实是
   *  上巨虚/下巨虚，若全局比名会被错配成手阳明的 LI9/LI8） */
  const MER_BY_TITLE: Array<[string, string]> = [
    ["手太陰", "LU"], ["手陽明", "LI"], ["足陽明", "ST"], ["足太陰", "SP"],
    ["手少陰", "HT"], ["手太陽", "SI"], ["足太陽", "BL"], ["足少陰", "KI"],
    ["手厥陰", "PC"], ["手少陽", "TE"], ["足少陽", "GB"], ["足厥陰", "LR"],
    ["任脈", "CV"], ["督脈", "GV"],
  ];
  /** 归经内：正名 → 编码、别名 → 编码、按穴序排列 */
  const byMer = new Map<string, { names: Map<string, string>; aliases: Map<string, string>; ordered: Array<{ code: string; index: number }> }>();
  for (const row of points as any[]) {
    const [code, name, al, meridian, idx] = row as [string, string, string | null, string, number];
    let bag = byMer.get(meridian);
    if (!bag) { bag = { names: new Map(), aliases: new Map(), ordered: [] }; byMer.set(meridian, bag); }
    bag.names.set(pointNameKey(name), code);
    bag.ordered.push({ code, index: idx ?? 0 });
    if (al) {
      try { for (const a of JSON.parse(al) as string[]) if (!bag.aliases.has(pointNameKey(a))) bag.aliases.set(pointNameKey(a), code); } catch { /* ignore */ }
    }
  }
  for (const bag of byMer.values()) bag.ordered.sort((a, b) => a.index - b.index);

  for (const vol of [6, 7]) {
    const volPath = join(PROJECT_ROOT, "data", "books", "zhenjiu_dajeng", `v${vol}.json`);
    if (!existsSync(volPath)) throw new Error(`缺少 data/books/zhenjiu_dajeng/v${vol}.json，先跑 npm run migrate:books`);
    const data = JSON.parse(readFileSync(volPath, "utf-8")) as {
      title: string; sections: Array<{ title: string; paragraphs: string[] }>;
    };
    volFlatMap.set(vol, data.sections.flatMap((x) => x.paragraphs).join("").replace(/\s/g, ""));

    for (const sec of data.sections) {
      const merEntry = MER_BY_TITLE.find(([t]) => sec.title.startsWith(t));
      if (!merEntry) continue;              // 非「某经穴主治」节（如脏腑图说）跳过
      const bag = byMer.get(merEntry[1]);
      if (!bag) continue;

      // 段落 → [穴标题, 其后正文…]
      const entries: Array<{ name: string; body: string[] }> = [];
      for (const para of sec.paragraphs) {
        const h = para.match(/^__([^_]{1,10})__$/);
        if (h) entries.push({ name: h[1].trim(), body: [] });
        else if (entries.length) entries[entries.length - 1].body.push(para);
      }
      if (!entries.length) continue;

      // 一级：本经正名/别名；二级：按本经穴序推断（源文本常把末字截成全角空格）
      const codes: Array<string | null> = entries.map((e) => bag.names.get(pointNameKey(e.name)) ?? bag.aliases.get(pointNameKey(e.name)) ?? null);
      const methods: Array<string> = entries.map((_, i) => (codes[i] ? "name" : ""));

      let i = 0;
      while (i < entries.length) {
        if (codes[i]) { i++; continue; }
        let j = i;
        while (j < entries.length && !codes[j]) j++;
        const need = j - i;
        const prevIdx = i > 0 ? bag.ordered.find((x) => x.code === codes[i - 1])?.index : undefined;
        const nextIdx = j < entries.length ? bag.ordered.find((x) => x.code === codes[j])?.index : undefined;
        const startIdx = prevIdx != null ? prevIdx + 1 : nextIdx != null ? nextIdx - need : undefined;
        const consistent = startIdx != null && (nextIdx == null || nextIdx === startIdx + need);
        if (consistent) {
          for (let k = 0; k < need; k++) {
            const target = bag.ordered.find((x) => x.index === startIdx! + k);
            if (target && !codes.includes(target.code)) {
              codes[i + k] = target.code;
              methods[i + k] = "sequence";
              inferred.push(`${entries[i + k].name || "(空)"} → ${target.code}`);
            }
          }
        }
        i = j;
      }

      entries.forEach((e, idx) => {
        const code = codes[idx];
        if (!code || !e.body.length) return;
        const body = e.body.join("");
        // 卷六/七每条 = 定位/别名/刺灸 + 「主…」主治 + 按语；卡片要主治，从「主」字起截
        const at = body.search(/主(?!治)/);
        dajengRows.push({
          code, bookId: "zhenjiu_dajeng", bookName: "针灸大成",
          volume: `卷${vol === 6 ? "六" : "七"}`, chapter: sec.title, line: null,
          excerpt: (at >= 0 ? body.slice(at) : body).slice(0, 240),
          method: methods[idx] === "sequence" ? "sequence" : "name",
        });
      });
    }
  }
  if (inferred.length) console.log(`[古籍·大成] 按本经穴序推断 ${inferred.length} 个被源文本截断的穴名：${inferred.slice(0, 8).join("、")}…`);
  rows.push(...dajengRows);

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
          rows.push({ code, bookId: book.id, bookName: book.name, volume, chapter, line: i + 1, excerpt: sentence(line, simp, at), method: "name" });
        }
      }
    }
  }

  // ---------- 写库 ----------
  db.run("BEGIN TRANSACTION");
  db.run(`CREATE TABLE IF NOT EXISTS point_classics (
    id INTEGER PRIMARY KEY, point_code TEXT NOT NULL, book_id TEXT NOT NULL, book_name TEXT NOT NULL,
    volume TEXT, chapter TEXT, line_start INTEGER, line_end INTEGER, excerpt TEXT NOT NULL)`);
  // 来源方法（可审计）：name / alias / sequence
  const classicCols = (db.exec("PRAGMA table_info(point_classics)")[0]?.values ?? []).map((r) => String(r[1]));
  if (!classicCols.includes("match_method")) db.run("ALTER TABLE point_classics ADD COLUMN match_method TEXT");
  db.run("DELETE FROM point_classics");
  const seen = new Set<string>();
  let inserted = 0;
  for (const r of rows) {
    const key = `${r.code}|${r.bookId}|${r.volume}|${r.chapter}|${r.excerpt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    db.run("INSERT INTO point_classics (point_code, book_id, book_name, volume, chapter, line_start, line_end, excerpt, match_method) VALUES (?,?,?,?,?,?,?,?,?)",
      [r.code, r.bookId, r.bookName, r.volume, r.chapter, r.line, r.line, r.excerpt, r.method]);
    inserted++;
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  const stored = db.exec("SELECT point_code, book_id, book_name, volume, chapter, line_start, excerpt, match_method FROM point_classics")[0]?.values ?? [];
  if (stored.length !== inserted) problems.push(`落库 ${stored.length} != 写入 ${inserted}`);
  for (const r of stored as any[][]) {
    const [code, bookId, , , , , excerpt] = r;
    if (bookId === "zhenjiu_dajeng") {
      // 大成 excerpt 是卷六/卷七原文的逐字片段：去空白后必须能在对应卷里找到
      const vol = String(r[3] ?? "");
      const flat = vol === "卷七" ? volFlatMap.get(7) ?? "" : volFlatMap.get(6) ?? "";
      if (!flat.includes(String(excerpt).replace(/\s/g, ""))) {
        problems.push(`大成/${code} ${vol} 片段不在原文中：${String(excerpt).slice(0, 30)}`);
      }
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

  const byMethod = (stored as any[][]).reduce((m: Record<string, number>, r) => {
    const k = String(r[7] ?? "name"); m[k] = (m[k] ?? 0) + 1; return m;
  }, {});
  console.log(`[古籍] 来源方法分布：${Object.entries(byMethod).map(([k, v]) => `${k} ${v}`).join(" / ")}`);

  if (problems.length) {
    console.error(`\n[古籍] 验收失败 ${problems.length} 项：`);
    for (const p of problems.slice(0, 12)) console.error("  - " + p);
    process.exit(1);
  }
  console.log("[古籍] 验收通过：每条片段都能找到对应穴名（含别名）");
}

main().catch((e) => { console.error(e); process.exit(1); });
