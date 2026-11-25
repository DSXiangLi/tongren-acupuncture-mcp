/**
 * audit-data.ts — 数据完备度审计
 *
 * 目的：把「数据差多少」变成可重复测量的数字，而不是感觉。
 * 每次补数据后跑一遍 `npm run audit`，看覆盖率是否上升、死链是否下降。
 *
 * 输出三层：
 *   1. 数据库层（data/tcm.db）
 *   2. 知识库层（wiki/）
 *   3. 一致性（缺页 / 死链 / 区域命名）
 *
 * Usage: npx tsx scripts/audit-data.ts
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, WIKI_DIR, DATA_DIR } from "../server/paths.ts";

type Metric = {
  group: string;
  name: string;
  have: number;
  total: number;
  target?: string;
  note?: string;
};

const metrics: Metric[] = [];

function add(group: string, name: string, have: number, total: number, note = "", target = "") {
  metrics.push({ group, name, have, total, note, target });
}

function pct(have: number, total: number): string {
  if (!total) return "—";
  return `${((have / total) * 100).toFixed(1)}%`;
}

const sql = await initSqlJs({
  locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f),
  useOldExtensionFunctions: false,
});
const db = new sql.Database(readFileSync(DB_PATH));
const q = (s: string): any[][] => {
  const r = db.exec(s);
  return r.length ? r[0].values : [];
};
const q1 = (s: string): number => (q(s)[0]?.[0] as number) ?? 0;

// ---------------- 数据库层 ----------------
const nPoints = q1("SELECT COUNT(*) FROM points");
const nStandard = q1("SELECT COUNT(*) FROM points WHERE catalog='standard'");
const nExtra = q1("SELECT COUNT(*) FROM points WHERE catalog='extra'");

add("基础信息", "穴位总数", nPoints, nPoints, `标准 ${nStandard} + 奇穴 ${nExtra}`, "420");
add("基础信息", "拼音", q1("SELECT COUNT(*) FROM points WHERE pinyin IS NOT NULL AND TRIM(pinyin)<>''"), nPoints, "", "100%");
add("基础信息", "别名", q1("SELECT COUNT(*) FROM points WHERE aliases IS NOT NULL AND TRIM(aliases)<>''"), nPoints, "来自《针灸甲乙经》卷三「一名X」", "≥30%");
add("基础信息", "国标条款号", q1("SELECT COUNT(*) FROM points WHERE standard_clause IS NOT NULL AND TRIM(standard_clause)<>''"), nPoints, "", "100%");

const nLoc = q1("SELECT COUNT(DISTINCT point_code) FROM location_facts");
add("定位", "结构化定位（标准穴）", nLoc, nPoints, "标准穴已全量；奇穴全缺", `362/${nPoints}`);
add("定位", "定位关系条目", q1("SELECT COUNT(*) FROM location_relations"), q1("SELECT COUNT(*) FROM location_relations"), "轴向/骨度/解剖参照", "keep");
const regionsPath = join(process.cwd(), "data", "regions.json");
const regionMapCount = existsSync(regionsPath)
  ? Object.keys(JSON.parse(readFileSync(regionsPath, "utf-8")).byPoint ?? {}).length
  : 0;
add("定位", "区域归一映射", regionMapCount, nPoints, `原 region 列仍有 ${q1("SELECT COUNT(*) FROM points WHERE LENGTH(region)>8")} 条整句脏值`, "100%");

const nCat = q1("SELECT COUNT(DISTINCT point_code) FROM point_categories");
const catKinds = q(`SELECT DISTINCT category FROM point_categories`).map((r) => r[0]);
add("穴类", "有特定穴属性", nCat, nPoints, `仅 ${catKinds.join("/")} 共 ${catKinds.length} 类`, "≥60%");
add("穴类", "特定穴种类数", catKinds.length, 22, `仅 ${catKinds.join("/")}；八脉交会 8 条另见经络表`, "22");

const nInn = q1("SELECT COUNT(DISTINCT point_code) FROM innervation");
add("神经", "有神经节段", nInn, nPoints, "整表 0 行", "≥80%");

const nCombo = q1("SELECT COUNT(*) FROM combinations");
const nComboPts = q1("SELECT COUNT(DISTINCT point_code) FROM combination_points");
add("配伍", "配穴方案数", nCombo, 120, `消渴 5 + 大成卷九治症總要 ${q1("SELECT COUNT(*) FROM combinations WHERE id LIKE 'dcd-%'")} 条`, "≥120");
add("配伍", "被配伍覆盖穴位", nComboPts, nPoints, "", "≥70%");

add("主治", "现代主治（WHO 2008）", q1("SELECT COUNT(*) FROM point_indications_modern"), nPoints, "仅标准穴 361 条（奇穴无）", "361");

const nClassicPts = q1("SELECT COUNT(DISTINCT point_code) FROM point_classics");
const nClassicBooks = q1("SELECT COUNT(DISTINCT book_id) FROM point_classics");
add("古籍", "多书条文条目", q1("SELECT COUNT(*) FROM point_classics"), 2000, `覆盖 ${nClassicPts} 穴 / ${nClassicBooks} 部书`, "≥2000 条");
add("古籍", "每穴 ≥3 部书", q1(`SELECT COUNT(*) FROM (SELECT point_code FROM point_classics GROUP BY point_code HAVING COUNT(DISTINCT book_id)>=3)`), nPoints, "", "≥70%");
add("刺灸", "古籍刺灸（甲乙经）", q1("SELECT COUNT(DISTINCT point_code) FROM point_technique"), nPoints, "手经部分穴条不在该卷，覆盖有限", "≥50%");

add("经络", "循行原文（灵枢·经脉）", q1("SELECT COUNT(DISTINCT meridian_id) FROM meridian_sections WHERE section_type='course'"), 14, "12 经已入库（任督不载于《经脉》篇）；带段落定位 para_start/para_end", "12/14");
add("经络", "十二经病候（是动/所生病）", q1("SELECT COUNT(*) FROM meridian_channel"), 12, "灵枢集注·经脉第十", "12");
add("经络", "八脉交会穴", q1("SELECT COUNT(*) FROM vessel_confluent"), 8, "", "8");
add("经络", "络脉条目", q1("SELECT COUNT(*) FROM luo_vessels"), 15, "", "15+");

// ---------------- 知识库层（wiki 是 L4 派生物，判据看 frontmatter 声明的数据源） ----------------
const pointFiles = readdirSync(join(WIKI_DIR, "points")).filter((f) => f.endsWith(".md"));
let indFilled = 0, indChars = 0, classicQuote = 0, comboFilled = 0, techFilled = 0;
let pageBytes = 0;
const noClassic: string[] = [];
for (const f of pointFiles) {
  const t = readFileSync(join(WIKI_DIR, "points", f), "utf-8").replace(/\r\n/g, "\n");
  pageBytes += t.length;
  const derived = /^derived_from:\s*\[([^\]]*)\]/m.exec(t)?.[1] ?? "";
  const indM = /## 主治\n\n([\s\S]*?)\n\n##/.exec(t);
  if (derived.includes("point_indications_modern")) { indFilled++; indChars += indM?.[1].trim().length ?? 0; }
  if (Number(/^classics_refs:\s*(\d+)/m.exec(t)?.[1] ?? 0) > 0) classicQuote++;
  else noClassic.push(f);
  if (derived.includes("combination_points")) comboFilled++;
  if (derived.includes("point_technique")) techFilled++;
}
add("知识库·穴位", "穴位页", pointFiles.length, nPoints, "含 58 奇穴（D3 补齐）", "420");
add("知识库·穴位", "主治有正文", indFilled, pointFiles.length, `平均 ${Math.round(indChars / Math.max(1, indFilled))} 字（WHO 2008 关键词）`, "≥70%");
add("知识库·穴位", "有古籍定位", classicQuote, pointFiles.length, `无条文 ${noClassic.length} 穴（奇穴为主）`, "≥70%");
add("知识库·穴位", "有配穴段", comboFilled, pointFiles.length, "来自 combination_points 反查", "≥50%");
add("知识库·穴位", "有刺灸段", techFilled, pointFiles.length, "来自《针灸甲乙经》卷三诸穴", "≥50%");
add("知识库·穴位", "平均页字节", Math.round(pageBytes / pointFiles.length), 1500, "只留定位不抄原文，故目标下调", "≥1500");

const cnt = (dir: string) => {
  const p = join(WIKI_DIR, dir);
  return existsSync(p) ? readdirSync(p).filter((f) => f.endsWith(".md")).length : 0;
};

add("知识库·专题", "原理页（principles）", cnt("principles"), 30, "6 页已完成（四关/四总/原络/俞募/八脉交会/面口）", "≥30");
add("知识库·专题", "症状页（symptoms）", cnt("symptoms"), 80, "仅 7 个：头痛/失眠/感冒/牙痛/胃痛/腰痛/便秘", "≥80");
add("知识库·专题", "穴类页（categories）", cnt("categories"), 22, "7 页（井荥输经合原络）", "≥22");
add("知识库·专题", "经络页（meridians）", cnt("meridians"), 14, "循行/属络/络脉/穴序/八脉交会", "14 完整");

// L1 原文：data/books 按卷统计（唯一原文来源）
let bookCount = 0, volCount = 0;
try {
  const manifest = JSON.parse(readFileSync(join(DATA_DIR, "books", "manifest.json"), "utf-8"));
  const books = Array.isArray(manifest) ? manifest : manifest.books ?? [];
  bookCount = books.length;
  volCount = books.reduce((a: number, b: any) => a + (b.volumes?.length ?? 0), 0);
} catch { /* 无书目 */ }
add("知识库·古籍", "原文书目 / 卷数", volCount, 20, `${bookCount} 部 · data/books（逐字，非摘录）`, "≥20 卷");


// ---------------- 一致性 ----------------
const allPages: string[] = [];
const walkAll = (dir: string) => {
  const p = join(WIKI_DIR, dir);
  if (!existsSync(p)) return;
  for (const f of readdirSync(p)) {
    const fp = join(p, f);
    if (statSync(fp).isDirectory()) walkAll(join(dir, f));
    else if (f.endsWith(".md")) allPages.push(join(dir, f));
  }
};
for (const d of ["points", "meridians", "categories", "symptoms", "principles", "INDEX.md"]) {
  const p = join(WIKI_DIR, d);
  if (!existsSync(p)) continue;
  if (p.endsWith(".md")) allPages.push(d);
  else walkAll(d);
}
const known = new Set(allPages.map((p) => p.replace(/\\/g, "/")));
let links = 0, broken = 0;
const brokenSamples: string[] = [];
for (const rel of allPages) {
  const t = readFileSync(join(WIKI_DIR, rel), "utf-8");
  for (const m of t.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
    links++;
    const target = m[1].trim();
    const candidates = [target + ".md", target];
    const ok = candidates.some((c) => known.has(c.replace(/\\/g, "/")));
    if (!ok) { broken++; if (brokenSamples.length < 6) brokenSamples.push(`${rel} → ${target}`); }
  }
}
add("一致性", "wikilink 总数", links, links, "", "—");
add("一致性", "死链", broken, links, brokenSamples.join("；"), "0");

// ---------------- 现代临床指南（Acu-EBG → clinical_guidelines） ----------------
const cgRows = q1("SELECT COUNT(*) FROM clinical_guidelines");
const cgGuides = q1("SELECT COUNT(DISTINCT guideline_name) FROM clinical_guidelines");
const cgDiseases = q1("SELECT COUNT(DISTINCT disease_modern) FROM clinical_guidelines");
const cgWithPoints = q1("SELECT COUNT(*) FROM clinical_guidelines WHERE points_json NOT IN ('[]','')");
const cgGrades = q1("SELECT COUNT(*) FROM clinical_guidelines WHERE grade IS NOT NULL AND grade <> ''");
const cgLinks = q1("SELECT COUNT(*) FROM guideline_points");
const cgPoints = q1("SELECT COUNT(DISTINCT point_code) FROM guideline_points");
add("临床指南", "指南条目 / 指南数", cgRows, 250, `${cgGuides} 部指南 · ${cgDiseases} 个病种 · 来源 Acu-EBG（AGPL-3.0）`, "≥250 行");
add("临床指南", "带取穴的条目", cgWithPoints, cgRows, "取穴列经解析器归一后才写入 guideline_points", "≥70%");
add("临床指南", "带证据等级（GRADE）", cgGrades, cgRows, "1A–2D / 强推荐 / 弱推荐", "≥90%");
add("临床指南", "穴位关联数 / 覆盖穴位", cgLinks, cgLinks, `覆盖 ${cgPoints}/420 穴`, "—");

// ---------------- L4 规范层（规范见 docs/design/22-数据分层与清理规范.md） ----------------
const contentPages = allPages
  .map((p) => p.replace(/\\/g, "/"))
  .filter((p) => /^(points|meridians|categories|symptoms|principles)\//.test(p));
let derivedPages = 0;
let rawQuotePages = 0;
for (const rel of contentPages) {
  const t = readFileSync(join(WIKI_DIR, rel), "utf-8");
  if (/^derived_from:/m.test(t)) derivedPages++;
  // 页面里出现「原文引用块 + 白话/校勘」即视为把原文搬进了 L4
  if (/^> 白话[:：]/m.test(t) || /^> 出处[:：]/m.test(t)) rawQuotePages++;
}
add("L4 规范", "页面带 derived_from", derivedPages, contentPages.length, "标注数据来自哪张表", "100%");
add("L4 规范", "页面内嵌原文/白话", rawQuotePages, contentPages.length, "应为 0：原文只在 data/books", "0");

// ---------------- 输出 ----------------
const groupW = 14, nameW = 24;
let lastGroup = "";
console.log("\n=== 数据完备度审计 ===\n");
console.log("维度".padEnd(groupW) + "指标".padEnd(nameW) + "现有".padStart(12) + "覆盖率".padStart(9) + "  目标 / 说明");
console.log("-".repeat(120));
for (const m of metrics) {
  const g = m.group === lastGroup ? "" : m.group;
  lastGroup = m.group;
  const haveStr = `${m.have}/${m.total}`;
  console.log(
    g.padEnd(groupW) + m.name.padEnd(nameW) +
    haveStr.padStart(12) + pct(m.have, m.total).padStart(9) +
    "  " + [m.target, m.note].filter(Boolean).join(" · ")
  );
}
console.log("-".repeat(120));
const weak = metrics.filter((m) => m.have / m.total < 0.5).length;
console.log(`共 ${metrics.length} 项指标，其中 ${weak} 项覆盖率 < 50%。\n`);
