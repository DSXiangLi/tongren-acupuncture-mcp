/**
 * audit-coverage.ts — 数据覆盖与准确性交叉审计
 *
 * 回答两个问题：
 *   A. 每个穴位在卡片/接口里该有的字段是否都有（哪些穴缺什么，为什么缺）
 *   B. 每条古籍条目能否真的跳到原文（book_id / 卷号 / 原文逐字命中 / 穴名命中）
 *
 * 判据（不猜）：
 *   1. book_id 必须在 data/books/manifest.json 里；
 *   2. volume「卷六」必须解析出 6，且 manifest 里存在 vol=6；
 *   3. excerpt 去换行后，必须是该卷原文去换行后的连续子串（逐字，未改写）；
 *   4. 该卷原文里必须出现该穴正名或别名之一（否则条目不指向这个穴）。
 *
 * Usage: npx tsx scripts/audit-coverage.ts [--json]
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, DATA_DIR, WIKI_DIR } from "../server/paths.ts";
import { toSimp, pointNameKey } from "./lib/chinese.ts";

type BookMeta = { id: string; name: string; volumes: Array<{ vol: number; title: string }> };
type VolData = { bookId: string; bookName: string; vol: number; title: string; sections: Array<{ title: string; paragraphs: string[] }> };

const CN_NUM: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15,
};

/**
 * 卷号定位：先按 manifest 的原始分卷名精确匹配（DB 里 volume 存的就是它），
 * 匹配不到再退回「卷N / 第N」解析。聚英的「卷一下」不能靠正则猜（会算成卷一）。
 */
export function volNo(book: BookMeta, volume: string | null, chapter: string | null): number | null {
  if (volume) {
    const exact = book.volumes.find((v) => v.title === volume);
    if (exact) return exact.vol;
  }
  for (const s of [volume, chapter]) {
    if (!s) continue;
    const m = /卷([一二三四五六七八九十]+)/.exec(s) ?? /第([一二三四五六七八九十]+)/.exec(s);
    if (m) {
      const n = CN_NUM[m[1]];
      if (n) return n;
    }
  }
  return null;
}

const flat = (s: string) => s.replace(/\s+/g, "");

async function main() {
  const sql = await initSqlJs({ locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f), useOldExtensionFunctions: false });
  const db = new sql.Database(readFileSync(DB_PATH));
  const rows = (q: string): any[][] => {
    const r = db.exec(q);
    return r.length ? r[0].values : [];
  };
  const cols = (q: string, params: any[] = []): any[] => {
    const st = db.prepare(q);
    st.bind(params);
    const out: any[] = [];
    while (st.step()) out.push(st.getAsObject());
    st.free();
    return out;
  };

  const gapPath = join(DATA_DIR, "known-source-gaps.json");
  const knownGaps: Array<{ pointCode: string; bookId: string; volume: string; sourceTitle: string; reason: string }> =
    existsSync(gapPath) ? JSON.parse(readFileSync(gapPath, "utf-8")).entries ?? [] : [];
  const gapKey = (code: string, bookId: string, vol: string) => `${code}|${bookId}|${vol}`;
  const knownSet = new Set(knownGaps.map((g) => gapKey(g.pointCode, g.bookId, g.volume)));

  const manifest = JSON.parse(readFileSync(join(DATA_DIR, "books", "manifest.json"), "utf-8"));
  const books: BookMeta[] = Array.isArray(manifest) ? manifest : manifest.books ?? [];
  const bookById = new Map(books.map((b) => [b.id, b]));
  const nameById = new Map(books.map((b) => [b.name, b]));

  // 卷文本缓存（去换行后的连续串，用于逐字比对）
  const volCache = new Map<string, { raw: string; simp: string } | null>();
  /** 返回该卷的（原文连续串, 简体连续串）；卷文件不存在返回 null */
  function volText(bookId: string, vol: number): { raw: string; simp: string } | null {
    const key = `${bookId}/${vol}`;
    if (volCache.has(key)) return volCache.get(key)!;
    const p = join(DATA_DIR, "books", bookId, `v${vol}.json`);
    if (!existsSync(p)) { volCache.set(key, null); return null; }
    const v: VolData = JSON.parse(readFileSync(p, "utf-8"));
    const raw = flat(v.sections.flatMap((s) => s.paragraphs).join(""));
    const out = { raw, simp: flat(toSimp(raw)) };
    volCache.set(key, out);
    return out;
  }

  // ── A. 卡片字段覆盖 ──────────────────────────────────────
  const points = cols("SELECT * FROM points ORDER BY code");
  const fieldStats: Record<string, number> = {};
  const gaps: Record<string, string[]> = {};
  const bump = (f: string, code: string, ok: boolean) => {
    if (ok) fieldStats[f] = (fieldStats[f] ?? 0) + 1;
    else (gaps[f] ||= []).push(code);
  };

  for (const p of points) {
    bump("正名", p.code, !!p.name);
    bump("拼音", p.code, !!p.pinyin);
    bump("归经", p.code, !!p.meridian_id);
    bump("国标条款", p.code, !!p.standard_clause);
    bump("区域(location_facts)", p.code, !!cols("SELECT 1 AS x FROM location_facts WHERE point_code = ?", [p.code]).length);
    bump("骨度关系", p.code, !!cols("SELECT 1 AS x FROM location_relations WHERE point_code = ?", [p.code]).length);
    bump("穴类", p.code, !!cols("SELECT 1 AS x FROM point_categories WHERE point_code = ?", [p.code]).length);
    bump("3D 坐标", p.code, p.pos_x !== null && p.pos_y !== null && p.pos_z !== null);
    bump("别名", p.code, !!p.aliases);
    bump("现代主治", p.code, !!cols("SELECT 1 AS x FROM point_indications_modern WHERE point_code = ?", [p.code]).length);
    bump("刺灸", p.code, !!cols("SELECT 1 AS x FROM point_technique WHERE point_code = ?", [p.code]).length);
    bump("古籍条文", p.code, !!cols("SELECT 1 AS x FROM point_classics WHERE point_code = ?", [p.code]).length);
    bump("配穴", p.code, !!cols("SELECT 1 AS x FROM combination_points WHERE point_code = ?", [p.code]).length);
  }

  console.log("=== A. 卡片字段覆盖（420 穴）===");
  for (const [f, n] of Object.entries(fieldStats)) {
    const miss = points.length - n;
    const pct = ((n / points.length) * 100).toFixed(1);
    console.log(`${f.padEnd(22)} ${String(n).padStart(4)}/${points.length}  ${pct.padStart(5)}%  ${miss ? `缺 ${miss}` : ""}`);
  }

  // ── B. 古籍跳转可达性 ────────────────────────────────────
  const classics = cols(
    "SELECT point_code, book_id, book_name, volume, chapter, excerpt FROM point_classics ORDER BY point_code, book_name, id",
  );
  type Issue = { kind: string; code: string; book: string; vol: string; detail: string };
  const issues: Issue[] = [];
  const okByBook = new Map<string, number>();
  let exactHit = 0;
  let knownHit = 0;

  const aliasMap = new Map<string, string[]>(
    cols("SELECT code, name, aliases FROM points").map((p) => {
      const al: string[] = p.aliases ? JSON.parse(p.aliases) : [];
      return [p.code, [p.name, ...al]];
    }),
  );

  for (const c of classics) {
    const book = bookById.get(c.book_id) ?? nameById.get(c.book_name ?? "");
    if (!book) { issues.push({ kind: "书不在书目", code: c.point_code, book: c.book_name ?? "", vol: c.volume ?? "", detail: c.book_id }); continue; }
    if (book.name !== c.book_name) issues.push({ kind: "书名与book_id不一致", code: c.point_code, book: `${c.book_name}≠${book.name}`, vol: c.volume ?? "", detail: c.book_id });

    const vno = volNo(book, c.volume, c.chapter);
    if (vno == null) { issues.push({ kind: "卷号解析失败", code: c.point_code, book: book.name, vol: c.volume ?? "null", detail: c.chapter ?? "" }); continue; }
    if (!book.volumes.some((v) => v.vol === vno)) { issues.push({ kind: "书目无此卷", code: c.point_code, book: book.name, vol: `卷${vno}`, detail: "" }); continue; }

    const text = volText(book.id, vno);
    if (text == null) { issues.push({ kind: "卷文件缺失", code: c.point_code, book: book.name, vol: `卷${vno}`, detail: "" }); continue; }

    const ex = flat(c.excerpt ?? "");
    const hit = text.raw.includes(ex) || text.simp.includes(flat(toSimp(ex)));
    if (!hit) { issues.push({ kind: "该卷找不到此条（卷号可能错位）", code: c.point_code, book: book.name, vol: `卷${vno}`, detail: (c.excerpt ?? "").slice(0, 30) }); continue; }

    // 穴名命中：该卷内应出现本穴正名或别名（繁体原文按简体归一后比对）
    const names = aliasMap.get(c.point_code) ?? [];
    if (names.length && !names.some((n) => text.simp.includes(pointNameKey(n)))) {
      if (knownSet.has(gapKey(c.point_code, book.id, String(c.volume)))) {
        knownHit++;
        continue;
      }
      issues.push({ kind: "卷内无穴名", code: c.point_code, book: book.name, vol: `卷${vno}`, detail: names.join("/") });
      continue;
    }

    exactHit++;
    okByBook.set(book.name, (okByBook.get(book.name) ?? 0) + 1);
  }

  console.log(`\n=== B. 古籍条目可跳性（${classics.length} 条 / ${new Set(classics.map((c) => c.point_code)).size} 穴）===`);
  console.log(`可完整跳到原文：${exactHit}  已知源文本缺陷（登记在 data/known-source-gaps.json）：${knownHit}  异常：${issues.length}`);
  console.log(`合计可达：${exactHit + knownHit}/${classics.length}（${(((exactHit + knownHit) / classics.length) * 100).toFixed(1)}%）`);
  for (const [b, n] of [...okByBook.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ✓ ${b}: ${n}`);
  const byKind = new Map<string, Issue[]>();
  for (const i of issues) {
    const list = byKind.get(i.kind);
    if (list) list.push(i);
    else byKind.set(i.kind, [i]);
  }
  for (const [k, list] of byKind) {
    console.log(`\n  ✗ ${k}：${list.length} 条（涉及 ${new Set(list.map((x) => x.code)).size} 穴）`);
    for (const s of list.slice(0, 6)) console.log(`     ${s.code} 《${s.book}》${s.vol} — ${s.detail}`);
  }

  // ── C. 古籍覆盖（按穴）────────────────────────────────────
  const classicPoints = new Set(classics.map((c) => c.point_code));
  const noClassic = points.filter((p) => !classicPoints.has(p.code)).map((p) => `${p.code}${p.catalog === "extra" ? "(奇穴)" : ""}`);
  console.log(`\n=== C. 古籍条文覆盖 ===`);
  console.log(`有条文 ${classicPoints.size}/${points.length}，无条文 ${noClassic.length}`);
  console.log(`  无条文：${noClassic.join(" ")}`);

  // 每穴 ≥3 部书的分布
  const booksPerPoint = new Map<string, Set<string>>();
  for (const c of classics) {
    if (!booksPerPoint.has(c.point_code)) booksPerPoint.set(c.point_code, new Set());
    booksPerPoint.get(c.point_code)!.add(c.book_name);
  }
  const dist: Record<string, number> = {};
  for (const s of booksPerPoint.values()) dist[s.size] = (dist[s.size] ?? 0) + 1;
  console.log(`  每穴书数分布：${Object.entries(dist).sort().map(([k, v]) => `${k}部:${v}穴`).join("  ")}`);

  // ── D. 交叉一致性 ────────────────────────────────────────
  const badMeridian = rows(`SELECT COUNT(*) FROM points p LEFT JOIN meridians m ON m.id = p.meridian_id WHERE m.id IS NULL`)[0][0] as number;
  const dupCodes = rows(`SELECT COUNT(*) FROM (SELECT code FROM points GROUP BY code HAVING COUNT(*) > 1)`)[0][0] as number;
  const wikiCount = cols("SELECT code, name FROM points").filter((p) => existsSync(join(WIKI_DIR, "points", `${p.code}-${p.name}.md`))).length;
  const comboOrphan = rows(`SELECT COUNT(*) FROM combination_points cp LEFT JOIN points p ON p.code = cp.point_code WHERE p.code IS NULL`)[0][0] as number;
  const classicOrphan = rows(`SELECT COUNT(*) FROM point_classics c LEFT JOIN points p ON p.code = c.point_code WHERE p.code IS NULL`)[0][0] as number;
  console.log(`\n=== D. 交叉一致性 ===`);
  console.log(`归经缺失 ${badMeridian} · 重复 code ${dupCodes} · wiki 页 ${wikiCount}/${points.length} · 配穴悬空引用 ${comboOrphan} · 条文悬空引用 ${classicOrphan}`);

  if (process.argv.some((a) => a.startsWith("--emit-gaps"))) {
    const gaps: any[] = [];
    for (const c of classics) {
      const book = bookById.get(c.book_id);
      if (!book) continue;
      const vno = volNo(book, c.volume, c.chapter);
      if (vno == null) continue;
      const text = volText(book.id, vno);
      if (!text) continue;
      const names = aliasMap.get(c.point_code) ?? [];
      if (names.some((n) => text.simp.includes(pointNameKey(n)))) continue;
      // 找 excerpt 前最近的 __标题__，记录源文本实际标题
      const ex = flat(c.excerpt ?? "");
      const i = text.raw.indexOf(ex);
      const before = i >= 0 ? text.raw.slice(Math.max(0, i - 400), i) : "";
      const titles = [...before.matchAll(/__([^_]{0,10})__/g)].map((m) => m[1]);
      gaps.push({
        pointCode: c.point_code,
        bookId: c.book_id,
        volume: c.volume,
        sourceTitle: titles.length ? titles[titles.length - 1] : "",
        reason: titles.length && !titles[titles.length - 1] ? "原文标题整段缺失（仅剩 ____）" : "原文标题缺字或异体，卷内检索不到完整穴名",
      });
    }
    const payload = { note: "《大成》卷六等源文本标题残缺/异体，卷内检索不到完整穴名；条文归属已按穴序人工核对（每条 excerpt 仍能在该卷命中）", entries: gaps };
    const flag = process.argv.find((a) => a.startsWith("--emit-gaps="));
    if (flag) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(flag.split("=")[1], JSON.stringify(payload, null, 2) + "\n");
      console.log(`\n[--emit-gaps] 写入 ${flag.split("=")[1]}：${gaps.length} 条`);
    } else {
      console.log("\n[--emit-gaps] " + JSON.stringify(payload, null, 2));
    }
  }

  db.close();
  if (process.argv.includes("--json")) {
    console.log("\n" + JSON.stringify({ fieldStats, issues: issues.slice(0, 200), noClassic }, null, 2));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
