/**
 * audit-tool-wiring.ts — 工具接线审计（静态 + 契约）
 *
 * 回答的问题：**每一个工具，在 App 里都真的接上了吗？两条投递通道都接上了吗？**
 *
 * 动机：2026-12-01 一天内连踩三次「工具调了、服务端回了、屏幕没动，且没有任何报错」：
 *   · show_point 冷启动（tool-input 早于 3D 数据）
 *   · highlight_points 只推 tool-result（toolInfo 过期 + 无兜底）
 *   · answer_question 只推 tool-result（ontoolresult 根本没有这一支）
 * 这三次都不是「写错了代码」，而是「少写了一支」—— 静态审计能提前发现这类漏。
 *
 * 检查项：
 *   T1 `_meta: UI_META` 的工具 = 展示型集合；定义与返回体都要带 meta（否则宿主不开/不渲染）
 *   T2 `_meta: {}` 的工具 = 查询型集合；不得出现 UI_META（查一次弹一个窗口的根源）
 *   T3 展示型工具 ⊆ RESULT_REPLAY ∪ {start_quiz}（缺一格 = 只推 tool-result 时静默失效）
 *   T4 RESULT_REPLAY 里不得有未注册的工具（拼写/改名残留）
 *   T5 展示型工具在 applyToolInput 里都有 case（start_quiz 例外：题目在 tool-result 里还原）
 *   T6 形状判据自检：每个工具的典型参数都能解析回自己（含 answer_question + classic_id 这个顺序坑）
 *   T7 回放往返：RESULT_REPLAY 反推出的参数，必须能被形状判据认回同一个工具
 *
 * Usage: npx tsx scripts/audit-tool-wiring.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../server/paths.ts";
import { RESULT_REPLAY, resolveToolName, shapeOfTool } from "../src/tool-shape.ts";

type Row = { id: string; name: string; ok: boolean; detail: string[]; note?: string };
const rows: Row[] = [];
const add = (id: string, name: string, ok: boolean, detail: string[] = [], note?: string) =>
  rows.push({ id, name, ok, detail, note });

const srvSrc = readFileSync(join(PROJECT_ROOT, "server", "server.ts"), "utf-8");
const appSrc = readFileSync(join(PROJECT_ROOT, "src", "mcp-app.tsx"), "utf-8");

/** 展示型工具里唯一不走 RESULT_REPLAY/case 的：出题的返回值是 QuizState，不是参数 */
const QUIZ_TOOL = "start_quiz";

// ---------------- 解析 server.ts 的工具注册 ----------------
interface Reg { name: string; meta: "display" | "query" | "none"; block: string }
const regs: Reg[] = [];
{
  const re = /registerAppTool\(server,\s*"([A-Za-z_][\w]*)"/g;
  const hits: Array<{ name: string; at: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(srvSrc))) hits.push({ name: m[1], at: m.index });
  for (let i = 0; i < hits.length; i++) {
    const from = hits[i].at;
    const to = i + 1 < hits.length ? hits[i + 1].at : srvSrc.indexOf("registerAppResource(", from);
    const block = srvSrc.slice(from, to > 0 ? to : srvSrc.length);
    const metaCount = (block.match(/_meta:\s*UI_META/g) ?? []).length;
    const emptyMeta = /_meta:\s*\{\s*\}/.test(block);
    regs.push({
      name: hits[i].name,
      meta: metaCount > 0 ? "display" : emptyMeta ? "query" : "none",
      block,
    });
  }
}
const displayTools = regs.filter((r) => r.meta === "display").map((r) => r.name);
const queryTools = regs.filter((r) => r.meta === "query").map((r) => r.name);

// ---------------- T1 展示型工具：定义 + 返回体都要带 meta ----------------
{
  const bad = regs.filter((r) => r.meta === "display" && (r.block.match(/_meta:\s*UI_META/g) ?? []).length < 2);
  add("T1", "展示型工具：工具定义与返回体都带 ui meta", bad.length === 0,
    bad.map((r) => `${r.name} 只出现 ${(r.block.match(/_meta:\s*UI_META/g) ?? []).length} 次 _meta: UI_META`),
    `展示型 ${displayTools.length} 个：${displayTools.join(" / ")}`);
}

// ---------------- T2 查询型工具不得带 UI_META ----------------
{
  const bad = regs.filter((r) => r.meta === "query" && /UI_META/.test(r.block));
  add("T2", "查询型工具不挂视图（无 ui meta）", bad.length === 0,
    bad.map((r) => `${r.name} 的返回体/定义里出现了 UI_META`),
    `查询型 ${queryTools.length} 个：${queryTools.join(" / ")}`);
}

// ---------------- T3 展示型 ⊆ RESULT_REPLAY（除 start_quiz） ----------------
{
  const missing = displayTools.filter((n) => n !== QUIZ_TOOL && !(n in RESULT_REPLAY));
  add("T3", "每个展示型工具都有「返回值 → 参数」回放规则", missing.length === 0,
    missing.map((n) => `${n} 缺 RESULT_REPLAY 一格 → 宿主只推 tool-result 时静默失效`),
    `RESULT_REPLAY ${Object.keys(RESULT_REPLAY).length} 格 / 展示型 ${displayTools.length} 个（${QUIZ_TOOL} 例外）`);
}

// ---------------- T4 RESULT_REPLAY 不得有未注册工具 ----------------
{
  const registered = new Set(regs.map((r) => r.name));
  const orphans = Object.keys(RESULT_REPLAY).filter((n) => !registered.has(n));
  add("T4", "RESULT_REPLAY 的键都是已注册工具", orphans.length === 0,
    orphans.map((n) => `${n} 未在 server.ts 注册（改名/删除后的残留）`));
}

// ---------------- T5 展示型工具在 applyToolInput 里都有 case ----------------
{
  const fnStart = appSrc.indexOf("const applyToolInput = ");
  const fnEnd = appSrc.indexOf("applyToolInputRef.current = applyToolInput", fnStart);
  const body = fnStart >= 0 && fnEnd > fnStart ? appSrc.slice(fnStart, fnEnd) : "";
  const cases = new Set(Array.from(body.matchAll(/case\s+"([\w]+)":/g)).map((m) => m[1]));
  const missing = displayTools.filter((n) => n !== QUIZ_TOOL && !cases.has(n));
  add("T5", "每个展示型工具在 applyToolInput 里有落地分支", body.length > 0 && missing.length === 0,
    body.length === 0 ? ["没能定位 applyToolInput 函数体（改过结构？）"]
      : missing.map((n) => `${n} 没有 case → 参数到达也不动界面`),
    `已覆盖 ${Array.from(cases).join(" / ")}`);
}

// ---------------- T6 形状判据自检（含历史踩坑的参数组合） ----------------
{
  const samples: Array<[string, Record<string, any>, string]> = [
    ["open_acupuncture_app", { initial_view: "back", initial_points: ["LI4"] }, "带 initial_view/initial_points"],
    ["open_acupuncture_app", { initial_view: "front" }, "只有 initial_view"],
    ["show_point", { point_code: "LI4", mode: "compact" }, "point_code + mode"],
    ["highlight_points", { codes: ["LI4"], colors: { LI4: "#f00" } }, "codes + colors"],
    ["trace_meridian", { meridian_id: "LI" }, "meridian_id"],
    ["open_book", { book_id: "zhenjiu_dacheng", volume: 6 }, "book_id + volume"],
    ["open_book", { classic_id: "zhenjiu_dacheng", anchor: "LI4" }, "classic_id + anchor"],
    ["write_analysis_cards", { analysis_type: "annotation", cards: [{ title: "t", content: "c" }] }, "cards + analysis_type"],
    ["answer_question", { question: "q", answer: "a", points: ["LI4"], meridians: ["LI"] }, "常规回答"],
    // 2026-12-01 扫出来的顺序坑：answer_question 带 classic_id 时会被认成 open_book
    ["answer_question", { question: "q", answer: "a", classic_id: "zhenjiu_dacheng" }, "带 classic_id（顺序坑）"],
    ["start_quiz", { topic: "meridian", difficulty: "easy", meridian_id: "LU" }, "topic + meridian_id 限池"],
    ["start_quiz", { topic: "location", codes: ["LI4"] }, "topic + codes 限池"],
  ];
  const bad: string[] = [];
  for (const [want, args, label] of samples) {
    const got = resolveToolName(want, args);
    if (got !== want) bad.push(`${label}：期望 ${want}，解析成 ${got}`);
  }
  add("T6", "参数形状能解析回正确工具（12 组样例）", bad.length === 0, bad,
    `覆盖 ${new Set(samples.map((s) => s[0])).size} 个工具`);
}

// ---------------- T7 回放往返：反推参数必须认回同一个工具 ----------------
{
  const samples: Array<[string, any]> = [
    ["open_acupuncture_app", { app_ready: true, initial_view: "back", initial_points: ["LI4"] }],
    ["show_point", { code: "LI4", name: "合谷", mode: "compact", found: true }],
    ["highlight_points", { highlighted: ["LI4", "ST36"], colors: { LI4: "#f00" } }],
    ["trace_meridian", { meridian_id: "LI", route: [] }],
    ["open_book", { book_id: "zhenjiu_dacheng", volume: 6, anchor: "LI4", highlight_terms: [] }],
    ["write_analysis_cards", { written: true, count: 1, analysis_type: "annotation", cards: [{ title: "t", content: "c" }] }],
    ["answer_question", { question: "q", answer: "a", points: ["LI4"], meridians: ["LI"], classic_id: null, principle: "四关穴" }],
  ];
  const bad: string[] = [];
  for (const [tool, sh] of samples) {
    const build = RESULT_REPLAY[tool];
    if (!build) { bad.push(`${tool} 无回放规则`); continue; }
    const args = build(sh);
    if (!args) { bad.push(`${tool} 对真实返回值反推为 null（判据写窄了）`); continue; }
    const back = resolveToolName(tool, args);
    if (back !== tool) bad.push(`${tool} 反推出的参数被认成 ${back}`);
  }
  add("T7", "回放往返一致（返回值 → 参数 → 工具名）", bad.length === 0, bad, `样例 ${samples.length} 个`);
}

// ---------------- 附：信息项（不参与 pass/fail） ----------------
{
  const noMeta = regs.filter((r) => r.meta === "none").map((r) => r.name);
  add("I1", "既无 UI_META 也无空 meta 的工具（registerAppTool 要求该字段存在）",
    noMeta.length === 0, noMeta, `扫描到工具 ${regs.length} 个`);
  const unusedShape = ["query_point"].filter((n) => shapeOfTool({ code: "LI4" }) !== n);
  add("I2", "查询型工具的参数形状仍可被识别（防御性分支）", unusedShape.length === 0, unusedShape);
}

// ---------------- 输出 ----------------
console.log("\n=== 工具接线审计（静态 + 契约） ===\n");
for (const r of rows) {
  console.log(`${r.ok ? "PASS" : "FAIL"} [${r.id}] ${r.name}${r.note ? `  (${r.note})` : ""}`);
  for (const d of r.detail.slice(0, 12)) console.log(`      · ${d}`);
  if (r.detail.length > 12) console.log(`      · … 另 ${r.detail.length - 12} 条`);
}
const failed = rows.filter((r) => !r.ok);
console.log("\n" + "-".repeat(80));
console.log(`检查 ${rows.length} 项：通过 ${rows.length - failed.length}，失败 ${failed.length}`);
if (failed.length) process.exitCode = 1;
