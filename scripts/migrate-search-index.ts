/**
 * migrate-search-index.ts — 为「AI 查得到、查得准」补检索列
 *
 * 问题（见 docs/progress/2026-11-24-联动与AI可达性审计.md）：
 *   - AI 只能拿到 `data://points` 全量 dump，没有「按名字/别名/拼音/编码查」的入口；
 *   - 病名 143 个是繁體（「中風」），AI 输入简体「中风」`LIKE` 命中 0 条；
 *   - 别名 83 条同样是古文写法。
 *
 * 做法：把「归一后的检索键」作为**数据**落库，而不是让服务端在运行时做繁简转换
 *   （服务端不该依赖 devDependency opencc；转换规则只允许存在于 scripts/lib/chinese.ts）。
 *
 *   新增列：
 *     points.name_simp      简体穴名
 *     points.aliases_simp   简体别名 JSON 数组（原文仍保留在 aliases，展示用）
 *     points.pinyin_key     小写去符号拼音（hegu）
 *     combinations.disease_simp 简体病名
 *
 *   另建 `char_simp(trad, simp)`：从库内语料里出现的汉字生成「繁→简」单字表。
 *   服务端没有 opencc（转换只允许在 scripts/lib/chinese.ts），但又要能接住 AI 输入的
 *   「陽陵泉」，所以把转换结果落成数据，服务端按字查表即可。
 *
 * 可重复执行（先判列是否存在）。
 */
import { readFileSync, writeFileSync } from "node:fs";
import initSqlJs from "sql.js";
import { toSimp } from "./lib/chinese.ts";

const DB_PATH = "data/tcm.db";

void (async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  const q = (sql: string): unknown[][] => db.exec(sql)[0]?.values ?? [];
  const cols = (table: string) => q(`PRAGMA table_info(${table})`).map((r) => r[1] as string);

  const addCol = (table: string, col: string, type = "TEXT") => {
    if (!cols(table).includes(col)) db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  };
  addCol("points", "name_simp");
  addCol("points", "aliases_simp");
  addCol("points", "pinyin_key");
  addCol("combinations", "disease_simp");

  const pinyinKey = (s: string | null): string =>
    (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");

  db.run("BEGIN TRANSACTION");
  const points = q("SELECT code, name, pinyin, aliases FROM points") as [string, string, string | null, string | null][];
  for (const [code, name, pinyin, aliases] of points) {
    let aliasSimp: string | null = null;
    if (aliases) {
      try {
        const list = JSON.parse(aliases) as string[];
        aliasSimp = JSON.stringify(list.map((a) => toSimp(a)));
      } catch {
        aliasSimp = null;
      }
    }
    db.run(
      "UPDATE points SET name_simp = ?, aliases_simp = ?, pinyin_key = ? WHERE code = ?",
      [toSimp(name), aliasSimp, pinyinKey(pinyin), code],
    );
  }

  // ---- 单字繁简表：语料里出现过的字 ----
  db.run("CREATE TABLE IF NOT EXISTS char_simp (trad TEXT PRIMARY KEY, simp TEXT NOT NULL)");
  const corpus: string[] = [];
  for (const r of q("SELECT name, aliases FROM points") as [string, string | null][]) {
    corpus.push(r[0] ?? "");
    if (r[1]) { try { corpus.push(...(JSON.parse(r[1]) as string[])); } catch { /* ignore */ } }
  }
  for (const r of q("SELECT disease FROM combinations") as [string][]) corpus.push(r[0] ?? "");
  for (const r of q("SELECT name FROM meridians") as [string][]) corpus.push(r[0] ?? "");
  for (const r of q("SELECT DISTINCT excerpt FROM point_classics") as [string][]) corpus.push(r[0] ?? "");
  for (const r of q("SELECT DISTINCT text FROM meridian_channel") as [string][]) corpus.push(r[0] ?? "");

  const charMap = new Map<string, string>();
  for (const text of corpus) {
    for (const ch of text) {
      if (ch.charCodeAt(0) < 0x3400) continue;         // 只要汉字
      if (charMap.has(ch)) continue;
      const simp = toSimp(ch);
      if (simp !== ch && simp.length === 1) charMap.set(ch, simp);
    }
  }
  db.run("DELETE FROM char_simp");
  for (const [trad, simp] of charMap) {
    db.run("INSERT OR IGNORE INTO char_simp (trad, simp) VALUES (?, ?)", [trad, simp]);
  }

  const combos = q("SELECT id, disease FROM combinations") as [string, string][];
  for (const [id, disease] of combos) {
    db.run("UPDATE combinations SET disease_simp = ? WHERE id = ?", [toSimp(disease ?? ""), id]);
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];

  // 1) 每一行都必须有检索键
  const missName = q("SELECT code FROM points WHERE name_simp IS NULL OR name_simp = ''");
  if (missName.length) problems.push(`${missName.length} 个穴位缺 name_simp`);
  // 拼音列本身有空值（58 个奇穴没有拼音数据）——只要求「有拼音的必须有键」，不造拼音
  const missPy = q(
    "SELECT code FROM points WHERE pinyin IS NOT NULL AND pinyin <> '' AND (pinyin_key IS NULL OR pinyin_key = '')",
  );
  if (missPy.length) problems.push(`${missPy.length} 个有拼音的穴位缺 pinyin_key`);
  const noPinyin = q("SELECT COUNT(*) FROM points WHERE pinyin IS NULL OR pinyin = ''")[0][0];

  // 2) 简体化必须真的发生（繁体用例：病名里「中風」→「中风」）
  const dcd = q("SELECT disease, disease_simp FROM combinations WHERE disease LIKE '%中風%' LIMIT 3") as string[][];
  if (!dcd.length) problems.push("找不到含「中風」的病名，无法验证转换");
  for (const [orig, simp] of dcd) {
    if (orig === simp) problems.push(`病名未转换：${orig}`);
    if (!/中风/.test(simp)) problems.push(`「${orig}」应转出「中风」，实际 ${simp}`);
  }
  const 中风 = q("SELECT COUNT(*) FROM combinations WHERE disease_simp LIKE '%中风%'")[0][0];
  if (Number(中风) === 0) problems.push("简体「中风」在 disease_simp 中命中 0 条");

  // 3) 逐行回算：name_simp 必须等于 toSimp(name)
  let mismatch = 0;
  for (const [code, name, simp] of q("SELECT code, name, name_simp FROM points") as string[][]) {
    if (toSimp(name) !== simp) { mismatch++; if (mismatch <= 3) problems.push(`${code} name_simp 与 toSimp(name) 不一致`); }
  }

  // 4) 别名 JSON 仍可解析
  const aliasRows = q("SELECT code, aliases_simp FROM points WHERE aliases_simp IS NOT NULL") as string[][];
  for (const [code, json] of aliasRows) {
    try {
      const list = JSON.parse(json) as string[];
      if (!Array.isArray(list) || list.some((x) => typeof x !== "string")) problems.push(`${code} aliases_simp 结构异常`);
    } catch { problems.push(`${code} aliases_simp 不是合法 JSON`); }
  }

  // 5) 单字表：能把繁体输入逐字转成简体（服务端靠它归一查询）
  const toSimpByTable = (text: string): string => {
    const map = new Map((q("SELECT trad, simp FROM char_simp") as string[][]).map(([t, sp]) => [t, sp]));
    return [...text].map((ch) => map.get(ch) ?? ch).join("");
  };
  const charCount = q("SELECT COUNT(*) FROM char_simp")[0][0];
  // 阈值只是防「表没生成」，真正的门是下面两条具体转换
  if (Number(charCount) < 200) problems.push(`char_simp 只有 ${charCount} 条，疑似未生成`);
  const t2s = toSimpByTable("陽陵泉");
  if (t2s !== "阳陵泉") problems.push(`char_simp 无法转换「陽陵泉」→「${t2s}」`);
  const t2s2 = toSimpByTable("中風不省人事");
  if (t2s2 !== "中风不省人事") problems.push(`char_simp 无法转换「中風不省人事」→「${t2s2}」`);

  // 6) 拼音键能被小写查询命中
  const hegu = q("SELECT code FROM points WHERE pinyin_key = 'hegu'");
  if (!hegu.length) problems.push("pinyin_key='hegu' 查不到 LI4");

  console.log(`[检索列] points ${points.length} 行已补 name_simp/aliases_simp/pinyin_key；combinations ${combos.length} 行补 disease_simp`);
  console.log(`[检索列] 简体「中风」命中 ${中风} 方；别名列 ${aliasRows.length} 行；pinyin 'hegu' → ${hegu.flat().join(",")}`);
  console.log(`[检索列] 无拼音字段 ${noPinyin} 穴（奇穴源数据缺拼音，不杜撰）`);
  console.log(`[检索列] 单字繁简表 ${charCount} 条；「陽陵泉」→「${t2s}」、「中風不省人事」→「${t2s2}」`);
  console.log(`[检索列] 样例：`);
  for (const r of q("SELECT code, name, name_simp, pinyin_key, aliases_simp FROM points WHERE aliases_simp IS NOT NULL LIMIT 4") as string[][]) {
    console.log("   ", r.join(" | "));
  }
  if (problems.length) {
    console.error("[检索列] 验收失败：");
    for (const p of problems) console.error("   -", p);
    process.exit(1);
  }
  console.log("[检索列] 验收通过：检索键齐全、繁简转换生效、别名 JSON 合法、拼音可命中");
})();
