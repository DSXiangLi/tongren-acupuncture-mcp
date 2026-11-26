/**
 * repair-facts.ts — 按 27 号方案的核验结论修数据（幂等）
 *
 * 每条修复都遵守：先算出待改集合并打印 → 非 --dry 才写库 → 写完立刻复核。
 * 不猜数据：改动必须有可指名的依据（regions.json / 原文 / 独立源）。
 *
 * Usage: npx tsx scripts/repair-facts.ts [--dry]
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, DATA_DIR } from "../server/paths.ts";
import { pointNameKey } from "./lib/chinese.ts";

const DRY = process.argv.includes("--dry");
const SQL = await initSqlJs({
  locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f),
  useOldExtensionFunctions: false,
});
const db = new SQL.Database(readFileSync(DB_PATH));
const all = (sql: string): any[][] => { const r = db.exec(sql); return r.length ? r[0].values : []; };
const one = (sql: string): any => all(sql)[0]?.[0];

let changed = 0;
function report(label: string, n: number, samples: string[] = []) {
  if (n === 0) { console.log(`  = ${label}：无需修改`); return; }
  changed += n;
  console.log(`  ${DRY ? "→" : "✓"} ${label}：${n} 处`);
  for (const s of samples.slice(0, 5)) console.log(`      · ${s}`);
  if (samples.length > 5) console.log(`      · … 另 ${samples.length - 5} 处`);
}

// ---------------------------------------------------------------
// 1) points.region 刷新为 regions.json 的 9 区（points.region 是旧英文脏值）
// ---------------------------------------------------------------
console.log("\n[1] points.region ← regions.json byPoint");
{
  const rj = JSON.parse(readFileSync(join(DATA_DIR, "regions.json"), "utf-8"));
  const map: Record<string, string> = rj.byPoint ?? {};
  const rows = all("SELECT code,region FROM points");
  const bad = rows.filter(([c, r]) => map[String(c)] && map[String(c)] !== String(r));
  report("region 与 9 区映射不一致", bad.length, bad.map(([c, r]) => `${c}: ${r} → ${map[String(c)]}`));
  if (!DRY && bad.length) {
    db.run("BEGIN");
    for (const [c] of bad) db.run("UPDATE points SET region=? WHERE code=?", [map[String(c)], String(c)]);
    db.run("COMMIT");
    const left = all("SELECT code,region FROM points").filter(([c, r]) => map[String(c)] && map[String(c)] !== String(r)).length;
    console.log(`    复核：剩余不一致 ${left}`);
  }
}

// ---------------------------------------------------------------
// 2) 法线归一化（存的是单位向量，但有 40 条模长 1.05–1.33）
// ---------------------------------------------------------------
console.log("\n[2] 法线 normalize");
{
  const rows = all("SELECT code,normal_x,normal_y,normal_z FROM points");
  const bad = rows
    .map(([c, x, y, z]) => ({ c: String(c), len: Math.hypot(Number(x), Number(y), Number(z)) }))
    .filter((r) => Math.abs(r.len - 1) > 0.01);
  report("法线非单位向量", bad.length, bad.map((r) => `${r.c} len=${r.len.toFixed(3)}`));
  if (!DRY && bad.length) {
    db.run("BEGIN");
    for (const { c } of bad) {
      const [x, y, z] = all(`SELECT normal_x,normal_y,normal_z FROM points WHERE code='${c}'`)[0].map(Number);
      const L = Math.hypot(x, y, z);
      db.run("UPDATE points SET normal_x=?,normal_y=?,normal_z=? WHERE code=?", [x / L, y / L, z / L, c]);
    }
    db.run("COMMIT");
    const left = all("SELECT normal_x,normal_y,normal_z FROM points").filter(([x, y, z]) => Math.abs(Math.hypot(Number(x), Number(y), Number(z)) - 1) > 0.01).length;
    console.log(`    复核：剩余非单位 ${left}`);
  }
}

// ---------------------------------------------------------------
// 3) TE18 用字：库「瘛脉」→ 国标/独立源「瘈脉」（Acu361 name_zh）
// ---------------------------------------------------------------
console.log("\n[3] TE18 穴名用字");
{
  const r = all("SELECT code,name,name_simp FROM points WHERE code='TE18'")[0];
  if (r && String(r[1]) === "瘛脉") {
    report("TE18 瘛脉 → 瘈脉", 1, ["依据：ref/Acu361 points.csv name_zh=瘈脉；GB/T 12346-2021 用「瘈」"]);
    if (!DRY) db.run("UPDATE points SET name='瘈脉', name_simp='瘈脉' WHERE code='TE18'");
  } else report("TE18 用字", 0);
}

// ---------------------------------------------------------------
// 4) meridian_sections.para_end 少 1（text 跨到下一行）
// ---------------------------------------------------------------
console.log("\n[4] 循行段落 para_end 修正");
{
  const secs = new Map<string, Array<{ title: string; paragraphs: string[] }>>();
  const load = (id: string) => {
    if (secs.has(id)) return secs.get(id)!;
    const out: Array<{ title: string; paragraphs: string[] }> = [];
    const dir = join(DATA_DIR, "books", id);
    for (const f of readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f))) {
      const j = JSON.parse(readFileSync(join(dir, f), "utf-8"));
      for (const s of j.sections ?? []) out.push({ title: String(s.title ?? ""), paragraphs: (s.paragraphs ?? []).map(String) });
    }
    secs.set(id, out);
    return out;
  };
  const norm = (s: string) => (s ?? "").replace(/[\s\u3000，。、；：""''（）《》〈〉·—…！？,.;:!?"'()\[\]<>-]/g, "");
  const rows = all("SELECT id,meridian_id,book_id,chapter,para_start,para_end,text FROM meridian_sections");
  const fixes: Array<[number, number, string]> = [];
  for (const [id, mid, bid, ch, ps, pe, text] of rows) {
    const sec = load(String(bid)).find((s) => s.title.includes(String(ch)) || String(ch).includes(s.title));
    const paras = sec?.paragraphs ?? [];
    const t = norm(String(text ?? ""));
    const okNow = norm(paras.slice(Number(ps) - 1, Number(pe)).join("")).includes(t);
    if (!okNow && norm(paras.slice(Number(ps) - 1, Number(pe) + 1).join("")).includes(t)) fixes.push([Number(id), Number(pe) + 1, `${mid}: ${pe} → ${Number(pe) + 1}`]);
  }
  report("para_end 需 +1", fixes.length, fixes.map((f) => f[2]));
  if (!DRY && fixes.length) {
    db.run("BEGIN");
    for (const [id, pe] of fixes) db.run("UPDATE meridian_sections SET para_end=? WHERE id=?", [pe, id]);
    db.run("COMMIT");
    console.log("    复核：见 audit-facts F5");
  }
}

// ---------------------------------------------------------------
// 5) 十二经流注环闭合：LR.next 应为 LU
// ---------------------------------------------------------------
console.log("\n[5] 流注环 LR → LU");
{
  const r = all("SELECT id,next_id FROM meridians WHERE id='LR'")[0];
  if (r && r[1] == null) {
    report("LR.next_id NULL → LU", 1, ["依据：十二经流注 肝经→肺经，环闭合"]);
    if (!DRY) db.run("UPDATE meridians SET next_id='LU' WHERE id='LR'");
  } else report("LR.next_id", 0);
}

// ---------------------------------------------------------------
// 6) 八脉交会 pair_point_code（表有列但全 NULL）
// ---------------------------------------------------------------
console.log("\n[6] 八脉交会配穴");
{
  const PAIR: Record<string, string> = { LU7: "KI6", KI6: "LU7", SI3: "BL62", BL62: "SI3", SP4: "PC6", PC6: "SP4", GB41: "TE5", TE5: "GB41" };
  const rows = all("SELECT point_code,pair_point_code FROM vessel_confluent");
  const bad = rows.filter(([c, p]) => PAIR[String(c)] && p !== PAIR[String(c)]);
  report("pair_point_code 缺失/错误", bad.length, bad.map(([c, p]) => `${c}: ${p ?? "NULL"} → ${PAIR[String(c)]}`));
  if (!DRY && bad.length) {
    db.run("BEGIN");
    for (const [c] of bad) db.run("UPDATE vessel_confluent SET pair_point_code=? WHERE point_code=?", [PAIR[String(c)], String(c)]);
    db.run("COMMIT");
  }
}

// ---------------------------------------------------------------
// 7) 补 3 个络穴（任脉络/督脉络/脾之大络）—— luo_vessels 有，point_categories 缺
// ---------------------------------------------------------------
console.log("\n[7] 补 3 个络穴属性");
{
  const rows = all("SELECT point_code,name FROM luo_vessels");
  const have = new Set(all("SELECT point_code FROM point_categories WHERE category='络'").map((r) => String(r[0])));
  const miss = rows.filter(([c]) => !have.has(String(c)));
  report("络穴未标 category=络", miss.length, miss.map(([c, n]) => `${c} ${n}`));
  if (!DRY && miss.length) {
    db.run("BEGIN");
    for (const [c] of miss) {
      db.run("INSERT OR IGNORE INTO point_categories(point_code,category,sub_category,note,source) VALUES(?,?,?,?,?)",
        [String(c), "络", null, null, "《灵枢·经脉》十五络脉"]);
    }
    db.run("COMMIT");
  }
}

// ---------------------------------------------------------------
// 8) 古籍条文去重（同穴同书同摘录多条）
// ---------------------------------------------------------------
console.log("\n[8] point_classics 去重");
{
  const dups = all("SELECT point_code,book_id,excerpt,MIN(id),COUNT(*) FROM point_classics GROUP BY point_code,book_id,excerpt HAVING COUNT(*)>1");
  let n = 0;
  const samples: string[] = [];
  for (const [pc, bid, ex, keep, cnt] of dups) {
    const extra = all(`SELECT id FROM point_classics WHERE point_code='${pc}' AND book_id='${bid}' AND excerpt='${String(ex).replace(/'/g, "''")}' AND id<>${Number(keep)}`);
    n += extra.length;
    samples.push(`${pc}/${bid} 保留 #${keep}，删 ${extra.map((e) => "#" + e[0]).join(",")}（共 ${cnt} 条）`);
    if (!DRY) for (const [id] of extra) db.run("DELETE FROM point_classics WHERE id=?", [Number(id)]);
  }
  report("重复条文", n, samples);
}

// ---------------------------------------------------------------
// 9) known-source-gaps 补登记（全书无完整穴名，归属靠人工核对）
// ---------------------------------------------------------------
console.log("\n[9] known-source-gaps 补登记");
{
  const p = join(DATA_DIR, "known-source-gaps.json");
  const j = JSON.parse(readFileSync(p, "utf-8"));
  const reg = new Set<string>(j.entries.map((e: any) => `${e.pointCode}|${e.bookId}|${e.volume}`));
  const need = [
    { pointCode: "BL59", bookId: "zhenjiu_dajeng", volume: "卷六", sourceTitle: "付陽", reason: "原文作「付陽／跗陽」，非库内「跗阳」，卷内检索不到正名" },
    { pointCode: "GB33", bookId: "zhenjiu_dajeng", volume: "卷七", sourceTitle: "陽關", reason: "原文作「陽關」，与督脉腰阳关同名，卷内检索不到「膝阳关」" },
    { pointCode: "GV3", bookId: "zhenjiu_dajeng", volume: "卷七", sourceTitle: "陽關", reason: "原文作「陽關」，与胆经膝阳关同名，卷内检索不到「腰阳关」" },
  ].filter((e) => !reg.has(`${e.pointCode}|${e.bookId}|${e.volume}`));
  report("未登记条目", need.length, need.map((e) => `${e.pointCode} ${e.volume}`));
  if (!DRY && need.length) {
    j.entries.push(...need);
    j.entries.sort((a: any, b: any) => String(a.pointCode).localeCompare(String(b.pointCode)));
    writeFileSync(p, JSON.stringify(j, null, 2) + "\n", "utf-8");
  }
}

// ---------------------------------------------------------------
// 10) 删无信息的 line 型定位关系（只有 kind，没有线名/穴位）
// ---------------------------------------------------------------
console.log("\n[10] location_relations 空 line 行");
{
  const rows = all("SELECT id,point_code FROM location_relations WHERE kind='line' AND IFNULL(line_names,'')='' AND IFNULL(line_points,'')=''");
  report("无内容 line 关系", rows.length, rows.map(([id, c]) => `#${id} ${c}`));
  if (!DRY && rows.length) {
    db.run("BEGIN");
    for (const [id] of rows) db.run("DELETE FROM location_relations WHERE id=?", [Number(id)]);
    db.run("COMMIT");
    console.log(`    复核：剩余 ${one("SELECT COUNT(*) FROM location_relations")} 条（原 656）`);
  }
}

// ---------------------------------------------------------------
if (!DRY && changed > 0) {
  writeFileSync(DB_PATH, Buffer.from(db.export()));
  console.log(`\n已写入 data/tcm.db（${changed} 处改动）`);
} else {
  console.log(`\n${DRY ? "dry-run" : "无改动"}：${changed} 处待改`);
}
