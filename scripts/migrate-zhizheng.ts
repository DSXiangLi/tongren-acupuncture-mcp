/**
 * migrate-zhizheng.ts — 从《针灸大成》卷九「治症總要」抽取配穴方案（B2-4）
 *
 * 源：ref/jicheng/book/針灸大成/9.txt（CC0）
 * 结构：`〔第N〕病症描述：穴1　穴2　穴3（注）`，部分条目后有「復刺後穴：穴x 穴y」
 *
 * 抽取规则（不做推断，只做切分与穴名对齐）：
 *   1. 按 〔第N〕 切条
 *   2. 首个「：」之前 = 病症名；之后 = 穴位串
 *   3. 遇到「問曰 / 答曰 / 復刺後穴」即截断主穴串；「復刺後穴：」之后再取一遍
 *   4. 穴位串按 空格/全角空格/顿号 切 token；token 内用「最长前缀匹配」拆合并写法（環跳足三裡 → 环跳 + 足三里）
 *   5. 单字残片（源文本全角空格截断，如「肩　」= 肩髃）一律不入库，只统计上报
 *
 * 写入：combinations（id=dcd-N）+ combination_points(role=main|repeat)
 *
 * 事实性验收：
 *   - 每条方案的病症名与原文首句一致；locator 指向 〔第N〕 与源行
 *   - 每个 code 必须在 points 表；每条方案 ≥2 个不同穴
 *   - 打印未匹配 token Top15（人工判断是省称、别名还是截断）
 *   - 抽样 3 条打印「原文 → 解析结果」
 *
 * Usage: npx tsx scripts/migrate-zhizheng.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { PROJECT_ROOT, DB_PATH } from "../server/paths.ts";
import { toSimp, pointNameKey } from "./lib/chinese.ts";
import { buildPointIndex, resolvePoint, type PointIndex } from "./lib/point-match.ts";

const SRC = join(PROJECT_ROOT, "ref", "jicheng", "book", "針灸大成", "9.txt");
const BOOK = "针灸大成";
const CHAPTER = "卷九·治症總要";

interface Combo { idx: number; disease: string; main: string[]; repeat: string[]; sourceLine: number; raw: string }

const NUM = "一二三四五六七八九十百";

/** 在一段穴位串里做最长前缀匹配，返回命中的 code 与未命中的字符片段 */
function matchCodes(text: string, idx: PointIndex, namesByLen: string[]): { codes: string[]; misses: string[] } {
  const simp = toSimp(text).replace(/[（(][^）)]*[）)]/g, "");
  const tokens = simp.split(/[\s\u3000、,，。；;]+/).filter(Boolean);
  const codes: string[] = [];
  const misses: string[] = [];
  for (const token of tokens) {
    let rest = token;
    let matchedAny = false;
    while (rest.length > 0) {
      const hit = namesByLen.find((n) => rest.startsWith(n));
      if (hit) {
        const code = idx.byKey.get(pointNameKey(hit));
        if (code) codes.push(code);
        rest = rest.slice(hit.length);
        matchedAny = true;
      } else {
        // 没有正名前缀命中时，先试「别名 / 唯一后缀」（如 絕骨→懸鐘、三陽五會→百會）
        const r = resolvePoint(rest, idx);
        if (r.code) { codes.push(r.code); break; }
        // 单个字符跳过，把连续未命中的片段记下来
        let i = 1;
        while (i < rest.length && !namesByLen.some((n) => rest.slice(i).startsWith(n))) i++;
        misses.push(rest.slice(0, i));
        rest = rest.slice(i);
      }
    }
    if (!matchedAny && token.length <= 3) misses.push(token);
  }
  return { codes: [...new Set(codes)], misses };
}

async function main(): Promise<void> {
  const raw = readFileSync(SRC, "utf-8").replace(/\r\n/g, "\n");
  const start = raw.indexOf("=====治症總要=====");
  const end = raw.indexOf("=====東垣針法=====");
  if (start < 0 || end < 0) throw new Error("找不到「治症總要」篇章边界");
  const section = raw.slice(start, end);
  const sectionLine0 = raw.slice(0, start).split("\n").length;

  const chunks = section.split(new RegExp(`〔第([${NUM}]+)〕`));
  // chunks = [前言, 序号1, 正文1, 序号2, 正文2, ...]
  const entries: Array<{ no: string; body: string }> = [];
  for (let i = 1; i < chunks.length; i += 2) entries.push({ no: chunks[i], body: chunks[i + 1] ?? "" });

  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(DB_PATH));
  const idx = buildPointIndex(db);
  const namesByLen = [...idx.byKey.keys()].sort((a, b) => b.length - a.length);

  const combos: Combo[] = [];
  const dropped: Array<{ no: string; disease: string; codes: string[] }> = [];
  const missCount = new Map<string, number>();
  for (const e of entries) {
    const body = e.body.trim();
    const colon = body.indexOf("：");
    if (colon < 0) continue;
    const diseaseRaw = body.slice(0, colon).replace(/\s+/g, "").replace(/者$/, "");
    let rest = body.slice(colon + 1);
    // 截断：问答与复刺之前是主穴
    const cutAt = rest.search(/問曰|答曰|復刺後穴|再刺後穴|又刺|復刺/);
    const repeatMarker = rest.search(/復刺後穴|再刺後穴/);
    const mainPart = cutAt >= 0 ? rest.slice(0, cutAt) : rest;
    let repeatPart = "";
    if (repeatMarker >= 0) {
      const after = rest.slice(repeatMarker);
      const c2 = after.indexOf("：");
      if (c2 >= 0) repeatPart = after.slice(c2 + 1, 160);
    }
    const main = matchCodes(mainPart, idx, namesByLen);
    const repeat = repeatPart ? matchCodes(repeatPart, idx, namesByLen) : { codes: [], misses: [] };
    for (const m of [...main.misses, ...repeat.misses]) {
      if (m.length >= 1) missCount.set(m, (missCount.get(m) ?? 0) + 1);
    }
    // 至少 2 个穴才算一个「配穴方案」；单穴条目多为原文残句，不入库
    if (main.codes.length + repeat.codes.length < 2) { dropped.push({ no: e.no, disease: diseaseRaw, codes: [...main.codes, ...repeat.codes] }); continue; }
    // 源行号：在 section 内定位该条目
    const at = section.indexOf(e.body.slice(0, 12));
    const line = sectionLine0 + (at > 0 ? section.slice(0, at).split("\n").length - 1 : 0);
    combos.push({ idx: Number(romanize(e.no)), disease: diseaseRaw.slice(0, 30), main: main.codes, repeat: repeat.codes, sourceLine: line, raw: body.slice(0, 120) });
  }

  // ---- 写库 ----
  db.run("BEGIN TRANSACTION");
  db.run("DELETE FROM combination_points WHERE combination_id LIKE 'dcd-%'");
  db.run("DELETE FROM combinations WHERE id LIKE 'dcd-%'");
  let pointRows = 0;
  for (let n = 0; n < combos.length; n++) {
    const c = combos[n];
    // id 用序号而非「第N」：源文本里有重复编号（同一症名出现两次），用第N会撞主键
    const id = `dcd-${String(n + 1).padStart(3, "0")}`;
    db.run(
      "INSERT INTO combinations (id, name, disease, pattern, source, source_name, note) VALUES (?,?,?,?,?,?,?)",
      [id, c.disease, c.disease, `治症總要〔第${c.idx}〕`, `jicheng/針灸大成/9.txt:L${c.sourceLine}`, `${BOOK}·${CHAPTER}`, c.raw],
    );
    for (const code of c.main) { db.run("INSERT OR IGNORE INTO combination_points (combination_id, point_code, role) VALUES (?,?,?)", [id, code, "main"]); pointRows++; }
    for (const code of c.repeat) { db.run("INSERT OR IGNORE INTO combination_points (combination_id, point_code, role) VALUES (?,?,?)", [id, code, "repeat"]); pointRows++; }
  }
  db.run("COMMIT");
  writeFileSync(DB_PATH, Buffer.from(db.export()));

  // ---------- 事实性验收 ----------
  const problems: string[] = [];
  const stored = db.exec("SELECT id, name, source, note FROM combinations WHERE id LIKE 'dcd-%'")[0]?.values ?? [];
  const storedPts = db.exec("SELECT combination_id, point_code FROM combination_points WHERE combination_id LIKE 'dcd-%'")[0]?.values ?? [];
  const perCombo = new Map<string, string[]>();
  for (const [cid, code] of storedPts as [string, string][]) {
    const l = perCombo.get(cid) ?? []; l.push(code); perCombo.set(cid, l);
  }
  if (stored.length !== combos.length) problems.push(`落库方案 ${stored.length} != 解析 ${combos.length}`);
  const known = new Set((db.exec("SELECT code FROM points")[0]?.values ?? []).map((r: any) => r[0]));
  for (const [id, name] of stored as [string, string][]) {
    const codes = perCombo.get(id) ?? [];
    if (!name || !String(name).trim()) problems.push(`${id} 病症名为空`);
    if (codes.length < 2) problems.push(`${id} 穴位不足 2 个`);
    for (const c of codes) if (!known.has(c)) problems.push(`${id} 含未知穴 ${c}`);
  }
  for (const c of combos) {
    // 原文有全角空格/断行，比对前去掉所有空白
    const flat = (x: string) => toSimp(x).replace(/[\s\u3000]/g, "");
    if (!flat(c.raw).startsWith(flat(c.disease.slice(0, 6)))) problems.push(`第${c.idx} 病症名与原文字首不符`);
  }

  const dist = combos.map((c) => c.main.length + c.repeat.length);
  const avg = (dist.reduce((a, b) => a + b, 0) / Math.max(dist.length, 1)).toFixed(1);
  console.log(`[配穴] 条目 ${entries.length}，解析出方案 ${combos.length}，落库 ${stored.length} 条 / ${pointRows} 条穴位关系`);
  console.log(`[配穴] 每方案穴数：min=${Math.min(...dist)} max=${Math.max(...dist)} avg=${avg}`);
  if (dropped.length) console.log(`[配穴] 因不足 2 穴剔除 ${dropped.length} 条：${dropped.map((d) => `${d.disease}(${d.codes.join("/") || "无"})`).join("；")}`);
  const topMiss = [...missCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
  console.log(`[配穴] 未匹配片段 Top15：${topMiss.map(([k, v]) => `${k}×${v}`).join(" ")}`);

  for (const want of [1, 7, 33]) {
    const c = combos.find((x) => x.idx === want);
    if (!c) continue;
    console.log(`  抽样〔第${want}〕${c.disease}：主穴 ${c.main.join(",")}${c.repeat.length ? " 复刺 " + c.repeat.join(",") : ""}`);
    console.log(`        原文：${c.raw.slice(0, 70)}`);
  }

  if (problems.length) {
    console.error(`\n[配穴] 验收失败 ${problems.length} 项：`);
    for (const p of problems.slice(0, 15)) console.error("  - " + p);
    process.exit(1);
  }
  console.log("[配穴] 验收通过：病症名与原文字首一致，每条方案 ≥2 穴，全部命中 points 表");
}

/** 中文序号 → 数字（第N，1..200 足够） */
function romanize(s: string): number {
  const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (s === "十") return 10;
  if (s.length === 1) return map[s] ?? 0;
  if (s.startsWith("十")) return 10 + (map[s[1]] ?? 0);
  if (s.endsWith("十")) return (map[s[0]] ?? 0) * 10;
  const i = s.indexOf("十");
  if (i > 0) return (map[s[0]] ?? 0) * 10 + (map[s[2]] ?? 0);
  return map[s] ?? 0;
}

main().catch((e) => { console.error(e); process.exit(1); });
