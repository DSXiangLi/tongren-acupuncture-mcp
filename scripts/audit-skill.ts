/**
 * audit-skill.ts — 技能层静态审计
 *
 * 回答的问题不是「数据对不对」（audit-facts）、也不是「界面读的字段对不对」（audit-ui-binding），
 * 而是：**技能文档教 AI 做的事，服务端/仓库真的支持吗？**
 *
 * 技能是给宿主 AI 读的 Markdown 提示词，没有运行时校验。它一旦教 AI 调用一个
 * 不存在的工具、跑一个不存在的 npm 脚本、或引用一个被删掉的 references 文件，
 * 测试全绿也发现不了（2026-12-01 被问到「技能调用测过吗」时发现的缺口）。
 *
 * 检查项：
 *   K1 每个 skills/<name>/ 都有 SKILL.md
 *   K2 frontmatter 有 name / description，且 name == 目录名
 *   K3 description 长度在 20–200 字（技能列表里要能一眼看懂，又别写成段落）
 *   K4 调用式工具名 `tool(...)` 必须存在于 server/server.ts 的注册表
 *   K5 反引号里的工具名不能是「差一个字母」的拼写错误（编辑距离 1）
 *   K6 SKILL.md 引用的 references/*.md 必须存在
 *   K7 技能里 `npm run x` 的 x 必须在 package.json scripts 里
 *   K8 技能文档不写绝对路径（换台机器就失效）
 *   K9 技能文档不含历史词（已修复 / 当前断点 / TODO）
 *   K10 反向覆盖：每个注册工具至少被一个技能提到（信息项，不判失败）
 *
 * Usage: npx tsx scripts/audit-skill.ts   或   npm run audit:skill
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../server/paths.ts";

type Row = { id: string; name: string; ok: boolean; detail: string[]; note?: string };
const rows: Row[] = [];
const add = (id: string, name: string, ok: boolean, detail: string[] = [], note?: string) =>
  rows.push({ id, name, ok, detail, note });

// SKILLS_DIR 见下方 AUDIT_ROOT / AUDIT_SKILLS_DIR（支持指向副本做负向自检）
const serverSrc = readFileSync(join(PROJECT_ROOT, "server", "server.ts"), "utf-8");
const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf-8"));
/** 审计根：默认仓库真实 skills/；SKILL_AUDIT_ROOT 指向副本时用于负向自检（证明脚本真会报错） */
const AUDIT_ROOT = process.env.SKILL_AUDIT_ROOT ? process.env.SKILL_AUDIT_ROOT : PROJECT_ROOT;
const AUDIT_SKILLS_DIR = join(AUDIT_ROOT, "skills");

/** 服务端注册表：registerAppTool(server, "x") / server.registerTool("x") */
const TOOLS = new Set<string>([
  ...[...serverSrc.matchAll(/registerAppTool\(\s*server\s*,\s*"([^"]+)"/g)].map((m) => m[1]),
  ...[...serverSrc.matchAll(/server\.registerTool\(\s*"([^"]+)"/g)].map((m) => m[1]),
]);

/** 每个技能目录 + 它的全部 md（SKILL.md + references/*.md） */
type Skill = { name: string; dir: string; files: { path: string; text: string }[] };
const skills: Skill[] = [];
if (existsSync(AUDIT_SKILLS_DIR)) {
  for (const d of readdirSync(AUDIT_SKILLS_DIR)) {
    const dir = join(AUDIT_SKILLS_DIR, d);
    if (!statSync(dir).isDirectory()) continue;
    const files: { path: string; text: string }[] = [];
    const skillMd = join(dir, "SKILL.md");
    if (existsSync(skillMd)) files.push({ path: skillMd, text: readFileSync(skillMd, "utf-8") });
    const refs = join(dir, "references");
    if (existsSync(refs)) {
      for (const f of readdirSync(refs)) {
        const p = join(refs, f);
        if (statSync(p).isFile() && f.endsWith(".md")) files.push({ path: p, text: readFileSync(p, "utf-8") });
      }
    }
    skills.push({ name: d, dir, files });
  }
}
const rel = (p: string) => p.slice(AUDIT_ROOT.length + 1).replace(/\\/g, "/");

// ---------------- K1 目录结构 ----------------
const noSkillMd = skills.filter((s) => !existsSync(join(s.dir, "SKILL.md")));
add("K1", "每个 skills/<name>/ 都有 SKILL.md", noSkillMd.length === 0,
  noSkillMd.map((s) => `${s.name}/ 缺 SKILL.md`), `技能 ${skills.length} 个`);

// ---------------- K2/K3 frontmatter ----------------
/**
 * 极简 frontmatter 取值：支持 `description: 一行` 与 YAML 折叠/字面块
 * （`description: >-` 或 `|` + 缩进多行，本项目技能都是这种写法）。
 * 只取顶层 key，块在遇到下一个顶层 key 时结束。
 */
function parseFrontmatter(text: string): { name: string; description: string } {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const lines = fm.split(/\r?\n/);
  const val = (key: string): string => {
    const i = lines.findIndex((l) => new RegExp(`^${key}:`).test(l));
    if (i < 0) return "";
    const inline = lines[i].replace(new RegExp(`^${key}:\\s*`), "").trim();
    if (inline && !/^[>|][+-]?$/.test(inline)) return inline;
    const out: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (/^[A-Za-z_][\w-]*:/.test(lines[j])) break;
      if (lines[j].trim()) out.push(lines[j].trim());
    }
    // 中文按字符计，折叠语义的空格对长度无意义 → 直接拼接
    return out.join("");
  };
  return { name: val("name"), description: val("description") };
}
const fmBad: string[] = [];
const nameBad: string[] = [];
const lenBad: string[] = [];
for (const s of skills) {
  const md = s.files.find((f) => f.path.endsWith("SKILL.md"))?.text ?? "";
  const { name, description } = parseFrontmatter(md);
  if (!name || !description) { fmBad.push(`${s.name}：${!name ? "缺 name" : ""}${!description ? " 缺 description" : ""}`); continue; }
  if (name !== s.name) nameBad.push(`${s.name}：frontmatter name=${name}`);
  const len = [...description].length;
  if (len < 20 || len > 200) lenBad.push(`${s.name}：description ${len} 字（要求 20–200）`);
}
add("K2", "frontmatter 有 name / description 且 name == 目录名", fmBad.length === 0 && nameBad.length === 0,
  [...fmBad, ...nameBad]);
add("K3", "description 长度 20–200 字", lenBad.length === 0, lenBad,
  skills.map((s) => {
    const md = s.files.find((f) => f.path.endsWith("SKILL.md"))?.text ?? "";
    return `${s.name} ${[...parseFrontmatter(md).description].length} 字`;
  }).join(" / "));

// ---------------- K4 调用式工具名 ----------------
const callBad: string[] = [];
const callSeen = new Set<string>();
for (const s of skills) for (const f of s.files) {
  for (const m of f.text.matchAll(/`([a-z][a-z0-9_]*)\s*\(/g)) {
    const name = m[1];
    callSeen.add(name);
    if (!TOOLS.has(name)) callBad.push(`${rel(f.path)} → 调用了不存在的工具 ${name}()`);
  }
}
add("K4", "技能里 `tool(...)` 形式的工具名都在服务端注册表", callBad.length === 0,
  callBad, `注册工具 ${TOOLS.size} 个；被调用式引用 ${callSeen.size} 个`);

// ---------------- K5 拼写近似（编辑距离 1） ----------------
function lev1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}
const tol = Object.keys(pkg.scripts ?? {}).join(" ");
const nearBad: string[] = [];
for (const s of skills) for (const f of s.files) {
  // 反引号里既可能是 `name`，也可能是 `name(args)` —— 两种形态都要看
  for (const m of f.text.matchAll(/`([a-z][a-z0-9_]*)(?:\([^`]*\))?`/g)) {
    const tok = m[1];
    if (TOOLS.has(tok)) continue;
    const near = [...TOOLS].find((t) => lev1(t, tok));
    // 只报「像工具名但拼错」：DB 表名/列名（point_categories、source_name）与工具名距离远，不会误报
    if (near && !tok.includes(".")) nearBad.push(`${rel(f.path)} → \`${tok}\` 疑似 ${near} 的拼写错误`);
  }
}
add("K5", "反引号里的工具名没有「差一个字母」的拼写错误", nearBad.length === 0, nearBad);

// ---------------- K6 references 引用存在 ----------------
const refBad: string[] = [];
for (const s of skills) for (const f of s.files) {
  for (const m of f.text.matchAll(/references\/[\w.\-]+\.md/g)) {
    if (!existsSync(join(s.dir, m[0]))) refBad.push(`${rel(f.path)} → 引用不存在的 ${m[0]}`);
  }
}
add("K6", "引用的 references/*.md 都存在", refBad.length === 0, refBad);

// ---------------- K7 npm 脚本存在 ----------------
const scriptBad: string[] = [];
for (const s of skills) for (const f of s.files) {
  for (const m of f.text.matchAll(/npm run ([a-z0-9:\-]+)/g)) {
    if (!(m[1] in (pkg.scripts ?? {}))) scriptBad.push(`${rel(f.path)} → npm run ${m[1]}（package.json 无此脚本）`);
  }
}
add("K7", "技能里 `npm run x` 的脚本都存在", scriptBad.length === 0, scriptBad,
  `scripts ${Object.keys(pkg.scripts ?? {}).length} 个`);

// ---------------- K8 绝对路径 ----------------
const absBad: string[] = [];
for (const s of skills) for (const f of s.files) {
  for (const m of f.text.match(/(?:[A-Za-z]:\\|\/Users\/|\/home\/|file:\/\/)/g) ?? []) {
    absBad.push(`${rel(f.path)} → 出现绝对路径 ${m}`);
  }
}
add("K8", "技能文档不写绝对路径（换机器就失效）", absBad.length === 0, absBad);

// ---------------- K9 历史词（提示，不判失败） ----------------
const histBad: string[] = [];
for (const s of skills) for (const f of s.files) {
  for (const w of ["已修复", "当前断点", "TODO", "TBD"]) {
    if (f.text.includes(w)) histBad.push(`${rel(f.path)} → 含历史词「${w}」`);
  }
}
add("K9", "技能文档不含历史词（已修复 / 当前断点 / TODO）", histBad.length === 0, histBad);

// ---------------- K10 反向覆盖（信息项） ----------------
const allText = skills.flatMap((s) => s.files.map((f) => f.text)).join("\n");
const unmentioned = [...TOOLS].filter((t) => !allText.includes(t));
add("K10", "每个注册工具至少被一个技能提到", true,
  unmentioned.map((t) => `${t} 未被任何技能提及（不影响正确性，但 AI 可能想不起来用它）`),
  `${TOOLS.size - unmentioned.length}/${TOOLS.size} 有说明`);

// ---------------- 输出 ----------------
console.log("\n=== 技能层静态审计 ===\n");
for (const r of rows) {
  console.log(`${r.ok ? "PASS" : "FAIL"} [${r.id}] ${r.name}${r.note ? `  (${r.note})` : ""}`);
  for (const d of r.detail.slice(0, 12)) console.log(`      · ${d}`);
  if (r.detail.length > 12) console.log(`      · … 另 ${r.detail.length - 12} 条`);
}
const failedRows = rows.filter((r) => !r.ok);
console.log("\n" + "-".repeat(80));
console.log(`检查 ${rows.length} 项：通过 ${rows.length - failedRows.length}，失败 ${failedRows.length}`);
if (failedRows.length) process.exitCode = 1;
