/**
 * migrate-b2.ts — B2 数据抽取管线（一次跑完，逐项自带事实性验收）
 *
 * 顺序有依赖：
 *   1. 现代主治（独立）
 *   2. 别名（供后续穴名对齐用）
 *   3. 刺灸（用别名对齐）
 *   4. 治症總要配穴（用别名对齐）
 *   5. 多书古籍条文（用别名对齐）
 *   6. 十二经病候（独立）
 *
 * 每一步失败即中断（脚本内部验收不通过会 process.exit(1)），不会写坏库。
 *
 * Usage: npx tsx scripts/migrate-b2.ts
 */
import { spawnSync } from "node:child_process";

const STEPS = [
  ["现代主治", "scripts/migrate-point-reference.ts"],
  ["别名", "scripts/migrate-aliases.ts"],
  ["刺灸", "scripts/migrate-technique.ts"],
  ["治症總要配穴", "scripts/migrate-zhizheng.ts"],
  ["多书古籍条文", "scripts/migrate-classics.ts"],
  ["十二经病候", "scripts/migrate-channel.ts"],
  ["重复穴位登记", "scripts/migrate-duplicates.ts"],
  ["八脉交会清理", "scripts/migrate-confluent.ts"],
  ["检索键（繁简/拼音）", "scripts/migrate-search-index.ts"],
] as const;

let failed = false;
for (const [name, file] of STEPS) {
  console.log(`\n=== ${name}（${file}） ===`);
  const r = spawnSync(process.execPath, ["./node_modules/tsx/dist/cli.mjs", file], { stdio: "inherit" });
  if (r.status !== 0) { console.error(`\n!! ${name} 验收失败，管线中止`); failed = true; break; }
}
process.exit(failed ? 1 : 0);
