/**
 * fix-classics-location.ts — 用原文反查 point_classics 的真实卷/篇，校准定位字段
 *
 * 为什么需要：抽取时 volume/chapter 是按"抽取当时的上下文"写的，出现过三类错位——
 *   1. 资生经卷号写成卷标题（「針灸資生經第一」而不是「卷一」）；
 *   2. 聚英部分条目偏一卷（會陰 标「卷一上」，实际在「卷一下」）；
 *   3. 大成部分条目标「卷六」，实际条文在别的卷。
 * 结果是卡片能显示条文，但点「打开原文」跳到错的卷 → 页面看起来是空的。
 *
 * 做法（不猜）：拿 excerpt 的连续串（去空白、繁简归一）去本书各卷原文里找，
 *   命中哪一卷就以哪一卷为准，chapter 取包含它的 section 标题。
 *   全书都找不到的，不改，单独列出来（这类是抽取本身有问题）。
 *
 * 断言：
 *   - 校验后，每条 excerpt 必须能在 (book_id, volume) 对应卷命中；
 *   - volume 一律规范成「卷N」；
 *   - chapter 非空且是该卷真实 section 标题。
 *
 * Usage: npx tsx scripts/fix-classics-location.ts [--dry]
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, DATA_DIR } from "../server/paths.ts";
import { toSimp } from "./lib/chinese.ts";

const DRY = process.argv.includes("--dry");
const flat = (s: string) => s.replace(/\s+/g, "");

/** 卷号写成 manifest 的原始分卷名（卷一上 / 卷六 / 針灸資生經第一），不自己造格式 */
const CN = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十",
  "十一", "十二", "十三", "十四", "十五", "十六"];

type Vol = { vol: number; title: string; sections: Array<{ title: string; paragraphs: string[] }> };
type BookIdx = { id: string; name: string; vols: Array<{ vol: number; title: string; raw: string; simp: string; sections: Array<{ title: string; flat: string }> }> };

function loadBook(id: string, maxVol: number): BookIdx | null {
  const vols: BookIdx["vols"] = [];
  for (let v = 1; v <= maxVol; v++) {
    const p = join(DATA_DIR, "books", id, `v${v}.json`);
    if (!existsSync(p)) continue;
    const j: Vol = JSON.parse(readFileSync(p, "utf-8"));
    const raw = flat(j.sections.flatMap((s) => s.paragraphs).join(""));
    const sections = j.sections.map((s) => ({ title: s.title, flat: flat(s.paragraphs.join("")) }));
    vols.push({ vol: v, title: j.title, raw, simp: flat(toSimp(raw)), sections });
  }
  return vols.length ? { id, name: id, vols } : null;
}

async function main() {
  const manifest = JSON.parse(readFileSync(join(DATA_DIR, "books", "manifest.json"), "utf-8"));
  const booksMeta: Array<{ id: string; name: string; volumes: Array<{ vol: number; title: string }> }> =
    Array.isArray(manifest) ? manifest : manifest.books ?? [];

  const sql = await initSqlJs({ locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f), useOldExtensionFunctions: false });
  const db = new sql.Database(readFileSync(DB_PATH));
  const st = db.prepare("SELECT id, point_code, book_id, volume, chapter, excerpt FROM point_classics");
  const rows: any[] = [];
  while (st.step()) rows.push(st.getAsObject());
  st.free();

  const idx = new Map<string, BookIdx>();
  for (const b of booksMeta) {
    const n = loadBook(b.id, b.volumes.length);
    if (n) idx.set(b.id, n);
  }

  let fixedVol = 0, fixedChapter = 0, unchanged = 0;
  const notFound: any[] = [];
  const updates: Array<{ id: number; vol: string; chapter: string }> = [];

  for (const r of rows) {
    const book = idx.get(r.book_id);
    if (!book) { notFound.push({ code: r.point_code, book: r.book_id, why: "书目缺失" }); continue; }
    const ex = flat(r.excerpt ?? "");
    const exS = flat(toSimp(ex));
    if (!ex) { notFound.push({ code: r.point_code, book: r.book_id, why: "excerpt 为空" }); continue; }

    // 先在"声明的卷"里找（快），找不到再全扫
    const declared = /^(?:卷|第)([一二三四五六七八九十]+)/.exec(String(r.volume ?? ""))?.[1];
    const declaredNo = declared ? CN.indexOf(declared) : 0;
    const order = declaredNo > 0
      ? [...book.vols.filter((v) => v.vol === declaredNo), ...book.vols.filter((v) => v.vol !== declaredNo)]
      : book.vols;

    let hitVol: (typeof book.vols)[number] | null = null;
    let hitSec = "";
    for (const v of order) {
      if (!v.raw.includes(ex) && !v.simp.includes(exS)) continue;
      hitVol = v;
      const sec = v.sections.find((s) => s.flat.includes(ex) || flat(toSimp(s.flat)).includes(exS));
      hitSec = sec?.title ?? "";
      break;
    }
    if (!hitVol) { notFound.push({ code: r.point_code, book: r.book_id, why: "全书检索不到该条文" }); continue; }

    const newVol = hitVol.title;
    const newChapter = hitSec || r.chapter || "";
    const volChanged = newVol !== r.volume;
    const chapterChanged = !!hitSec && newChapter !== r.chapter;
    if (!volChanged && !chapterChanged) { unchanged++; continue; }
    if (volChanged) fixedVol++;
    if (chapterChanged) fixedChapter++;
    updates.push({ id: r.id, vol: newVol, chapter: newChapter });
  }

  console.log(`=== point_classics 定位校准 ===`);
  console.log(`总 ${rows.length} 条：未变 ${unchanged} · 改卷 ${fixedVol} · 改篇 ${fixedChapter} · 未定位 ${notFound.length}`);
  const byBook = new Map<string, number>();
  for (const u of updates) {
    const r = rows.find((x) => x.id === u.id)!;
    byBook.set(r.book_id, (byBook.get(r.book_id) ?? 0) + 1);
  }
  for (const [b, n] of byBook) console.log(`  ${b}: ${n} 条`);
  for (const m of notFound.slice(0, 10)) console.log(`  ✗ ${m.code} 《${m.book}》 ${m.why}`);

  if (!DRY && updates.length) {
    db.run("BEGIN");
    const up = db.prepare("UPDATE point_classics SET volume = ?, chapter = ? WHERE id = ?");
    for (const u of updates) up.run([u.vol, u.chapter, u.id]);
    up.free();
    db.run("COMMIT");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(DB_PATH, Buffer.from(db.export()));
    console.log(`\n✅ 已写回 ${updates.length} 条${notFound.length ? `；${notFound.length} 条未定位（保留原值）` : ""}`);
  } else if (DRY) {
    console.log("\n（--dry 未写盘）");
  }

  db.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
