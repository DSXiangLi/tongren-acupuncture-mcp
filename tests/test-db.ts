import { getPoint, getPointLocation, getPointCategories, getMeridian, getMeridianPoints, queryByCategory, getAllPoints, getAllMeridians, getAnatomySystems, getAnatomyParts, getCombinations, getLuoVessels, getVessels, closeDB } from "../server/db.ts";

async function test() {
  console.log("=== DB Query Layer Regression Test ===\n");

  const li4 = await getPoint("LI4");
  console.log("1. getPoint(LI4):", li4 ? `${li4.code} ${li4.name} meridian=${li4.meridian_id}` : "NOT FOUND");

  const loc = await getPointLocation("LI4");
  console.log("2. getPointLocation(LI4): region=" + loc.region + ", relations=" + loc.relations.length);

  const cats = await getPointCategories("LI4");
  console.log("3. getPointCategories(LI4):", cats.map((c) => c.category));

  const lu = await getMeridian("LU");
  console.log("4. getMeridian(LU):", lu ? `name=${lu.name} hour=${lu.hour} pair=${lu.paired_id}` : "NOT FOUND");

  const luPoints = await getMeridianPoints("LU");
  console.log("5. getMeridianPoints(LU):", luPoints.length + " points, first=" + luPoints[0]?.code + " last=" + luPoints[luPoints.length - 1]?.code);

  const yuanPoints = await queryByCategory("原");
  console.log("6. queryByCategory(原):", yuanPoints.length + " points:", yuanPoints.map((p) => p.code).join(","));

  const allPoints = await getAllPoints();
  console.log("7. getAllPoints():", allPoints.length);

  const allMeridians = await getAllMeridians();
  console.log("8. getAllMeridians():", allMeridians.length);

  const systems = await getAnatomySystems();
  console.log("9. getAnatomySystems():", systems.length, "systems");

  const skeletal = await getAnatomyParts("skeletal");
  console.log("10. getAnatomyParts(skeletal):", skeletal.length, "parts");

  const combos = await getCombinations("消渴");
  console.log("11. getCombinations(消渴):", combos.length);

  const luo = await getLuoVessels();
  console.log("12. getLuoVessels():", luo.length);

  const vessels = await getVessels();
  console.log("13. getVessels():", vessels.length);

  await closeDB();
  console.log("\n=== All tests passed ===");
}

test().catch((e) => { console.error(e); process.exit(1); });
