/**
 * migrate-confluent.ts — 清掉八脉交会里手写的「配对穴」，只保留「穴 → 奇经」
 *
 * 原因：`migrate-vessels.ts` 早期的 pairMap 是手写常量（不在任何结构化源里），
 * 且 4 组里 2 组与经典配对相反：
 *   本库：LU7↔SI3（列缺配后溪）、KI6↔BL62（照海配申脉）
 *   经典：列缺配照海、后溪配申脉、公孙配内关、足临泣配外关
 * 没找到原文入库前，配对列一律置空，界面只显示「通某脉」。
 *
 * 未来：从《针灸大成》「八脉交会八穴歌」抽取后再回填 pair_point_code。
 */
import { readFileSync, writeFileSync } from "node:fs";
import initSqlJs from "sql.js";

const DB_PATH = "data/tcm.db";

void (async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  const q = (sql: string): unknown[][] => db.exec(sql)[0]?.values ?? [];

  const before = q("SELECT point_code, vessel_id, pair_point_code FROM vessel_confluent") as string[][];
  const withPair = before.filter((r) => r[2]);

  db.run("BEGIN TRANSACTION");
  db.run("UPDATE vessel_confluent SET pair_point_code = NULL");
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  const after = q("SELECT point_code, vessel_id, pair_point_code FROM vessel_confluent") as string[][];
  if (after.length !== 8) problems.push(`应有 8 条八脉交会穴，实际 ${after.length}`);
  if (after.some((r) => r[2])) problems.push("仍存在配对值");

  // 穴 → 奇经 必须与教材表一致（8 条逐一断言，防止「清配对」时顺手改错）
  const expected: Record<string, string> = {
    LU7: "CV", SI3: "GV", SP4: "CHONG", PC6: "YINWEI",
    GB41: "DAI", TE5: "YANGWEI", KI6: "YINQIAO", BL62: "YANGQIAO",
  };
  for (const [code, vessel] of Object.entries(expected)) {
    const got = after.find((r) => r[0] === code)?.[1];
    if (got !== vessel) problems.push(`${code} 应通 ${vessel}，实际 ${got ?? "缺失"}`);
  }
  // 每个 point_code 必须在 points 表内
  for (const [code] of after) {
    if (!q(`SELECT 1 FROM points WHERE code='${code}'`).length) problems.push(`${code} 不在 points 表`);
  }

  console.log(`[八脉] 清空配对 ${withPair.length} 条（原本：${withPair.map((r) => r[0] + "↔" + r[2]).join(" ")}）`);
  console.log(`[八脉] 保留 ${after.length} 条「穴 → 奇经」：${after.map((r) => r[0] + "→" + r[1]).join(" ")}`);
  if (problems.length) {
    console.error("[八脉] 验收失败：");
    for (const p of problems) console.error("   -", p);
    process.exit(1);
  }
  console.log("[八脉] 验收通过：8 条齐全、配对已清空、穴名与奇经对应无误");
})();
