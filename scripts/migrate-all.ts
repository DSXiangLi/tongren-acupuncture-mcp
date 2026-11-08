/**
 * migrate-all.ts — 串联执行所有迁移脚本
 * Usage: npx tsx scripts/migrate-all.ts
 */
import { resetDatabase, saveDatabase, queryAll, queryOne, DB_PATH } from "./schema.ts";
import { migrateMeridians } from "./migrate-meridians.ts";
import { migratePoints } from "./migrate-points.ts";
import { migrateLocations } from "./migrate-locations.ts";
import { migrateCategories } from "./migrate-categories.ts";
import { migrateVessels } from "./migrate-vessels.ts";
import { migrateAnatomy } from "./migrate-anatomy.ts";
import { migrateCombinations } from "./migrate-combinations.ts";

async function main() {
  console.log("=== Starting full migration ===\n");

  const db = await resetDatabase();

  console.log("1/8: Meridians...");
  migrateMeridians(db);

  console.log("2/8: Points...");
  migratePoints(db);

  console.log("3/8: Locations...");
  migrateLocations(db);

  console.log("4/8: Categories...");
  migrateCategories(db);

  console.log("5/8: Vessels + Luo...");
  migrateVessels(db);

  console.log("6/8: Anatomy...");
  migrateAnatomy(db);

  console.log("7/8: Combinations...");
  migrateCombinations(db);

  console.log("8/8: Saving database...");
  await saveDatabase(db, DB_PATH);

  console.log("\n=== Migration complete ===\n");

  // Verification
  const tables = [
    "points", "meridians", "location_facts", "location_relations",
    "point_categories", "vessels", "vessel_members", "vessel_confluent",
    "luo_vessels", "combinations", "combination_points",
    "anatomy_systems", "anatomy_parts",
  ];

  console.log("Verification:");
  for (const t of tables) {
    const row = queryOne(db, `SELECT COUNT(*) as n FROM ${t}`);
    console.log(`  ${t}: ${row?.n ?? 0}`);
  }

  // Spot checks
  const li4 = queryOne(db, "SELECT code, name, pos_x, pos_y, pos_z FROM points WHERE code = 'LI4'");
  console.log("\nSpot check LI4 (合谷):", li4);

  const li4Cats = queryAll(db, "SELECT category FROM point_categories WHERE point_code = 'LI4'");
  console.log("LI4 categories:", li4Cats.map((c: any) => c.category));

  const anatomyCount = queryOne(db, "SELECT COUNT(*) as n FROM anatomy_parts");
  console.log("Anatomy parts:", anatomyCount?.n);

  db.close();
  console.log("\nDatabase saved to", DB_PATH);
  console.log("Done.");
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
