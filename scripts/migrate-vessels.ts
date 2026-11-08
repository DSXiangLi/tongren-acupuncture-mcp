/**
 * migrate-vessels.ts — 迁移奇经八脉 + 十五络脉
 * Sources: meridian-atlas/lib/vessel-points.ts + luo-data.ts
 */
import type { Database as SqlJsDatabase } from "sql.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runSQL } from "./schema.ts";

const vesselNames: Record<string, string> = {
  CHONG: "冲脉", DAI: "带脉", YINQIAO: "阴跷脉", YANGQIAO: "阳跷脉",
  YINWEI: "阴维脉", YANGWEI: "阳维脉", CV: "任脉", GV: "督脉",
};

export function migrateVessels(db: SqlJsDatabase): void {
  const vesselSource = readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/vessel-points.ts"), "utf-8");
  const vessels = parseVesselStudies(vesselSource);

  let vesselCount = 0, memberCount = 0, confluentCount = 0;

  db.run("BEGIN TRANSACTION");
  for (const [id, study] of Object.entries(vessels)) {
    const url = study.references[0]?.url ?? null;
    runSQL(db, `INSERT OR REPLACE INTO vessels (id, name, chapter, source_url, note)
      VALUES (@id, @name, @chapter, @source_url, @note)`, {
      id, name: vesselNames[id] ?? id, chapter: study.chapter,
      source_url: url, note: study.note,
    });
    vesselCount++;

    study.members.forEach((m: any, i: number) => {
      runSQL(db, `INSERT OR REPLACE INTO vessel_members (vessel_id, point_code, source_name, ordinal)
        VALUES (@vessel_id, @point_code, @source_name, @ordinal)`, {
        vessel_id: id, point_code: m.id, source_name: m.sourceName, ordinal: i,
      });
      memberCount++;
    });
  }

  // Eight vessel confluent points (八脉交会穴) with pairs
  const pairMap: [string, string, string][] = [
    ["CV", "LU7", "SI3"], ["GV", "SI3", "LU7"],
    ["CHONG", "SP4", "PC6"], ["YINWEI", "PC6", "SP4"],
    ["DAI", "GB41", "TE5"], ["YANGWEI", "TE5", "GB41"],
    ["YINQIAO", "KI6", "BL62"], ["YANGQIAO", "BL62", "KI6"],
  ];
  for (const [vesselId, pointCode, pairPoint] of pairMap) {
    runSQL(db, `INSERT OR REPLACE INTO vessel_confluent (point_code, vessel_id, pair_point_code)
      VALUES (@point_code, @vessel_id, @pair_point_code)`, {
      point_code: pointCode, vessel_id: vesselId, pair_point_code: pairPoint,
    });
    confluentCount++;
  }
  db.run("COMMIT");
  console.log(`[vessels] Inserted ${vesselCount} vessels, ${memberCount} members, ${confluentCount} confluent points`);

  migrateLuoVessels(db);
}

function migrateLuoVessels(db: SqlJsDatabase): void {
  const luoSource = readFileSync(join(process.cwd(), "docs/source/meridian-atlas/lib/luo-data.ts"), "utf-8");
  const luoStudies = parseLuoStudies(luoSource);

  let count = 0;
  db.run("BEGIN TRANSACTION");
  for (const luo of luoStudies) {
    runSQL(db, `INSERT OR REPLACE INTO luo_vessels
      (id, name, parent_meridian, point_code, connection, summary, excerpt, source_url, note)
      VALUES (@id, @name, @parent_meridian, @point_code, @connection, @summary, @excerpt, @source_url, @note)`, {
      id: luo.id, name: luo.name, parent_meridian: luo.parent,
      point_code: luo.pointId, connection: luo.connection,
      summary: luo.summary, excerpt: luo.excerpt,
      source_url: "https://zh.wikisource.org/w/index.php?title=靈樞經_(四庫全書本)/卷03",
      note: luo.note ?? null,
    });
    count++;
  }
  db.run("COMMIT");
  console.log(`[luo] Inserted ${count} luo vessels`);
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
    const [, id, name, parent, pointId, connection, summaryRaw, excerptRaw, noteRaw] = match;
    results.push({
      id, name, parent, pointId, connection,
      summary: cleanStr(summaryRaw), excerpt: cleanStr(excerptRaw),
      note: noteRaw ? cleanStr(noteRaw) : undefined,
    });
  }
  return results;
}

function cleanStr(s: string): string {
  return s.trim().replace(/^'/, "").replace(/'$/, "").trim();
}

function parseVesselStudies(source: string): Record<string, any> {
  const results: Record<string, any> = {};

  // Match each vessel entry: KEY: { chapter: '...', ... }
  // Require the opening brace to avoid matching confluentPointIds entries (which use arrays)
  const entryRegex = /(\w+):\s*\{\s*chapter:\s*'([^']+)'/g;
  let match;
  while ((match = entryRegex.exec(source)) !== null) {
    const [, key, chapter] = match;
    const entryStart = match.index;

    // Find the closing brace of this entry
    let braceCount = 1;
    let pos = match.index + match[0].length;
    while (pos < source.length && braceCount > 0) {
      if (source[pos] === "{") braceCount++;
      if (source[pos] === "}") braceCount--;
      pos++;
    }
    const entryText = source.substring(entryStart, pos);

    // Extract members from members('...') or members(\n '...' \n,) calls
    const members: any[] = [];
    const membersCallMatch = entryText.match(/members\(([\s\S]*?)\)/);
    if (membersCallMatch) {
      // Extract the string content inside members() — could be '...' with newlines
      const innerStr = membersCallMatch[1];
      const strMatch = innerStr.match(/'([^']+)'/);
      if (strMatch) {
        for (const pair of strMatch[1].split(" ")) {
          const [id, sourceName] = pair.split(":");
          if (id) members.push({ id, sourceName: sourceName ?? id });
        }
      }
    }

    // Also extract individual member objects like { id: 'KI2', sourceName: '然谷', landmark: true }
    const objMemberRegex = /\{\s*id:\s*'([^']+)',\s*sourceName:\s*'([^']+)'(?:,\s*landmark:\s*(true|false))?/g;
    let m2;
    while ((m2 = objMemberRegex.exec(entryText)) !== null) {
      const [, id, sourceName] = m2;
      if (!members.find((mm) => mm.id === id)) {
        members.push({ id, sourceName });
      }
    }

    // Extract note
    const noteMatch = entryText.match(/note:\s*'([^']*)'/);
    const note = noteMatch ? noteMatch[1] : "";

    // Extract url from references
    const urlMatch = entryText.match(/url:\s*([\s\S]*?)[\s,]/);
    let url = "";
    if (urlMatch) {
      // Could be source('chapter') call or direct string
      const rawUrl = urlMatch[1].trim();
      if (rawUrl.startsWith("source(")) {
        const chapMatch = rawUrl.match(/source\('([^']+)'\)/);
        url = chapMatch ? `https://zh.wikisource.org/wiki/奇經八脈考/${chapMatch[1]}` : "";
      } else {
        url = cleanStr(rawUrl);
      }
    }

    results[key] = {
      chapter,
      references: [{ label: `《奇经八脉考》· ${chapter}`, url }],
      members,
      note,
    };
  }
  return results;
}
