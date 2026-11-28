/**
 * audit-ui-binding.ts — UI 与数据联动审计（静态层）
 *
 * 回答的问题不是「数据对不对」（那是 audit-facts），而是：
 *   **界面读的每一个字段，是不是真的来自数据库，且名字对得上？**
 *
 * 检查项：
 *   S1 前端硬编码的数据副本（经络名等）是否与 DB 一致
 *   S2 后端资源下发的字段 vs 前端类型/赋值，找 undefined 与死字段
 *   S3 relations.json 实际字段 vs src/relations.ts 类型
 *   S4 regions.json 的 count 是否等于 byPoint / points.region 的真实计数
 *   S5 经络穴序：resource 的 index 与前端展示用的位置序号是否一致
 *   S6 指南资源：byPoint 索引与 guides[].points 是否一致
 *   S7 UI 数据钩子（data-*）在 e2e 测试里的覆盖情况
 *   S8 wiki 定位文本（UI 详情页显示源）与 location_facts 的覆盖关系
 *
 * Usage: npx tsx scripts/audit-ui-binding.ts
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, DATA_DIR, PROJECT_ROOT, WIKI_DIR } from "../server/paths.ts";

type Row = { id: string; name: string; ok: boolean; detail: string[]; note?: string };
const rows: Row[] = [];
const add = (id: string, name: string, ok: boolean, detail: string[] = [], note?: string) =>
  rows.push({ id, name, ok, detail, note });

const src = (f: string) => readFileSync(join(PROJECT_ROOT, "src", f), "utf-8");
const srv = readFileSync(join(PROJECT_ROOT, "server", "server.ts"), "utf-8");
const test = readFileSync(join(PROJECT_ROOT, "tests", "e2e-ui.ts"), "utf-8");

const SQL = await initSqlJs({
  locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f),
  useOldExtensionFunctions: false,
});
const db = new SQL.Database(readFileSync(DB_PATH));
const q = (sql: string): any[][] => { const r = db.exec(sql); return r.length ? r[0].values : []; };

// ---------------- S1 硬编码数据副本 ----------------
{
  const dbNames = new Map(q("SELECT id,name FROM meridians").map((r) => [String(r[0]), String(r[1])]));
  const found: string[] = [];
  let checked = 0;
  for (const f of ["mcp-app.tsx", "linkage-engine.ts"]) {
    const t = src(f);
    // 抓 { LU: "手太阴肺经", ... } 这类常量
    for (const m of t.matchAll(/([A-Z]{2})\s*:\s*"([^"]*经|任脉|督脉)"/g)) {
      checked++;
      const id = m[1], name = m[2];
      if (dbNames.get(id) !== name) found.push(`${f}: ${id} 硬编码「${name}」≠ DB「${dbNames.get(id)}」`);
    }
  }
  add("S1", "硬编码经络名与 DB 一致", found.length === 0, found, `检查 ${checked} 处副本`);
}

// ---------------- S2 资源字段 vs 前端类型 ----------------
{
  // data://points 的返回对象字面量（缩进 10 空格的 `key:`）
  const block = srv.split('"data-points", "data://points"')[1] ?? "";
  const ret = block.split("const mapped = points.map")[1]?.split("return {")[1]?.split("};\n      });")[0] ?? "";
  const resFields = new Set([...ret.matchAll(/^\s{10}(\w+)[,:]/gm)].map((m) => m[1]));

  const iface = (src("point-callout.tsx").split("export interface PointDetail {")[1] ?? "").split("\n}")[0];
  const uiFields = new Set([...iface.matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]));

  // 前端实际赋值给 PointDetail 的字段
  const set = (src("mcp-app.tsx").split("details.set(p.code, {")[1] ?? "").split("});")[0];
  const setFields = new Set([...set.matchAll(/^\s{16}(\w+):/gm)].map((m) => m[1]));

  const missingInUI = [...resFields].filter((f) => !uiFields.has(f) && !["midline", "normal"].includes(f));
  const uiNoData = [...uiFields].filter((f) => !resFields.has(f) && f !== "classics");
  const ifaceNotSet = [...uiFields].filter((f) => !setFields.has(f) && !["classics"].includes(f));

  add("S2", "data://points 字段 ↔ PointDetail ↔ details.set 三者闭合", missingInUI.length === 0 && uiNoData.length === 0 && ifaceNotSet.length === 0,
    [
      ...missingInUI.map((f) => `资源有 ${f}，PointDetail 无（前端拿不到类型）`),
      ...uiNoData.map((f) => `PointDetail 有 ${f}，资源不下发（UI 永远 undefined）`),
      ...ifaceNotSet.map((f) => `PointDetail 有 ${f}，details.set 未赋值（UI undefined）`),
    ],
    `资源 ${resFields.size} 字段 / 类型 ${uiFields.size} / 赋值 ${setFields.size}`);
}

// ---------------- S2b PointCalloutData 的「类型有、赋值无」字段 ----------------
{
  const ifaceOf = (file: string, name: string) =>
    (src(file).split(`export interface ${name} {`)[1] ?? "").split("\n}")[0];
  const calloutFields = [...ifaceOf("point-callout.tsx", "PointCalloutData").matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]);
  const detailFields = new Set([...ifaceOf("point-callout.tsx", "PointDetail").matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]));
  // linkage-engine 通过 ...data（PointDetail）带来，其余必须在 showCallout 里显式补
  const extra = calloutFields.filter((f) => !detailFields.has(f));
  const callout = (src("mcp-app.tsx").split("showCallout: (data) => {")[1] ?? "").split("closeCallout:")[0];
  const injected = new Set([...callout.matchAll(/(\w+):/g)].map((m) => m[1]));
  const gap = extra.filter((f) => !injected.has(f));
  add("S2b", "PointCalloutData 非 PointDetail 字段都在 showCallout 注入", gap.length === 0,
    gap.map((f) => `${f} 有类型、无赋值 → 卡片永远 undefined（如 pointIndex 导致「第 N 穴」不显示）`),
    `extra ${extra.length} 个 / 注入 ${injected.size} 个`);
}

// ---------------- S2c linkage-engine 的 showCallout 是否漏传字段 ----------------
{
  const ifaceOf = (file: string, name: string) =>
    (src(file).split(`export interface ${name} {`)[1] ?? "").split("\n}")[0];
  const calloutFields = [...ifaceOf("point-callout.tsx", "PointCalloutData").matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]);
  // mcp-app 的 showCallout 负责补的（引擎不持有这些数据）
  const INJECTED = new Set([
    "pointIndex", "pointTotal", "relations", "screenX", "screenY",
    "anchorX", "anchorY", "visible", "opacity", "mode", "activeTab", "meridianName",
  ]);
  const engine = (readFileSync(join(PROJECT_ROOT, "src", "linkage-engine.ts"), "utf-8")
    .split("this.callbacks.showCallout({")[1] ?? "").split("});")[0];
  const passed = new Set([...engine.matchAll(/^\s{8}(\w+):/gm)].map((m) => m[1]));
  const gap = calloutFields.filter((f) => !INJECTED.has(f) && !passed.has(f));
  add("S2c", "linkage-engine 的 showCallout 未漏传卡片字段", gap.length === 0,
    gap.map((f) => `${f} 接口有声明、引擎没传 → 卡片读不到（如 indicationsModernSource 会让来源回退 WHO 2008）`),
    `引擎传 ${passed.size} 个 / 接口 ${calloutFields.length} 个`);
}

// ---------------- S3 relations.json vs 类型定义 ----------------
{
  const rj = JSON.parse(readFileSync(join(DATA_DIR, "relations.json"), "utf-8"));
  const dishKeys = new Set(Object.keys(rj.diseases?.[0] ?? {}));
  const want = ["id", "name", "nameSimp", "pattern", "sourceName", "points"];
  const miss = want.filter((k) => !dishKeys.has(k));
  const extra = [...dishKeys].filter((k) => !want.includes(k));
  const ptRel = Object.keys(rj.pointRelations ?? {});
  const badPt = ptRel.filter((k) => !q(`SELECT 1 FROM points WHERE code='${k}'`).length);
  add("S3", "relations.json 字段 ↔ DiseaseRef 类型", miss.length === 0 && badPt.length === 0,
    [...miss.map((k) => `DiseaseRef 要求 ${k}，数据缺失`), ...extra.map((k) => `数据多出未声明字段 ${k}`), ...badPt.slice(0, 5).map((k) => `pointRelations 含未知穴 ${k}`)],
    `diseases ${rj.diseases?.length} / pointRelations ${ptRel.length}`);
}

// ---------------- S4 regions.count 三方一致 ----------------
{
  const rj = JSON.parse(readFileSync(join(DATA_DIR, "regions.json"), "utf-8"));
  const byPoint: Record<string, number> = {};
  for (const id of Object.values(rj.byPoint)) byPoint[String(id)] = (byPoint[String(id)] ?? 0) + 1;
  const byTable: Record<string, number> = {};
  for (const [id, n] of q("SELECT region,COUNT(*) FROM points GROUP BY region")) byTable[String(id)] = Number(n);
  const bad: string[] = [];
  for (const r of rj.regions) {
    if (r.count !== byPoint[r.id]) bad.push(`${r.id} count=${r.count} ≠ byPoint ${byPoint[r.id] ?? 0}`);
    if (r.count !== byTable[r.id]) bad.push(`${r.id} count=${r.count} ≠ points.region ${byTable[r.id] ?? 0}`);
  }
  add("S4", "regions.count = byPoint 计数 = points.region 计数", bad.length === 0, bad, `9 区 / ${Object.keys(rj.byPoint).length} 穴`);
}

// ---------------- S5 经络穴序展示编号 ----------------
{
  const gv = q("SELECT code,point_index FROM points WHERE meridian_id='GV' AND catalog='standard' ORDER BY point_index, code");
  const dupIdx = new Map<number, string[]>();
  for (const [c, i] of gv) dupIdx.set(Number(i), [...(dupIdx.get(Number(i)) ?? []), String(c)]);
  const collided = [...dupIdx].filter(([, cs]) => cs.some((c) => c.endsWith("+")));

  const scroll = src("meridian-scroll.tsx");
  // 正经必须用数据里的 point_index（不能用数组位置）。当前实现：p.index != null ? ... : i+1
  const usesDataIndex = /p\.index != null/.test(scroll);
  // 同序号副穴（GV24+）必须有可见区分，否则列表出现两个「24」
  const marksPlus = /endsWith\("\+"\)/.test(scroll);
  const detail: string[] = [];
  if (!usesDataIndex) detail.push("经卷正经未使用 point_index（改用数组位置会整体错位）");
  if (collided.length && !marksPlus) detail.push(...collided.map(([i, cs]) => `GV 序号 ${i} 有 ${cs.join("/")}，界面未区分副穴`));
  add("S5", "经卷穴序编号取自 point_index，副穴可区分", detail.length === 0, detail,
    `同序号副穴 ${collided.length} 组`);
}

// ---------------- S6 指南资源索引一致性 ----------------
{
  const block = srv.split('"data-clinical-guidelines", "data://clinical-guidelines"')[1] ?? "";
  const buildsByPoint = /byPoint\.set\(l\.point_code/.test(block);
  const badPt: string[] = [];
  const guideIds = new Set(q("SELECT id FROM clinical_guidelines").map((r) => String(r[0])));
  for (const [gid, code] of q("SELECT guideline_id, point_code FROM guideline_points")) {
    if (!guideIds.has(String(gid))) badPt.push(`${gid} 不在指南表`);
    if (!q(`SELECT 1 FROM points WHERE code='${code}'`).length) badPt.push(`${gid} 引用未知穴 ${code}`);
  }
  add("S6", "指南资源 byPoint 索引与关联表一致", buildsByPoint && badPt.length === 0, badPt.slice(0, 8),
    `guide ${guideIds.size} / 关联 ${q("SELECT COUNT(*) FROM guideline_points")[0][0]}`);
}

// ---------------- S7 data-* 钩子的测试覆盖 ----------------
{
  const hooks = new Set<string>();
  for (const f of readdirSync(join(PROJECT_ROOT, "src")).filter((f) => /\.tsx?$/.test(f))) {
    const t = readFileSync(join(PROJECT_ROOT, "src", f), "utf-8");
    for (const m of t.matchAll(/\bdata-([a-z][a-z-]*)=/g)) hooks.add(`data-${m[1]}`);
  }
  // 纯样式/调试钩子不要求交互断言
  const STYLE_ONLY = new Set(["data-gpu-lost", "data-tag-leader", "data-msg-role", "data-icon", "data-has-points", "data-lit", "data-tracing", "data-quiz-target", "data-on"]);
  const uncovered = [...hooks].filter((h) => !STYLE_ONLY.has(h) && !test.includes(h));
  add("S7", "UI 数据钩子都有 e2e 引用", uncovered.length === 0, uncovered.map((h) => `${h} 未被测试引用`),
    `钩子 ${hooks.size} 个`);
}

// ---------------- S8 wiki 定位文本（UI 详情）覆盖 ----------------
{
  const wikiDir = join(WIKI_DIR, "points");
  const files = existsSync(wikiDir) ? readdirSync(wikiDir).filter((f) => f.endsWith(".md")) : [];
  const withLoc = new Set<string>();
  for (const f of files) {
    const t = readFileSync(join(wikiDir, f), "utf-8");
    if (/- \*\*定位\*\*[：:]\s*\S/.test(t)) {
      const c = /^code:\s*(\S+)/m.exec(t)?.[1];
      if (c) withLoc.add(c);
    }
  }
  const locFacts = new Set(q("SELECT point_code FROM location_facts").map((r) => String(r[0])));
  const std = q("SELECT code FROM points WHERE catalog='standard'").map((r) => String(r[0]));
  const noWiki = std.filter((c) => !withLoc.has(c));
  const factsNoWiki = [...locFacts].filter((c) => !withLoc.has(c));
  add("S8", "标准穴的 wiki 定位行覆盖（UI 详情显示源）", noWiki.length === 0,
    [...noWiki.slice(0, 10).map((c) => `${c} 无定位行 → UI 回退显示区域名`)],
    `wiki 定位行 ${withLoc.size} / location_facts ${locFacts.size}；有结构化定位但无 wiki 定位 ${factsNoWiki.length}`);
}

// ---------------- 输出 ----------------
let lastOk: boolean | null = null;
console.log("\n=== UI ↔ 数据联动审计（静态） ===\n");
for (const r of rows) {
  const badge = r.ok ? "PASS" : "FAIL";
  console.log(`${badge} [${r.id}] ${r.name}${r.note ? `  (${r.note})` : ""}`);
  for (const d of r.detail.slice(0, 12)) console.log(`      · ${d}`);
  if (r.detail.length > 12) console.log(`      · … 另 ${r.detail.length - 12} 条`);
  lastOk = r.ok;
}
const failedRows = rows.filter((r) => !r.ok);
console.log("\n" + "-".repeat(80));
console.log(`检查 ${rows.length} 项：通过 ${rows.length - failedRows.length}，失败 ${failedRows.length}`);

if (failedRows.length) process.exitCode = 1;
