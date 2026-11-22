/**
 * fetch-classics.ts — 古籍原文获取与格式化
 * 1. meridian-atlas primary-indication-scan.json → wiki/sources/zhenjiu_dajeng/vol6.md
 * 2. classics.ts 歌诀 → wiki/sources/classics_songs.md
 * 3. luo-data.ts 原文节选 → wiki/sources/lingshu/luo-vessels.md
 * 4. jingmai.ts 经脉循行 → wiki/sources/lingshu/jingmai.md
 * 5. *-source.json 八脉原文 → wiki/sources/qijing-bamai.md
 *
 * Usage: npx tsx scripts/fetch-classics.ts
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const WIKI_SOURCES = join(ROOT, "wiki", "sources");

interface IndicationEntry {
  pdfPage: number;
  printedLeaf: string;
  excerpt: string;
  summary: string;
  note: string;
  documentId: string;
}

function cleanStr(s: string): string {
  return s.trim().replace(/^'/, "").replace(/'$/, "").trim();
}

export function fetchClassics(): void {
  // 1. 《针灸大成》卷六 — 主治扫描
  const indicationScan: { points: Record<string, IndicationEntry> } = JSON.parse(
    readFileSync(join(ROOT, "docs/source/meridian-atlas/lib/primary-indication-scan.json"), "utf-8")
  );

  mkdirSync(join(WIKI_SOURCES, "zhenjiu_dajeng"), { recursive: true });

  // Group by meridian
  const byMeridian: Record<string, [string, IndicationEntry][]> = {};
  for (const [code, entry] of Object.entries(indicationScan.points)) {
    const meridianId = code.replace(/[^A-Z]/g, "");
    if (!byMeridian[meridianId]) byMeridian[meridianId] = [];
    byMeridian[meridianId].push([code, entry]);
  }

  const meridianNames: Record<string, string> = {
    LU: "手太阴肺经", LI: "手阳明大肠经", ST: "足阳明胃经", SP: "足太阴脾经",
    HT: "手少阴心经", SI: "手太阳小肠经", BL: "足太阳膀胱经", KI: "足少阴肾经",
    PC: "手厥阴心包经", TE: "手少阳三焦经", GB: "足少阳胆经", LR: "足厥阴肝经",
    CV: "任脉", GV: "督脉",
  };

  let vol6Content = `<!-- wiki/sources/zhenjiu_dajeng/vol6.md -->
<!-- 不可变：原文摘录自《针灸大成》卷六，公有领域 -->
<!-- 来源：https://upload.wikimedia.org/wikipedia/commons/f/fb/NLC011-411999030508-1214_%E9%87%9D%E7%81%B8%E5%A4%A7%E6%88%90_%E7%AC%AC3%E5%86%8A.pdf -->

# 针灸大成 · 卷六

> 本页为《针灸大成》卷六主治原文摘录，按经络分节。每个穴位标注 \`<!-- anchor: CODE -->\` 供 wikilink 跳转。
> 原文摘录、白话摘要、校勘说明均来自 meridian-atlas 项目逐条目视核对。

`;

  for (const [meridianId, entries] of Object.entries(byMeridian)) {
    const meridianName = meridianNames[meridianId] ?? meridianId;
    vol6Content += `\n<!-- anchor: meridian-${meridianId} -->\n## ${meridianName}穴\n\n`;
    for (const [code, entry] of entries) {
      const pointName = code; // We'll use code as anchor
      vol6Content += `<!-- anchor: ${code} | page:${entry.pdfPage} -->\n### ${code}（${entry.printedLeaf}）\n\n`;
      vol6Content += `> ${entry.excerpt}\n\n`;
      vol6Content += `白话摘要：${entry.summary}\n\n`;
      if (entry.note) {
        vol6Content += `校勘说明：${entry.note}\n\n`;
      }
    }
  }

  writeFileSync(join(WIKI_SOURCES, "zhenjiu_dajeng", "vol6.md"), vol6Content);
  const indicationCount = Object.keys(indicationScan.points).length;
  console.log(`[classics] zhenjiu_dajeng/vol6.md: ${indicationCount} entries across ${Object.keys(byMeridian).length} meridians`);

  // 2. 穴序歌 — 从 classics.ts 提取
  const classicsSource = readFileSync(join(ROOT, "docs/source/meridian-atlas/lib/classics.ts"), "utf-8").replace(/\r\n/g, "\n");
  const songs = parseClassicSongs(classicsSource);

  let songsContent = `<!-- wiki/sources/classics_songs.md -->
<!-- 不可变：穴序歌来自《针灸大成》等古籍，公有领域 -->

# 穴序歌

> 十四经脉穴序歌，来自《针灸大成》等古籍。每个经络标注 \`<!-- anchor: meridian-CODE -->\` 供 wikilink 跳转。

`;

  for (const [code, song] of Object.entries(songs)) {
    songsContent += `\n<!-- anchor: meridian-${code} -->\n## ${meridianNames[code] ?? code}\n\n`;
    songsContent += `> ${song.text}\n\n`;
    if (song.url) songsContent += `出处：${song.url}\n\n`;
    if (song.note) songsContent += `注：${song.note}\n\n`;
  }

  writeFileSync(join(WIKI_SOURCES, "classics_songs.md"), songsContent);
  console.log(`[classics] classics_songs.md: ${Object.keys(songs).length} songs`);

  // 3. 灵枢·经脉 — 络脉原文
  const luoSource = readFileSync(join(ROOT, "docs/source/meridian-atlas/lib/luo-data.ts"), "utf-8").replace(/\r\n/g, "\n");
  const luoStudies = parseLuoStudies(luoSource);

  mkdirSync(join(WIKI_SOURCES, "lingshu"), { recursive: true });

  let luoContent = `<!-- wiki/sources/lingshu/luo-vessels.md -->
<!-- 不可变：原文节选自《灵枢经》四库全书本·卷三·经脉第十，公有领域 -->
<!-- 来源：https://zh.wikisource.org/w/index.php?title=靈樞經_(四庫全書本)/卷03 -->

# 灵枢·经脉第十 — 十五络脉

> 十五络脉原文节选，来自《灵枢经》四库全书本卷三经脉第十。

`;

  for (const luo of luoStudies) {
    luoContent += `\n<!-- anchor: ${luo.id} -->\n## ${luo.name}\n\n`;
    luoContent += `> ${luo.excerpt}\n\n`;
    luoContent += `摘要：${luo.summary}\n\n`;
    luoContent += `络穴：${luo.pointId}（${luo.connection}）\n\n`;
  }

  writeFileSync(join(WIKI_SOURCES, "lingshu", "luo-vessels.md"), luoContent);
  console.log(`[classics] lingshu/luo-vessels.md: ${luoStudies.length} entries`);

  // 4. 灵枢·经脉 — 经脉循行（从 jingmai.ts 提取的结构化数据）
  const jingmaiSource = readFileSync(join(ROOT, "docs/source/meridian-atlas/lib/jingmai.ts"), "utf-8").replace(/\r\n/g, "\n");
  const jingmaiStudies = parseJingmaiStudies(jingmaiSource);

  let jingmaiContent = `<!-- wiki/sources/lingshu/jingmai.md -->
<!-- 不可变：经脉循行整理自《灵枢经》经脉第十，公有领域 -->

# 灵枢·经脉第十 — 经脉循行

> 十二正经 + 任督二脉的循行分段整理。原文来自《灵枢经》经脉第十。
> 现代穴位编码为整理所加，非古籍原文。

`;

  for (const [code, study] of Object.entries(jingmaiStudies)) {
    jingmaiContent += `\n<!-- anchor: meridian-${code} -->\n## ${meridianNames[code] ?? code}\n\n`;
    jingmaiContent += `起于：${study.origin}，属${study.belonging}，络${study.connection}。\n\n`;
    if (study.junction) {
      jingmaiContent += `交接：${study.junction}\n\n`;
    }
    jingmaiContent += `### 循行分段\n\n`;
    study.sections.forEach((sec: any, i: number) => {
      jingmaiContent += `${i + 1}. **${sec.label}**：${sec.summary}\n`;
      if (sec.pointIds && sec.pointIds.length > 0) {
        jingmaiContent += `   经穴：${sec.pointIds.join(", ")}\n`;
      }
    });
    jingmaiContent += "\n";
    if (study.note) {
      jingmaiContent += `> ${study.note}\n\n`;
    }
  }

  writeFileSync(join(WIKI_SOURCES, "lingshu", "jingmai.md"), jingmaiContent);
  console.log(`[classics] lingshu/jingmai.md: ${Object.keys(jingmaiStudies).length} meridians`);

  // 5. 《奇经八脉考》— 八脉循行原文（李时珍）
  const qijingFiles: { id: string; name: string; file: string }[] = [
    { id: "renmai", name: "任脉", file: "renmai-source.json" },
    { id: "dumai", name: "督脉", file: "dumai-source.json" },
    { id: "chongmai", name: "冲脉", file: "chongmai-source.json" },
    { id: "daimai", name: "带脉", file: "daimai-source.json" },
    { id: "yangqiao", name: "阳跷脉", file: "yangqiao-source.json" },
    { id: "yinqiao", name: "阴跷脉", file: "yinqiao-source.json" },
    { id: "yangwei", name: "阳维脉", file: "yangwei-source.json" },
    { id: "yinwei", name: "阴维脉", file: "yinwei-source.json" },
  ];

  let qijingContent = `<!-- wiki/sources/qijing-bamai.md -->
<!-- 不可变：原文摘录自李时珍《奇经八脉考》，公有领域 -->
<!-- 来源：Wikisource 奇經八脈考 -->

# 奇经八脉考 · 李时珍

> 八脉循行原文，来自《奇经八脉考》（李时珍），公有领域。每脉标注 \`<!-- anchor: ID -->\` 供跳转。

`;

  for (const q of qijingFiles) {
    const d = JSON.parse(readFileSync(join(ROOT, "docs/source/meridian-atlas/lib", q.file), "utf-8"));
    qijingContent += `\n<!-- anchor: ${q.id} -->\n## ${q.name}\n\n`;
    qijingContent += `> ${d.passage}\n\n`;
    if (d.url) qijingContent += `出处：${d.url}\n\n`;
  }

  writeFileSync(join(WIKI_SOURCES, "qijing-bamai.md"), qijingContent);
  console.log(`[classics] qijing-bamai.md: ${qijingFiles.length} vessels`);

  console.log("\n=== Classics fetch complete ===");
}

interface Song { text: string; url: string; note?: string }

function parseClassicSongs(source: string): Record<string, Song> {
  const results: Record<string, Song> = {};
  // Match multi-line: KEY: { text: '...', url: '...', note: '...' }
  const entryRegex = /(\w+):\s*\{\s*text:\s*'([\s\S]*?)',\n\s*url:\s*'([^']+)'/g;
  let match;
  while ((match = entryRegex.exec(source)) !== null) {
    const key = match[1];
    const text = match[2];
    const url = match[3];
    // Look ahead for note after url in the same entry
    const restOfEntry = source.substring(match.index + match[0].length, match.index + match[0].length + 200);
    const noteMatch = restOfEntry.match(/^,?\s*note:\s*'([^']+)'/);
    results[key] = { text, url, note: noteMatch?.[1] };
  }
  // Also check for extraordinarySong
  const extraMatch = source.match(/extraordinarySong[\s\S]*?text:\s*'([^']+)'/);
  if (extraMatch) {
    results["EXTRA"] = { text: extraMatch[1], url: "" };
  }
  return results;
}

interface LuoStudy {
  id: string; name: string; parent: string; pointId: string;
  connection: string; summary: string; excerpt: string; note?: string;
}

function parseLuoStudies(source: string): LuoStudy[] {
  const results: LuoStudy[] = [];
  const objRegex = /\{\s*id:\s*'([^']+)',\s*name:\s*'([^']+)',\s*parent:\s*'([^']+)',\s*pointId:\s*'([^']+)',\s*connection:\s*'([^']*)',\s*summary:\s*([\s\S]*?),\s*excerpt:\s*([\s\S]*?)(?:,\s*note:\s*([\s\S]*?))?\s*\}/g;
  let match;
  while ((match = objRegex.exec(source)) !== null) {
    results.push({
      id: match[1], name: match[2], parent: match[3], pointId: match[4],
      connection: match[5], summary: cleanStr(match[6]), excerpt: cleanStr(match[7]),
      note: match[8] ? cleanStr(match[8]) : undefined,
    });
  }
  return results;
}

interface JingmaiStudy {
  origin: string; belonging: string; connection: string;
  sections: { label: string; summary: string; pointIds: string[] }[];
  junction: string; note?: string;
}

function parseJingmaiStudies(source: string): Record<string, JingmaiStudy> {
  const results: Record<string, JingmaiStudy> = {};
  // Match: KEY: { origin: '...', belonging: '...', connection: '...', sections: [...], next: '...', junction: '...' }
  const entryRegex = /(\w+):\s*\{\s*origin:\s*'([^']*)',\s*belonging:\s*'([^']*)',\s*connection:\s*'([^']*)'/g;
  let match;
  while ((match = entryRegex.exec(source)) !== null) {
    const [, key, origin, belonging, connection] = match;
    const entryStart = match.index;
    // Find closing brace
    let braceCount = 1;
    let pos = match.index + match[0].length;
    while (pos < source.length && braceCount > 0) {
      if (source[pos] === "{") braceCount++;
      if (source[pos] === "}") braceCount--;
      pos++;
    }
    const entryText = source.substring(entryStart, pos);

    // Extract sections
    const sections: any[] = [];
    const secRegex = /\{\s*label:\s*'([^']+)',\s*summary:\s*'([^']+)',\s*pointIds:\s*\[([^\]]*)\]\s*\}/g;
    let secMatch;
    while ((secMatch = secRegex.exec(entryText)) !== null) {
      const pointIds = secMatch[3].split(",").map((s) => s.trim().replace(/'/g, "")).filter(Boolean);
      sections.push({ label: secMatch[1], summary: secMatch[2], pointIds });
    }

    // Extract junction
    const junctionMatch = entryText.match(/junction:\s*'([^']*)'/);
    const junction = junctionMatch ? junctionMatch[1] : "";

    // Extract note
    const noteMatch = entryText.match(/note:\s*'([^']*)'/);
    const note = noteMatch ? noteMatch[1] : undefined;

    results[key] = { origin, belonging, connection, sections, junction, note };
  }
  return results;
}

// CLI
fetchClassics();
