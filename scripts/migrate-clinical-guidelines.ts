/**
 * migrate-clinical-guidelines.ts — 现代循证临床指南入库（Acu-EBG → clinical_guidelines）
 *
 * 数据路径（docs/design/22）：
 *   L0 ref/Acu-EBG-dataset/Acu-EBG dataset.xlsx（AGPL-3.0，不入库）
 *   → L2 clinical_guidelines + guideline_points（带 source_name / source_license / source_row）
 *
 * 为什么不能直接搬表：xlsx 的「取穴」列是半结构化文本（含「主穴：」「配穴：」「灸X」「阿是」「耳穴」
 * 以及证型名）。直接入库会让 AI 把证型当成穴名。所以先过解析器，只把能归一的行写成 code。
 *
 * 归一顺序（每步都可复核）：
 *   1. 去括号注释（保留「耳穴」「阿是」这类线索词）
 *   2. 按 、，；。→ 切段，记录段内角色（主穴/配穴）
 *   3. 段内若含「耳」→ 后续词全部记为耳穴（we 无耳穴库，不猜）
 *   4. 剥序号 / 「主穴：」前缀 / 「为主」后缀，拆「A透B」「A与B」「A加B」
 *   5. resolvePoint（正名 → 别名 → 唯一后缀），失败落 points_unmapped 并归类
 *
 * 断言（不过不写库）：
 *   - 行数 ≥ 250、唯一指南 ≥ 28
 *   - 每行 disease_modern 非空；source_row 唯一
 *   - 可解析词（排除阿是/耳穴/证型/描述）中，映射率 ≥ 90%
 *   - 至少 240 行带 GRADE 等级
 *
 * Usage: npx tsx scripts/migrate-clinical-guidelines.ts [--dry]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, PROJECT_ROOT } from "../server/paths.ts";
import { readXlsx } from "./lib/xlsx.ts";
import { buildPointIndex } from "./lib/point-match.ts";

const SRC = join(PROJECT_ROOT, "ref", "Acu-EBG-dataset", "Acu-EBG dataset.xlsx");
const DRY = process.argv.includes("--dry");
const SOURCE_NAME = "Acu-EBG dataset（整理自《循证针灸临床实践指南》，中国针灸学会）";
const SOURCE_LICENSE = "AGPL-3.0";

/**
 * 列索引（表头顺序固定，已校验：0 指南名 1 西医病名 8 取穴 10 操作 11 疗程 12 注意 13 结局 14 推荐 15 证据）
 * 注意：第 3 列表头是「症状及体征」，不是证型 → 入库列名用 symptoms_signs（2026-11-26 核验修正）
 */
const COL = {
  name: 0, diseaseModern: 1, diseaseTcm: 2, symptomsSigns: 3, population: 6, intervention: 7,
  points: 8, manipulation: 10, course: 11, precautions: 12, outcome: 13, recommendation: 14, evidence: 15,
} as const;

/** 不是穴位的词（保留原文，供 UI 显示「另有：阿是穴 / 耳穴」） */
import { parsePoints, gradeOf, type Kind, type Unmapped, type PointHit } from "./lib/guideline-parse.ts";


async function main() {
  const xlsx = readXlsx(readFileSync(SRC));
  // 首行可能是表头（0 列写「指南名称」）；Excel 里指南名/病名多为纵向合并 → 后续行为空，需前向填充
  const rows = xlsx.rows[0]?.[COL.name] === "指南名称" ? xlsx.rows.slice(1) : xlsx.rows;
  if (rows.length < 250) throw new Error(`行数异常：${rows.length}（应 ≥250）`);
  const FILL = [COL.name, COL.diseaseModern, COL.diseaseTcm, COL.symptomsSigns, COL.population, COL.intervention, COL.manipulation, COL.course];
  for (let i = 1; i < rows.length; i++) {
    for (const c of FILL) {
      if (!(rows[i][c] ?? "").trim()) rows[i][c] = rows[i - 1][c] ?? "";
    }
  }

  const sql = await initSqlJs({ locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f), useOldExtensionFunctions: false });
  const db = new sql.Database(readFileSync(DB_PATH));
  // 老库补表
  db.run(`CREATE TABLE IF NOT EXISTS clinical_guidelines (
      id TEXT PRIMARY KEY, guideline_name TEXT NOT NULL, disease_modern TEXT NOT NULL,
      disease_tcm TEXT, symptoms_signs TEXT, population TEXT, intervention TEXT,
      points_raw TEXT, points_json TEXT, points_unmapped TEXT,
      manipulation TEXT, course TEXT, precautions TEXT, outcome_measures TEXT,
      recommendation TEXT, grade TEXT, evidence_note TEXT,
      source_name TEXT NOT NULL, source_license TEXT NOT NULL, source_row INTEGER)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_cg_disease ON clinical_guidelines(disease_modern)`);
  db.run(`CREATE TABLE IF NOT EXISTS guideline_points (
      guideline_id TEXT NOT NULL, point_code TEXT NOT NULL, role TEXT,
      PRIMARY KEY (guideline_id, point_code))`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_gp_point ON guideline_points(point_code)`);

  const idx = buildPointIndex(db);
  const nameMap = new Map<string, string>();
  for (const r of db.exec("SELECT code, name FROM points")[0]?.values ?? []) nameMap.set(String(r[0]), String(r[1]));

  const records = rows.map((r, i) => {
    const raw = (r[COL.points] ?? "").trim();
    const { points, unmapped } = raw
      ? parsePoints(raw, nameMap, idx)
      : { points: [] as PointHit[], unmapped: [] as Unmapped[] };
    return {
      id: `CG-${String(i + 1).padStart(3, "0")}`,
      guidelineName: (r[COL.name] ?? "").trim(),
      diseaseModern: (r[COL.diseaseModern] ?? "").trim(),
      diseaseTcm: (r[COL.diseaseTcm] ?? "").trim(),
      symptomsSigns: (r[COL.symptomsSigns] ?? "").trim(),
      population: (r[COL.population] ?? "").trim(),
      intervention: (r[COL.intervention] ?? "").trim(),
      pointsRaw: raw,
      points,
      unmapped,
      manipulation: (r[COL.manipulation] ?? "").trim(),
      course: (r[COL.course] ?? "").trim(),
      precautions: (r[COL.precautions] ?? "").trim(),
      outcome: (r[COL.outcome] ?? "").trim(),
      recommendation: (r[COL.recommendation] ?? "").trim(),
      grade: gradeOf(r[COL.recommendation] ?? ""),
      evidence: (r[COL.evidence] ?? "").trim(),
      sourceRow: i + 1,
    };
  });

  // ---- 事实性验收 ----
  const problems: string[] = [];
  const guides = new Set(records.map((x) => x.guidelineName).filter(Boolean));
  if (guides.size < 28) problems.push(`唯一指南 ${guides.size} 部（应 ≥28）`);
  const noDisease = records.filter((x) => !x.diseaseModern);
  if (noDisease.length) problems.push(`${noDisease.length} 行缺西医病名`);
  const rowsSeen = new Set(records.map((x) => x.sourceRow));
  if (rowsSeen.size !== records.length) problems.push("source_row 不唯一");

  let hit = 0, miss = 0;
  for (const x of records) {
    hit += x.points.length;
    miss += x.unmapped.filter((u) => u.kind === "unknown").length;
  }
  const rate = hit + miss ? hit / (hit + miss) : 0;
  const withGrade = records.filter((x) => x.grade).length;
  const withPoints = records.filter((x) => x.points.length > 0).length;

  console.log(`[指南] 行 ${records.length} / 指南 ${guides.size} 部 / 有取穴 ${withPoints} 行 / 带 GRADE ${withGrade} 行`);
  console.log(`[指南] 穴位命中 ${hit} 次，未识别 ${miss} 次，可解析词映射率 ${(rate * 100).toFixed(1)}%`);
  const kinds = new Map<string, number>();
  for (const x of records) for (const u of x.unmapped) kinds.set(u.kind, (kinds.get(u.kind) ?? 0) + 1);
  console.log(`[指南] 未映射归类：${[...kinds.entries()].map(([k, v]) => `${k}=${v}`).join("  ")}`);
  const unkTop = new Map<string, number>();
  for (const x of records) for (const u of x.unmapped) if (u.kind === "unknown") unkTop.set(u.text, (unkTop.get(u.text) ?? 0) + 1);
  console.log(`[指南] 未识别 top：${[...unkTop.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([t, n]) => `${t}×${n}`).join("  ")}`);

  if (rate < 0.9) problems.push(`映射率 ${(rate * 100).toFixed(1)}% < 90%`);
  if (withGrade < 240) problems.push(`带 GRADE 行 ${withGrade} < 240`);

  if (problems.length) {
    console.error("\n[指南] 验收失败：");
    for (const p of problems) console.error("  - " + p);
    process.exit(1);
  }

  if (!DRY) {
    db.run("BEGIN");
    db.run("DELETE FROM guideline_points");
    db.run("DELETE FROM clinical_guidelines");
    const ins = db.prepare(`INSERT INTO clinical_guidelines
      (id, guideline_name, disease_modern, disease_tcm, symptoms_signs, population, intervention,
       points_raw, points_json, points_unmapped, manipulation, course, precautions, outcome_measures,
       recommendation, grade, evidence_note, source_name, source_license, source_row)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const insP = db.prepare("INSERT OR IGNORE INTO guideline_points (guideline_id, point_code, role) VALUES (?,?,?)");
    for (const x of records) {
      ins.run([
        x.id, x.guidelineName, x.diseaseModern, x.diseaseTcm || null, x.symptomsSigns || null,
        x.population || null, x.intervention || null, x.pointsRaw || null,
        JSON.stringify(x.points), JSON.stringify(x.unmapped),
        x.manipulation || null, x.course || null, x.precautions || null, x.outcome || null,
        x.recommendation || null, x.grade || null, x.evidence || null,
        SOURCE_NAME, SOURCE_LICENSE, x.sourceRow,
      ]);
      for (const p of x.points) insP.run([x.id, p.code, p.role]);
    }
    ins.free(); insP.free();
    db.run("COMMIT");
    writeFileSync(DB_PATH, Buffer.from(db.export()));
    console.log(`\n✅ 写入 ${records.length} 条指南，${hit} 条穴位关联`);
  } else {
    console.log("\n（--dry 未写盘）");
  }

  // 抽样打印，人工核对
  for (const x of records.slice(0, 3)) {
    console.log(`\n  ${x.id} 《${x.guidelineName}》\n   ${x.diseaseModern} / ${x.intervention} / ${x.grade}`);
    console.log(`   穴位 ${x.points.map((p) => `${p.name}(${p.code},${p.how})`).join("、") || "—"}`);
    console.log(`   未完映射 ${x.unmapped.map((u) => `${u.text}[${u.kind}]`).join("、") || "—"}`);
  }

  db.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
