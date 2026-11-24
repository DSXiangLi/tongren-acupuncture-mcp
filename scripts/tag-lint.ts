/**
 * tag-lint.ts — 打标校验
 *
 * 按 docs/design/18-数据打标规范.md 的规则检查 wiki 页面：
 *   R1 front-matter 必填字段
 *   R2 tags 必须在受控词表内（且 ≤20 个）
 *   R3 sources 必须在 src 词表内
 *   R4 review 与 confidence 组合合法
 *   R5 内容页至少 1 个内联引用 ^[src.xxx@locator]
 *   R6 内联引用的 src 必须在本页 sources 声明
 *   R7 许可一致性（不可分发来源不能标 lic.cc0 等可分发许可）
 *   R8 归档锚点唯一
 *
 * Usage:
 *   npx tsx scripts/tag-lint.ts           报告（退出码 0）
 *   npx tsx scripts/tag-lint.ts --strict  有错误则退出码 1（接入 CI 时用）
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const WIKI = join(ROOT, "wiki");
const VOCAB_PATH = join(ROOT, "data", "tags", "vocab.json");
const STRICT = process.argv.includes("--strict");

const vocab = JSON.parse(readFileSync(VOCAB_PATH, "utf-8")) as Record<string, any>;
const SRC = vocab.src as Record<string, any>;
const LIC = vocab.lic as Record<string, any>;

const allowedTags = new Set<string>();
for (const ns of Object.keys(vocab)) {
  if (ns === "version" || ns === "syntax") continue;
  for (const key of Object.keys(vocab[ns])) {
    if (key.startsWith("_")) continue;
    allowedTags.add(`${ns}.${key}`);
    for (const sub of Object.keys(vocab[ns][key] ?? {})) {
      if (sub !== "label") allowedTags.add(`${ns}.${key}.${sub}`);
    }
  }
}

const REQUIRED: Record<string, string[]> = {
  point: ["type", "code", "name", "tags", "sources", "evidence", "confidence", "review", "license"],
  meridian: ["type", "code", "name", "tags", "sources", "review", "license"],
  category: ["type", "name", "tags", "sources", "review", "license"],
  symptom: ["type", "name", "tags", "sources", "review", "license"],
  principle: ["type", "name", "tags", "sources", "review", "license"],
  classic: ["type", "source_id", "license", "immutable"],
};
const CONTENT_TYPES = new Set(["point", "meridian", "category", "symptom", "principle"]);

interface Issue { rule: string; page: string; detail: string }
const issues: Issue[] = [];
const add = (rule: string, page: string, detail: string) => issues.push({ rule, page, detail });

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".md")) out.push(p);
  }
  return out;
}

function parseFrontMatter(text: string): { fm: Record<string, string>; body: string } {
  const fm: Record<string, string> = {};
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm, body: text };
  for (const line of m[1].split(/\r?\n/)) {
    const mm = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (mm) fm[mm[1]] = mm[2].trim();
  }
  return { fm, body: text.slice(m[0].length) };
}

const list = (v?: string): string[] =>
  (v ?? "").replace(/^\[|\]$/g, "").split(",").map((s) => s.trim()).filter(Boolean);

const pages = walk(WIKI).filter((p) => !p.endsWith("INDEX.md") && !p.endsWith("AGENTS.md"));
let taggedPages = 0, citedPages = 0;
const stats = { total: pages.length };

for (const file of pages) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const { fm, body } = parseFrontMatter(readFileSync(file, "utf-8"));
  const type = fm.type ?? "";

  // R1
  const required = REQUIRED[type];
  if (required) {
    const missing = required.filter((k) => !fm[k] || fm[k] === "[]");
    if (missing.length) add("R1 必填字段缺失", rel, missing.join(", "));
  } else if (!type) {
    add("R1 缺 type", rel, "无 front-matter 或 type 为空");
  }

  // R2
  const tags = list(fm.tags);
  if (tags.length) taggedPages++;
  if (tags.length > 20) add("R2 标签过多", rel, `${tags.length} 个（上限 20）`);
  for (const t of tags) {
    if (!allowedTags.has(t)) add("R2 未注册标签", rel, t);
  }

  // R3
  const sources = list(fm.sources);
  for (const s of sources) {
    if (!(s in SRC)) add("R3 未注册来源", rel, s);
  }

  // R4
  const review = fm.review ?? "";
  const confidence = (fm.confidence ?? "").toLowerCase();
  if (review && !["qc.draft", "qc.machine", "qc.human", "qc.expert", "qc.conflict", "qc.stale", "qc.deprecated", ""].includes(review)) {
    add("R4 review 非法", rel, review);
  }
  if (review === "qc.machine" && confidence === "high") {
    add("R4 机生成不许 high", rel, "review=qc.machine + confidence=high");
  }
  if (confidence && !["low", "medium", "high"].includes(confidence)) {
    add("R4 confidence 非法", rel, confidence);
  }

  // R5 / R6
  const cites = [...body.matchAll(/\^\[([a-z][a-z0-9-]*\.[A-Za-z0-9.\-]+)@([^\]]+)\]/g)];
  if (cites.length) citedPages++;
  if (CONTENT_TYPES.has(type) && cites.length === 0) {
    add("R5 无内联引用", rel, "内容页至少 1 个 ^[src.x@locator]");
  }
  for (const c of cites) {
    const src = c[1];
    if (!(src in SRC)) add("R6 引用未注册来源", rel, src);
    else if (sources.length && !sources.includes(src)) add("R6 引用未在 sources 声明", rel, src);
  }

  // R7
  const lic = fm.license;
  if (lic && lic in LIC) {
    const permissive = LIC[lic]?.redistributable === true;
    if (permissive) {
      const bad = sources.filter((s) => SRC[s]?.redistributable === false);
      if (bad.length) add("R7 许可不一致", rel, `${lic} 但含不可分发来源 ${bad.join(",")}`);
    }
  }
}

// R8 归档锚点唯一
const ARCHIVE = join(ROOT, "data", "archive");
for (const file of walk(ARCHIVE)) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const anchors = [...readFileSync(file, "utf-8").matchAll(/<!--\s*@([A-Za-z0-9.\-:]+)\s*-->/g)].map((m) => m[1]);
  const seen = new Set<string>();
  for (const a of anchors) {
    if (seen.has(a)) add("R8 锚点重复", rel, a);
    seen.add(a);
  }
}

// ---- 报告 ----
const byRule = new Map<string, Issue[]>();
for (const i of issues) {
  if (!byRule.has(i.rule)) byRule.set(i.rule, []);
  byRule.get(i.rule)!.push(i);
}
console.log("\n=== 打标校验 ===\n");
console.log(`扫描页面 ${stats.total} 个；带 tags ${taggedPages} 个；有内联引用 ${citedPages} 个`);
console.log(`问题合计 ${issues.length} 条\n`);
for (const [rule, list_] of [...byRule.entries()].sort()) {
  console.log(`${rule}: ${list_.length} 条`);
  for (const i of list_.slice(0, 3)) console.log(`    ${i.page} → ${i.detail}`);
  if (list_.length > 3) console.log(`    …另有 ${list_.length - 3} 条`);
}
if (issues.length === 0) console.log("全部通过。\n");
process.exit(STRICT && issues.length ? 1 : 0);
