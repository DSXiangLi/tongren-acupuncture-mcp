/**
 * migrate-duplicates.ts — 重复穴位登记（非破坏性）
 *
 * 只登记「同一穴位在库里有多条记录」的事实，不删数据、不改坐标：
 *   point_duplicates(point_code, canonical_code, reason)
 *
 * 判定规则（确定性，不做模糊猜测）：
 *   1. 两条记录 name 完全相同（归一后）
 *   2. 两条记录 catalog 不同（一条标准穴 / 一条奇穴）
 *   3. 只有一条带国标条款（standard_clause 非空）→ 它是 canonical
 *
 * 当前命中：印堂
 *   GV24+  印堂  standard  clause=5.13.25  bilateral=0  y=1.615  ← GB/T 12346-2021 督脉第 25 条
 *   EX-HN3 印堂  extra      clause=（空）    bilateral=1  y=1.758  ← 奇穴国标源(extra-standard.json)无此条
 *   证据：`national-standard.json` 的 "GV24+" = {name:印堂, clause:5.13.25}；
 *         `extra-standard.json` 中查不到「印堂」。
 *   因此 canonical = GV24+，EX-HN3 标记为重复。
 *
 * 为什么登记而不是删除：
 *   删行会同时影响 regions/wiki/3D 顶点，且一旦判定口径变化就不可逆；
 *   登记表可回滚，UI 只需要「不要展示重复项」这一个信号。
 */
import { readFileSync, writeFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { pointNameKey } from "./lib/chinese.ts";

const DB_PATH = "data/tcm.db";

function main(): void {
  void (async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database(readFileSync(DB_PATH));
    const q = (sql: string): unknown[][] => db.exec(sql)[0]?.values ?? [];

    db.run(`
      CREATE TABLE IF NOT EXISTS point_duplicates (
        point_code      TEXT PRIMARY KEY,
        canonical_code  TEXT NOT NULL,
        reason          TEXT NOT NULL
      );
    `);

    const rows = q("SELECT code, name, catalog, standard_clause, bilateral FROM points") as [
      string, string, string | null, string | null, number,
    ][];

    // 按归一穴名分组，只处理「同名 + 不同 catalog」的组合
    const byName = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = pointNameKey(r[1]);
      (byName.get(k) ?? byName.set(k, []).get(k)!).push(r);
    }

    const found: Array<{ dup: string; canonical: string; reason: string; name: string }> = [];
    for (const [, group] of byName) {
      if (group.length < 2) continue;
      const catalogs = new Set(group.map((r) => r[2] ?? "standard"));
      if (catalogs.size < 2) continue;
      const withClause = group.filter((r) => (r[3] ?? "").trim() !== "");
      if (withClause.length !== 1) continue; // 无法唯一定位 canonical → 不猜，跳过
      const canonical = withClause[0];
      for (const r of group) {
        if (r[0] === canonical[0]) continue;
        found.push({
          dup: r[0], canonical: canonical[0], name: r[1],
          reason: `同名「${r[1]}」；${canonical[0]} 有国标条款 ${canonical[3]}，${r[0]} 无条款且 catalog=${r[2]}`,
        });
      }
    }

    db.run("BEGIN TRANSACTION");
    db.run("DELETE FROM point_duplicates");
    for (const f of found) {
      db.run(
        "INSERT INTO point_duplicates (point_code, canonical_code, reason) VALUES (?, ?, ?)",
        [f.dup, f.canonical, f.reason],
      );
    }
    db.run("COMMIT");
    writeFileSync(DB_PATH, Buffer.from(db.export()));

    // ---------- 事实性验收 ----------
    const problems: string[] = [];
    const stored = q("SELECT point_code, canonical_code, reason FROM point_duplicates") as string[][];
    for (const [dup, canonical, reason] of stored) {
      const a = q(`SELECT code,name,catalog,standard_clause,bilateral,pos_x,pos_y,pos_z FROM points WHERE code='${dup}'`)[0] as unknown[];
      const b = q(`SELECT code,name,catalog,standard_clause,bilateral,pos_x,pos_y,pos_z FROM points WHERE code='${canonical}'`)[0] as unknown[];
      if (!a) { problems.push(`${dup} 不在 points 表`); continue; }
      if (!b) { problems.push(`${canonical} 不在 points 表`); continue; }
      if (a[1] !== b[1]) problems.push(`${dup}/${canonical} 穴名不同：${a[1]} vs ${b[1]}`);
      if ((b[3] ?? "") === "") problems.push(`${canonical} 没有国标条款，不该作为 canonical`);
      const dist = Math.hypot(
        (a[5] as number) - (b[5] as number),
        (a[6] as number) - (b[6] as number),
        (a[7] as number) - (b[7] as number),
      );
      // 记录距离只为可复核：两条记录可能相距较远（EX-HN3 差 0.17），这正是要隐藏它的原因
      console.log(`  ${dup} → ${canonical}「${a[1]}」 距 ${(dist * 100).toFixed(1)}cm  ${String(reason).slice(0, 70)}`);
    }
    // 被登记为重复的 code 不能同时是 canonical
    const clash = q(
      "SELECT point_code FROM point_duplicates WHERE point_code IN (SELECT canonical_code FROM point_duplicates)",
    );
    if (clash.length) problems.push(`互为重复：${clash.flat().join(",")}`);

    const total = q("SELECT COUNT(*) FROM points")[0][0];
    console.log(`[去重] 登记 ${stored.length} 条重复；points 仍为 ${total} 行（不删数据）`);
    if (problems.length) {
      console.error("[去重] 验收失败：");
      for (const p of problems) console.error("   -", p);
      process.exit(1);
    }
    console.log("[去重] 验收通过：同名不同 catalog、canonical 有国标条款、无互为重复");
  })();
}

main();
