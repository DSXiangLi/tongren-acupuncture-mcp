/**
 * compile-wiki.ts — 编译古籍原文到 wiki 页面（字典匹配 + 规则，Layer 1）
 * 1. 读 wiki/sources/zhenjiu_dajeng/vol6.md，按 anchor 拆分为每个穴位的古籍记载
 * 2. 更新 wiki/points/{code}-{name}.md 的古籍记载段落
 * 3. 读 wiki/sources/classics_songs.md，更新 wiki/meridians/ 的穴序歌段落
 * 4. 读 wiki/sources/lingshu/jingmai.md，更新 wiki/meridians/ 的循行段落
 * 5. 读 wiki/sources/lingshu/luo-vessels.md，更新相关穴位页面
 *
 * Usage: npx tsx scripts/compile-wiki.ts
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getDB, queryAll, closeDB } from "../server/db.ts";

const ROOT = process.cwd();
const WIKI = join(ROOT, "wiki");

interface IndicationEntry {
  code: string;
  pdfPage: number;
  printedLeaf: string;
  excerpt: string;
  summary: string;
  note: string;
}

function parseVol6(source: string): Map<string, IndicationEntry> {
  const map = new Map<string, IndicationEntry>();
  // Match: <!-- anchor: CODE | page:N -->\n### CODE（printedLeaf）\n\n> excerpt\n\n白话摘要：summary\n\n校勘说明：note
  const entryRegex = /<!--\s*anchor:\s*(\w+)\s*\|\s*page:(\d+)\s*-->\n###\s*\S+（([^）]+)）\n\n>\s*([^\n]+)\n\n白话摘要：([^\n]+)\n\n(?:校勘说明：([^\n]+)\n\n)?/g;
  let match;
  while ((match = entryRegex.exec(source)) !== null) {
    map.set(match[1], {
      code: match[1],
      pdfPage: parseInt(match[2]),
      printedLeaf: match[3],
      excerpt: match[4],
      summary: match[5],
      note: match[6] ?? "",
    });
  }
  return map;
}

interface Song { text: string; url: string; note?: string }

function parseSongs(source: string): Map<string, Song> {
  const map = new Map<string, Song>();
  // Match: <!-- anchor: meridian-CODE -->\n## name\n\n> text\n\n出处：url\n\n注：note
  const entryRegex = /<!--\s*anchor:\s*meridian-(\w+)\s*-->\n##\s*([^\n]+)\n\n>\s*([^\n]+)\n\n出处：([^\n]+)\n\n(?:注：([^\n]+)\n\n)?/g;
  let match;
  while ((match = entryRegex.exec(source)) !== null) {
    map.set(match[1], { text: match[3], url: match[4], note: match[5] });
  }
  return map;
}

interface JingmaiSection { label: string; summary: string; pointIds: string[] }

function parseJingmai(source: string): Map<string, { origin: string; belonging: string; connection: string; junction: string; sections: JingmaiSection[]; note?: string }> {
  const map = new Map<string, any>();
  // Match: <!-- anchor: meridian-CODE -->\n## name\n\n起于：origin，属belonging，络connection。\n\n交接：junction\n\n### 循行分段\n\n1. **label**：summary\n   经穴：ids\n...
  const entryRegex = /<!--\s*anchor:\s*meridian-(\w+)\s*-->\n##\s*([^\n]+)\n\n起于：([^，]+)，属([^，]+)，络([^。]+)。\n\n(?:交接：([^\n]+)\n\n)?###\s*循行分段\n\n([\s\S]*?)(?:\n> ([^\n]+)\n\n)?(?:<!--|$)/g;
  let match;
  while ((match = entryRegex.exec(source)) !== null) {
    const [, code, , origin, belonging, connection, junction, sectionsText, note] = match;
    const sections: JingmaiSection[] = [];
    const secRegex = /\d+\.\s*\*\*([^*]+)\*\*：([^\n]+)(?:\n\s+经穴：([^\n]+))?/g;
    let secMatch;
    while ((secMatch = secRegex.exec(sectionsText)) !== null) {
      const pointIds = secMatch[3] ? secMatch[3].split(", ").filter(Boolean) : [];
      sections.push({ label: secMatch[1], summary: secMatch[2], pointIds });
    }
    map.set(code, { origin, belonging, connection, junction: junction ?? "", sections, note: note ?? undefined });
  }
  return map;
}

function updatePointPage(point: any, db: any, indicationMap: Map<string, IndicationEntry>): string | null {
  const filePath = join(WIKI, "points", `${point.code}-${point.name}.md`);
  if (!existsSync(filePath)) return null;
  let content = readFileSync(filePath, "utf-8");

  const entry = indicationMap.get(point.code);
  if (!entry) return null;

  // Replace the "## 古籍记载\n\n（待古籍编译填充）" section
  const classicSection = `## 古籍记载

### 《针灸大成》卷六·${entry.printedLeaf}

> ${entry.excerpt}

白话：${entry.summary}
出处：[[sources/zhenjiu_dajeng/vol6#${point.code}|原文]]`;

  content = content.replace(
    /## 古籍记载\n\n（待古籍编译填充）/,
    classicSection
  );

  // Also update 主治 section with summary if it's still placeholder
  if (content.includes("## 主治\n\n（待古籍编译填充）")) {
    content = content.replace(
      /## 主治\n\n（待古籍编译填充）/,
      `## 主治\n\n${entry.summary}`
    );
  }

  writeFileSync(filePath, content);
  return point.code;
}

function updateMeridianPage(meridian: any, songMap: Map<string, Song>, jingmaiMap: Map<string, any>): string | null {
  const safeName = meridian.name.replace(/\//g, "-");
  const filePath = join(WIKI, "meridians", `${meridian.id}-${safeName}.md`);
  if (!existsSync(filePath)) return null;
  let content = readFileSync(filePath, "utf-8");

  const song = songMap.get(meridian.id);
  const jingmai = jingmaiMap.get(meridian.id);

  // Update 循行 section
  if (jingmai) {
    let sectionsText = jingmai.sections.map((s: JingmaiSection, i: number) =>
      `${i + 1}. **${s.label}**：${s.summary}${s.pointIds.length > 0 ? `\n   经穴：${s.pointIds.join(", ")}` : ""}`
    ).join("\n");

    const xunxingSection = `## 经脉循行

${jingmai.origin ? `起于${jingmai.origin}，属${jingmai.belonging}，络${jingmai.connection}。` : ""}

${jingmai.junction ? `交接：${jingmai.junction}\n\n` : ""}**分段**（《灵枢·经脉》）：
${sectionsText}

详见：[[sources/lingshu/jingmai#meridian-${meridian.id}|原文]]${jingmai.note ? `\n\n> ${jingmai.note}` : ""}`;

    content = content.replace(
      /## 经脉循行\n\n[\s\S]*?(?=## )/,
      xunxingSection + "\n\n"
    );
  }

  // Update 穴序歌 section
  if (song) {
    const songSection = `## 穴序歌

> ${song.text}

出处：${song.url}${song.note ? `\n注：${song.note}` : ""}`;

    content = content.replace(
      /## 穴序歌\n\n（待古籍编译填充）/,
      songSection
    );
  }

  writeFileSync(filePath, content);
  return meridian.id;
}

async function main() {
  console.log("=== Compiling wiki from classics ===\n");

  // 1. Parse and compile vol6 (针灸大成·卷六) into point pages
  const vol6Source = readFileSync(join(WIKI, "sources", "zhenjiu_dajeng", "vol6.md"), "utf-8");
  const indicationMap = parseVol6(vol6Source);
  console.log(`[compile] Parsed ${indicationMap.size} indication entries from vol6`);

  const db = await getDB();
  const points = queryAll(db, "SELECT * FROM points ORDER BY meridian_id, point_index") as any[];

  let pointUpdated = 0;
  for (const p of points) {
    const result = updatePointPage(p, db, indicationMap);
    if (result) pointUpdated++;
  }
  console.log(`[compile] Updated ${pointUpdated}/${points.length} point pages with classics data`);

  // 2. Compile songs and jingmai into meridian pages
  const songsSource = readFileSync(join(WIKI, "sources", "classics_songs.md"), "utf-8");
  const songMap = parseSongs(songsSource);
  console.log(`[compile] Parsed ${songMap.size} songs`);

  const jingmaiSource = readFileSync(join(WIKI, "sources", "lingshu", "jingmai.md"), "utf-8");
  const jingmaiMap = parseJingmai(jingmaiSource);
  console.log(`[compile] Parsed ${jingmaiMap.size} jingmai entries`);

  const meridians = queryAll(db, "SELECT * FROM meridians ORDER BY hour, id") as any[];
  let meridianUpdated = 0;
  for (const m of meridians) {
    const result = updateMeridianPage(m, songMap, jingmaiMap);
    if (result) meridianUpdated++;
  }
  console.log(`[compile] Updated ${meridianUpdated}/${meridians.length} meridian pages`);

  await closeDB();
  console.log("\n=== Wiki compilation complete ===");
}

main().catch((e) => { console.error(e); process.exit(1); });
