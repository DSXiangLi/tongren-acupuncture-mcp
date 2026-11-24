/**
 * compile-relations.ts — 编译知识关系图（穴位↔症状↔原理↔配伍↔经络）
 *
 * 扫描 wiki/principles、wiki/symptoms 的 wikilink，结合 DB 的
 * meridians.paired_id（表里经）与 combinations（配伍），生成
 * data/relations.json。Server 将其注册为 data://relations resource，
 * App 启动时一次性加载（免授权），前端建 Map 后关系跳转零网络往返。
 *
 * Usage: npx tsx scripts/compile-relations.ts
 */
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import initSqlJs from "sql.js";
import { toSimp } from "./lib/chinese.ts";

const ROOT = process.cwd();
const WIKI_DIR = join(ROOT, "wiki");
const DATA_DIR = join(ROOT, "data");

interface DiseaseRef {
  id: string;
  name: string;
  /** 简体名（古籍病名多为繁体，UI 展示与搜索都用这个，避免「中风」查不到「中風」） */
  nameSimp: string;
  pattern?: string;
  sourceName?: string;
  points: ComboPoint[];
}

interface Relations {
  symptoms: Record<string, { name: string; points: string[] }>;
  principles: Record<string, { name: string; points: string[]; category?: string }>;
  pointRelations: Record<string, PointRelations>;
  /** 古籍病名索引（DB combinations，按 id 保留每一方） */
  diseases: DiseaseRef[];
}

interface ComboPoint { code: string; role: string }
interface ComboRef {
  id: string;
  name: string;
  disease?: string;
  pattern?: string;
  sourceName?: string;
  points: ComboPoint[];       // 含本穴，role 标明主穴/配穴/复刺/古籍
}
interface PointRelations {
  meridian: string;
  pairedMeridian?: string;
  principles: string[];       // 该穴涉及的原理
  combinations: ComboRef[];   // 配伍（含自己的组方）
  indications: string[];      // 该穴主治的症状（反向索引）
}

/**
 * 从 markdown 提取指定前缀的 wikilink 目标，映射为穴位 code。
 * wikilink 目标形如 "LI4-合谷"、"EX-HN5-太阳"（奇穴 code 含连字符），
 * 不能简单 split("-")，须用 fileName → code 映射精确匹配。
 */
function extractWikilinks(content: string, prefix: string, fileNameToCode: Map<string, string>): string[] {
  const re = new RegExp(`\\[\\[${prefix}\\/([^\\]|]+)`, "g");
  const out: string[] = [];
  let m;
  while ((m = re.exec(content)) !== null) {
    const target = m[1].trim();
    const code = fileNameToCode.get(target);
    if (code && !out.includes(code)) out.push(code);
  }
  return out;
}

/** 解析 frontmatter 里的 points: [...] 数组 */
function parseFrontmatterPoints(content: string): string[] {
  const m = content.match(/^points:\s*\[([^\]]*)\]/m);
  if (!m) return [];
  return m[1].split(",").map((s) => s.trim().replace(/["']/g, "")).filter(Boolean);
}

function parseFrontmatterName(content: string): string {
  const m = content.match(/^name:\s*(.+)$/m);
  return m ? m[1].trim() : "";
}

function parseFrontmatterCategory(content: string): string {
  const m = content.match(/^category:\s*(.+)$/m);
  return m ? m[1].trim() : "";
}

async function main(): Promise<void> {
  const relations: Relations = { symptoms: {}, principles: {}, pointRelations: {}, diseases: [] };

  // ---- 0. 从 DB 构建 fileName → code 映射（处理奇穴 code 含连字符的情况） ----
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(join(DATA_DIR, "tcm.db")));
  const fileNameToCode = new Map<string, string>();
  const ptAllRes = db.exec("SELECT code, name FROM points");
  if (ptAllRes[0]) {
    for (const row of ptAllRes[0].values) {
      const [code, name] = row as [string, string];
      fileNameToCode.set(`${code}-${name}`, code);
    }
  }

  // ---- 1. 原理页面：principle → points，同时建立 point → principles 反向 ----
  const principlesDir = join(WIKI_DIR, "principles");
  if (existsSync(principlesDir)) {
    for (const f of readdirSync(principlesDir)) {
      if (!f.endsWith(".md")) continue;
      const content = readFileSync(join(principlesDir, f), "utf-8").replace(/\r\n/g, "\n");
      const name = parseFrontmatterName(content) || f.replace(".md", "");
      const frontmatterPts = parseFrontmatterPoints(content);
      const bodyPts = extractWikilinks(content, "points", fileNameToCode);
      const points = [...new Set([...frontmatterPts, ...bodyPts])];
      relations.principles[name] = {
        name,
        points,
        category: parseFrontmatterCategory(content),
      };
      for (const p of points) {
        const pr = (relations.pointRelations[p] ??= { meridian: "", principles: [], combinations: [], indications: [] });
        if (!pr.principles.includes(name)) pr.principles.push(name);
      }
    }
  }

  // ---- 2. 症状页面：symptom → points，同时建立 point → indications 反向 ----
  const symptomsDir = join(WIKI_DIR, "symptoms");
  if (existsSync(symptomsDir)) {
    for (const f of readdirSync(symptomsDir)) {
      if (!f.endsWith(".md")) continue;
      const content = readFileSync(join(symptomsDir, f), "utf-8").replace(/\r\n/g, "\n");
      const name = parseFrontmatterName(content) || f.replace(".md", "");
      const points = extractWikilinks(content, "points", fileNameToCode);
      relations.symptoms[name] = { name, points };
      for (const p of points) {
        const pr = (relations.pointRelations[p] ??= { meridian: "", principles: [], combinations: [], indications: [] });
        if (!pr.indications.includes(name)) pr.indications.push(name);
      }
    }
  }

  // ---- 3. DB：meridian + pairedMeridian（表里经）+ combinations（配伍） ----
  // 经络 → 表里经
  const merRes = db.exec("SELECT id, paired_id FROM meridians");
  const pairedMap: Record<string, string> = {};
  if (merRes[0]) {
    for (const row of merRes[0].values) {
      const [id, paired] = row as [string, string | null];
      if (paired) pairedMap[id] = paired;
    }
  }

  // 穴位 → 经络
  const ptMerRes = db.exec("SELECT code, meridian_id FROM points");
  if (ptMerRes[0]) {
    for (const row of ptMerRes[0].values) {
      const [code, meridian] = row as [string, string];
      const pr = (relations.pointRelations[code] ??= { meridian: "", principles: [], combinations: [], indications: [] });
      pr.meridian = meridian;
      if (pairedMap[meridian]) pr.pairedMeridian = pairedMap[meridian];
    }
  }

  // 配伍：combination → points（带 role），反推 point → combination
  // 关键：按 id 去重而不是按 name —— 否则同名同方（如"小便不通"两版）会被合并丢掉一版
  const comboRes = db.exec("SELECT id, name, disease, pattern, source_name FROM combinations");
  const combos: Array<{ id: string; name: string; disease?: string; pattern?: string; sourceName?: string; points: ComboPoint[] }> = [];
  if (comboRes[0]) {
    for (const row of comboRes[0].values) {
      const [id, name, disease, pattern, sourceName] = row as [string, string, string | null, string | null, string | null];
      const cpRes = db.exec("SELECT point_code, role FROM combination_points WHERE combination_id = ?", [id]);
      const points: ComboPoint[] = cpRes[0]
        ? cpRes[0].values.map((r) => ({ code: r[0] as string, role: (r[1] as string) ?? "main" }))
        : [];
      combos.push({ id, name, disease: disease ?? undefined, pattern: pattern ?? undefined, sourceName: sourceName ?? undefined, points });
    }
  }
  for (const combo of combos) {
    relations.diseases.push({
      id: combo.id, name: combo.name,
      nameSimp: toSimp(combo.name),
      pattern: combo.pattern ? toSimp(combo.pattern) : undefined,
      sourceName: combo.sourceName, points: combo.points,
    });
    for (const p of combo.points) {
      const pr = (relations.pointRelations[p.code] ??= { meridian: "", principles: [], combinations: [], indications: [] });
      if (!pr.combinations.some((c) => c.id === combo.id)) {
        pr.combinations.push({
          id: combo.id, name: combo.name, disease: combo.disease, pattern: combo.pattern,
          sourceName: combo.sourceName, points: combo.points,
        });
      }
    }
  }

  db.close();

  // ---- 4. 输出 ----
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(join(DATA_DIR, "relations.json"), JSON.stringify(relations, null, 2));
  console.log(`[relations] 编译完成：`);
  console.log(`  symptoms: ${Object.keys(relations.symptoms).length}`);
  console.log(`  principles: ${Object.keys(relations.principles).length}`);
  console.log(`  pointRelations: ${Object.keys(relations.pointRelations).length}`);
  console.log(`  diseases: ${relations.diseases.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
