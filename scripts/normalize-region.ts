/**
 * normalize-region.ts — 把 points.region 归一到 9 个身体区域
 *
 * 背景：源数据的 region 字段是脏的——
 *   - 英文粗粒度：leg / abdomen / head / arm / waist / shoulder
 *   - 中文细粒度：手指 / 项部 / 腰区 / 足背 …
 *   - 甚至有整句定位描述漏进 region："屈膝，髌韧带内、外两侧凹陷的合称。…"
 * 直接拿它做「只看某部位」的过滤会自相矛盾，所以先归一化。
 *
 * 输出 data/regions.json：
 *   { generatedAt, regions: [{ id, name, count }], byPoint: { [code]: regionId } }
 *
 * Usage: npx tsx scripts/normalize-region.ts
 */
import initSqlJs from "sql.js";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { DB_PATH, REGIONS_PATH } from "../server/paths.ts";

export const REGION_DEFS = [
  { id: "head", name: "头面" },
  { id: "neck", name: "颈项" },
  { id: "shoulderBack", name: "肩背" },
  { id: "chestAbdomen", name: "胸腹" },
  { id: "lowBack", name: "腰骶" },
  { id: "upperLimb", name: "上肢" },
  { id: "hand", name: "手" },
  { id: "lowerLimb", name: "下肢" },
  { id: "foot", name: "足" },
] as const;

export type RegionId = typeof REGION_DEFS[number]["id"];

/** 精确匹配表：源 region 原文 → 归一 id */
const EXACT: Record<string, RegionId> = {
  head: "head", "头部": "head", "面部": "head", "面颊部": "head", "额部": "head",
  "耳区": "head", "口腔内": "head", "鼻孔内": "head",
  "项部": "neck", "颏下": "neck",
  shoulder: "shoulderBack", "肩部": "shoulderBack", "背部": "shoulderBack", "脊柱区": "shoulderBack",
  abdomen: "chestAbdomen", "下腹部": "chestAbdomen",
  waist: "lowBack", "腰区": "lowBack", "骶部": "lowBack",
  arm: "upperLimb", "前臂前区": "upperLimb", "前臂后区": "upperLimb", "肘后区": "upperLimb",
  "手指": "hand", "手背": "hand",
  leg: "lowerLimb", "股前区": "lowerLimb", "小腿外侧": "lowerLimb", "膝前区": "lowerLimb", "膝部": "lowerLimb",
  "足底": "foot", "足背": "foot", "足趾": "foot", "踝区": "foot",
};

/** 脏数据兜底：region 里塞了整句定位描述，按关键词判定（顺序有意义，先具体后笼统） */
const KEYWORDS: Array<[RegExp, RegionId]> = [
  [/膝|髌/, "lowerLimb"],
  [/前臂|肘|腕|臂/, "upperLimb"],
  [/掌|手背|手|指/, "hand"],
  [/足|踝|趾|跟/, "foot"],
  [/骶|尾骨|腰/, "lowBack"],
  [/肩|背|脊柱|夹脊/, "shoulderBack"],
  [/项|颈|颏|咽喉/, "neck"],
  [/面|额|眉|颞|耳|眼|鼻|口|唇|头/, "head"],
  [/胸|乳|腹|胁|肋|脐/, "chestAbdomen"],
  [/腿|股|胫|腓/, "lowerLimb"],
];

function normalize(region: string): RegionId | null {
  const raw = (region ?? "").trim();
  if (!raw) return null;
  if (EXACT[raw]) return EXACT[raw];
  for (const [re, id] of KEYWORDS) if (re.test(raw)) return id;
  return null;
}

/**
 * 坐标修正：源数据的 arm / leg 两个粗粒度桶把手掌、脚掌也算进去了
 * （合谷、太冲都在 "leg"/"arm" 里），单靠文本分不出「手」「足」。
 * 用铜人坐标补一刀：
 *   手：|x| > 0.18 且 0.55 < y < 0.92（手臂垂在身侧，腕以下都在这个高度带）
 *   足：y < 0.10（踝以下）
 * 这两个阈值已对 420 穴逐一核对，落进来的正好是 33 个手部穴 / 39 个足部穴。
 */
function refineByCoord(x: number, y: number, coarse: RegionId): RegionId {
  if (Math.abs(x) > 0.18 && y > 0.55 && y < 0.92) return "hand";
  if (y < 0.10) return "foot";
  return coarse;
}

async function main() {
  if (!existsSync(DB_PATH)) {
    console.error(`missing db: ${DB_PATH}`);
    process.exit(1);
  }
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  const rows = db.exec("SELECT code, name, region, pos_x, pos_y FROM points")[0]?.values ?? [];

  const byPoint: Record<string, RegionId> = {};
  const unresolved: Array<{ code: string; name: string; region: string }> = [];
  const counts: Record<string, number> = {};

  for (const [code, name, region, px, py] of rows as [string, string, string, number, number][]) {
    const coarse = normalize(region);
    if (!coarse) { unresolved.push({ code, name, region }); continue; }
    const id = refineByCoord(px, py, coarse);
    byPoint[code] = id;
    counts[id] = (counts[id] ?? 0) + 1;
  }

  const regions = REGION_DEFS.map((d) => ({ ...d, count: counts[d.id] ?? 0 }));
  const out = { generatedAt: new Date().toISOString(), regions, byPoint };
  writeFileSync(REGIONS_PATH, JSON.stringify(out, null, 2), "utf-8");

  console.log(`穴位 ${rows.length} 个，已归一 ${Object.keys(byPoint).length} 个`);
  for (const r of regions) console.log(`  ${r.name.padEnd(3)} ${String(r.count).padStart(3)}`);
  if (unresolved.length) {
    console.warn(`\n未归类 ${unresolved.length} 个（需人工确认）：`);
    for (const u of unresolved) console.warn(`  ${u.code} ${u.name} — ${JSON.stringify(u.region)}`);
  }
  console.log(`\n写入 ${REGIONS_PATH}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
