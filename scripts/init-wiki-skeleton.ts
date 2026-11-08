/**
 * init-wiki-skeleton.ts — 从 SQLite 生成 wiki 骨架页面
 * 1. 为每穴生成 points/{code}-{name}.md（基本信息，无古籍内容）
 * 2. 为 14 经生成 meridians/{id}-{name}.md
 * 3. 为 9 穴类生成 categories/{name}.md
 * 4. 生成 INDEX.md
 * Usage: npx tsx scripts/init-wiki-skeleton.ts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { getDB, queryAll, queryOne, closeDB } from "../server/db.ts";

const WIKI_DIR = join(process.cwd(), "wiki");

function safeFileName(s: string): string {
  return s.replace(/\//g, "-").replace(/\s+/g, "");
}

async function main() {
  const db = await getDB();
  mkdirSync(join(WIKI_DIR, "points"), { recursive: true });
  mkdirSync(join(WIKI_DIR, "meridians"), { recursive: true });
  mkdirSync(join(WIKI_DIR, "categories"), { recursive: true });

  // 1. Generate point pages
  const points = queryAll(db, "SELECT * FROM points ORDER BY meridian_id, point_index") as any[];
  let pointCount = 0;
  for (const p of points) {
    const cats = queryAll(db, "SELECT category FROM point_categories WHERE point_code = ?", [p.code]) as any[];
    const catList = cats.map((c) => c.category).join(", ");
    const loc = queryOne(db, "SELECT region FROM location_facts WHERE point_code = ?", [p.code]);
    const meridian = queryOne(db, "SELECT name FROM meridians WHERE id = ?", [p.meridian_id]);
    const meridianName = meridian?.name ?? p.meridian_id;
    const isExtra = p.catalog === "extra" || p.meridian_id.startsWith("EX");
    const meridianLink = isExtra
      ? meridianName
      : `[[meridians/${p.meridian_id}-${meridianName}|${meridianName}]]`;

    const content = `---
type: point
code: ${p.code}
name: ${p.name}
pinyin: ${p.pinyin ?? ""}
meridian: ${p.meridian_id}
categories: [${catList}]
region: ${loc?.region ?? p.region ?? ""}
bilateral: ${p.bilateral === 1}
catalog: ${p.catalog}
---

# ${p.name} ${p.code}

## 基本信息

- **归经**：${meridianLink}${p.point_index ? ` 第${p.point_index}穴` : ""}
${catList ? `- **穴类**：${cats.map((c) => `[[categories/${c.category}|${c.category}]]`).join("、")}` : "- **穴类**：—"}
- **定位**：${loc?.region ?? p.region ?? ""}（GB/T 12346-2021${p.standard_clause ? ` §${p.standard_clause}` : ""}）

## 3D 位置

${p.pos_x !== null ? `- 坐标：[${p.pos_x.toFixed(6)}, ${p.pos_y.toFixed(6)}, ${p.pos_z.toFixed(6)}]` : "- 坐标：待导入"}
- 区域：${p.region ?? "—"}
${p.position_provenance ? `- 来源：${p.position_provenance}` : ""}

## 主治

（待古籍编译填充）

## 古籍记载

（待古籍编译填充）

## 配伍

（待配穴数据填充）

## 神经解剖

（待神经节段数据填充）
`;
    const fileName = `${p.code}-${p.name}.md`;
    writeFileSync(join(WIKI_DIR, "points", safeFileName(fileName)), content);
    pointCount++;
  }
  console.log(`[wiki] Generated ${pointCount} point pages`);

  // 2. Generate meridian pages
  const meridians = queryAll(db, "SELECT * FROM meridians ORDER BY hour, id") as any[];
  const meridianNameMap: Record<string, string> = {};
  for (const m of meridians) meridianNameMap[m.id] = m.name;
  let meridianCount = 0;
  for (const m of meridians) {
    const mPoints = queryAll(db,
      "SELECT code, name FROM points WHERE meridian_id = ? AND catalog = 'standard' ORDER BY point_index", [m.id]) as any[];
    const pointLinks = mPoints.map((p) => `[[points/${p.code}-${p.name}|${p.name}]]`).join(" → ");

    const pairedLink = m.paired_id && meridianNameMap[m.paired_id]
      ? `- 表里经：[[meridians/${m.paired_id}-${meridianNameMap[m.paired_id]}|${meridianNameMap[m.paired_id]}]]`
      : "";

    const content = `---
type: meridian
code: ${m.id}
name: ${m.name}
polarity: ${m.polarity ?? ""}
hour: ${m.hour ?? ""}
branch: ${m.branch ?? ""}
paired: ${m.paired_id ?? ""}
next: ${m.next_id ?? ""}
---

# ${m.name}

## 经脉循行

${m.origin ? `起于${m.origin}，属${m.belonging}，络${m.connection}。` : ""}

（待《灵枢·经脉》编译填充）

## 属络关系

- 属：${m.belonging ?? "—"} / 络：${m.connection ?? "—"}
${pairedLink}

## 穴位序列（${mPoints.length}穴）

${pointLinks}

## 穴序歌

（待古籍编译填充）

## 相关原理

（待编译填充）
`;
    const fileName = `${m.id}-${m.name}.md`;
    writeFileSync(join(WIKI_DIR, "meridians", safeFileName(fileName)), content);
    meridianCount++;
  }
  console.log(`[wiki] Generated ${meridianCount} meridian pages`);

  // 3. Generate category pages
  const categories = queryAll(db, "SELECT DISTINCT category FROM point_categories ORDER BY category") as any[];
  let catCount = 0;
  for (const c of categories) {
    const catPoints = queryAll(db,
      `SELECT p.code, p.name, p.meridian_id FROM points p
       JOIN point_categories c ON p.code = c.point_code
       WHERE c.category = ? ORDER BY p.meridian_id, p.point_index`, [c.category]) as any[];
    const pointLinks = catPoints.map((p) => `[[points/${p.code}-${p.name}|${p.code} ${p.name}]]`).join("、");

    const content = `---
type: category
name: ${c.category}
count: ${catPoints.length}
---

# ${c.category}

## 定义

（待编译填充）

## 成员穴位（${catPoints.length}穴）

${pointLinks}

## 临床意义

（待编译填充）

## 出处

（待古籍编译填充）
`;
    writeFileSync(join(WIKI_DIR, "categories", `${c.category}.md`), content);
    catCount++;
  }
  console.log(`[wiki] Generated ${catCount} category pages`);

  // 4. Generate INDEX.md
  const indexLines: string[] = [];
  indexLines.push("# 中医针灸知识库索引\n");
  indexLines.push(`> 自动生成，勿手工编辑。运行 \`npx tsx scripts/init-wiki-skeleton.ts\` 重建。`);
  indexLines.push(`> 数据来源：GB/T 12346-2021 + 《针灸大成》+ tcm-3d + meridian-atlas\n`);

  // Points by meridian
  indexLines.push(`## 穴位（${points.length}）\n`);
  const meridianGroups: Record<string, any[]> = {};
  for (const p of points) {
    if (!meridianGroups[p.meridian_id]) meridianGroups[p.meridian_id] = [];
    meridianGroups[p.meridian_id].push(p);
  }
  for (const m of meridians) {
    const mPoints = meridianGroups[m.id] || [];
    if (mPoints.length === 0) continue;
    indexLines.push(`### ${m.name}（${mPoints.length}穴）\n`);
    for (const p of mPoints) {
      const cats = queryAll(db, "SELECT category FROM point_categories WHERE point_code = ?", [p.code]) as any[];
      const catStr = cats.map((c) => c.category).join("/");
      const brief = catStr ? ` [${catStr}]` : "";
      indexLines.push(`- [[points/${p.code}-${p.name}|${p.code} ${p.name}]]${brief}`);
    }
    indexLines.push("");
  }

  // Extra points
  const extras = points.filter((p) => p.catalog === "extra");
  if (extras.length > 0) {
    indexLines.push(`### 奇穴（${extras.length}穴）\n`);
    for (const p of extras) {
      indexLines.push(`- [[points/${p.code}-${p.name}|${p.code} ${p.name}]]`);
    }
    indexLines.push("");
  }

  // Meridians
  indexLines.push(`## 经络（${meridians.length}）\n`);
  for (const m of meridians) {
    indexLines.push(`- [[meridians/${m.id}-${m.name}|${m.name}]] — ${m.polarity ?? ""}${m.hour ? ` ${m.hour}时` : ""}`);
  }
  indexLines.push("");

  // Categories
  indexLines.push(`## 穴类（${categories.length}）\n`);
  for (const c of categories) {
    const count = queryOne(db, "SELECT COUNT(*) as n FROM point_categories WHERE category = ?", [c.category]);
    indexLines.push(`- [[categories/${c.category}|${c.category}]] — ${count?.n ?? 0}穴`);
  }
  indexLines.push("");

  indexLines.push("## 配穴原理\n");
  indexLines.push("（待编译填充）\n");

  indexLines.push("## 症状\n");
  indexLines.push("（待编译填充）\n");

  indexLines.push("## 古籍\n");
  indexLines.push("（待编译填充）\n");

  writeFileSync(join(WIKI_DIR, "INDEX.md"), indexLines.join("\n"));
  console.log(`[wiki] Generated INDEX.md (${points.length} points indexed)`);

  await closeDB();
  console.log("\nWiki skeleton complete.");
}

main().catch((e) => { console.error(e); process.exit(1); });
