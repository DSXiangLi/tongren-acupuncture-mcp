/**
 * render-wiki-from-db.ts — 从 data/tcm.db 全量渲染 wiki（L4）
 *
 * 规范依据：docs/design/22-数据分层与清理规范.md（D2/D3/D4）
 *   - 页面是派生物：所有事实来自 DB，页脚标明 derived_from
 *   - 禁止内嵌古籍原文全文（原文在 data/books，DB 在 point_classics），页面只给「书·卷·篇 + 条数 + 取法」
 *   - 禁止「待填充」占位：没数据的段落直接不输出
 *   - 不覆盖手写叙述页 principles/ symptoms/
 *
 * Usage: npx tsx scripts/render-wiki-from-db.ts [--dry]
 */
import { writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { getDB, queryAll, queryOne, closeDB } from "../server/db.ts";

const WIKI = join(process.cwd(), "wiki");
const DRY = process.argv.includes("--dry");

const stat = { points: 0, extras: 0, meridians: 0, categories: 0, classicsLines: 0 };

function safe(s: string): string {
  return s.replace(/\//g, "-").replace(/\s+/g, "");
}

function jsonList(v: string | null): string[] {
  if (!v) return [];
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return v.split(/[,、]/).map((s) => s.trim()).filter(Boolean);
  }
}

/** 奇穴 meridian_id → 部位名 */
const EXTRA_PART: Record<string, string> = {
  "EX-HN": "头颈部",
  "EX-B": "胸腹部",
  "EX-BA": "背部",
  "EX-LE": "下肢部",
  "EX-UE": "上肢部",
};

/** 部分奇穴的 region 字段直接存了定位原句，不能当"区域"用 */
function isSentence(s: string | null | undefined): boolean {
  if (!s) return false;
  return s.length > 10 || /[，。；、]/.test(s);
}

/** 配伍角色码 → 中文 */
const ROLE_LABEL: Record<string, string> = {
  main: "主穴",
  core: "核心穴",
  addition: "随证加穴",
  repeat: "重复出现",
  classical: "经方原配",
};

function write(rel: string, content: string) {
  const full = join(WIKI, rel);
  if (DRY) return;
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content.endsWith("\n") ? content : content + "\n");
}

/** 取穴描述：把 location_relations 的结构化字段拼成人话（不是原文抄录） */
function measureLine(rels: any[]): string {
  const parts: string[] = [];
  for (const r of rels) {
    if (r.kind === "distance" && r.reference) {
      const cun = r.cun != null ? `${r.cun}寸` : "";
      parts.push(`从${r.reference}${r.direction ?? ""}${cun}${r.approximate ? "（约）" : ""}`);
    } else if (r.detail) {
      parts.push(r.detail);
    }
  }
  return parts.join("；");
}

async function main() {
  const db = await getDB();

  const meridians = queryAll(db, "SELECT * FROM meridians ORDER BY hour, id") as any[];
  const mName: Record<string, string> = {};
  for (const m of meridians) mName[m.id] = m.name;

  const vessels = queryAll(db, "SELECT * FROM vessels") as any[];
  const vName: Record<string, string> = {};
  for (const v of vessels) vName[v.id] = v.name;

  // ── 1. 穴位页 ───────────────────────────────────────────────
  const points = queryAll(db, "SELECT * FROM points ORDER BY meridian_id, point_index, code") as any[];

  for (const p of points) {
    const isExtra = p.catalog === "extra";
    const loc = queryOne(db, "SELECT * FROM location_facts WHERE point_code = ?", [p.code]) as any;
    const rels = queryAll(db, "SELECT * FROM location_relations WHERE point_code = ? ORDER BY ordinal", [p.code]) as any[];
    const cats = queryAll(db, "SELECT category, sub_category FROM point_categories WHERE point_code = ? ORDER BY category", [p.code]) as any[];
    const ind = queryOne(db, "SELECT * FROM point_indications_modern WHERE point_code = ?", [p.code]) as any;
    const tech = queryAll(db, "SELECT * FROM point_technique WHERE point_code = ?", [p.code]) as any[];
    const classics = queryAll(db, "SELECT book_name, book_id, volume, chapter, COUNT(*) n FROM point_classics WHERE point_code = ? GROUP BY book_name, book_id, volume, chapter ORDER BY book_name, volume", [p.code]) as any[];
    const combs = queryAll(db, `SELECT c.name, c.disease, c.pattern, c.source_name, cp.role
        FROM combination_points cp JOIN combinations c ON c.id = cp.combination_id
        WHERE cp.point_code = ? ORDER BY c.disease`, [p.code]) as any[];
    const confluent = queryOne(db, "SELECT * FROM vessel_confluent WHERE point_code = ?", [p.code]) as any;
    const luo = queryOne(db, "SELECT * FROM luo_vessels WHERE point_code = ?", [p.code]) as any;

    const aliases = jsonList(p.aliases);
    const rawRegion = loc?.region ?? p.region ?? "";
    const region = isSentence(rawRegion) ? "" : rawRegion;
    const locText = isSentence(rawRegion) ? rawRegion : "";
    const meridianName = isExtra
      ? `经外奇穴${EXTRA_PART[p.meridian_id] ? `（${EXTRA_PART[p.meridian_id]}）` : ""}`
      : mName[p.meridian_id] ?? p.meridian_id;
    const measuring = measureLine(rels);
    const catNames = cats.map((c) => c.category);
    const derived = ["points", "location_facts", "location_relations", "point_categories"];
    if (ind) derived.push("point_indications_modern");
    if (tech.length) derived.push("point_technique");
    if (classics.length) derived.push("point_classics");
    if (combs.length) derived.push("combination_points");
    if (confluent) derived.push("vessel_confluent");

    const out: string[] = [];
    out.push("---");
    out.push("type: point");
    out.push(`code: ${p.code}`);
    out.push(`name: ${p.name}`);
    out.push(`pinyin: ${p.pinyin ?? ""}`);
    out.push(`meridian: ${p.meridian_id}`);
    out.push(`meridian_name: ${meridianName}`);
    out.push(`categories: [${catNames.join(", ")}]`);
    if (region) out.push(`region: ${region}`);
    out.push(`bilateral: ${p.bilateral === 1}`);
    out.push(`catalog: ${p.catalog ?? "standard"}`);
    if (p.standard_clause) out.push(`standard: GB/T 12346-2021 §${p.standard_clause}`);
    if (aliases.length) out.push(`aliases: [${aliases.join(", ")}]`);
    out.push(`classics_refs: ${classics.reduce((a, c) => a + c.n, 0)}`);
    out.push(`derived_from: [${derived.join(", ")}]`);
    out.push("---");
    out.push("");
    out.push(`# ${p.name} ${p.code}`);
    out.push("");

    // 基本信息
    out.push("## 基本信息");
    out.push("");
    const meridianLink = isExtra
      ? meridianName
      : mName[p.meridian_id]
        ? `[[meridians/${safe(p.meridian_id + "-" + mName[p.meridian_id])}|${mName[p.meridian_id]}]]`
        : p.meridian_id;
    out.push(`- **归经**：${meridianLink}${p.point_index ? ` 第${p.point_index}穴` : ""}`);
    out.push(`- **穴类**：${catNames.length ? catNames.map((c) => `[[categories/${c}|${c}]]`).join("、") : "—"}`);
    out.push(`- **定位**：${locText || region || "—"}${p.standard_clause ? `（GB/T 12346-2021 §${p.standard_clause}）` : ""}`);
    if (measuring) out.push(`- **取穴**：${measuring}`);
    if (aliases.length) out.push(`- **别名**：${aliases.join("、")}`);
    if (p.bilateral === 1) out.push("- **左右**：双侧");
    out.push("");

    // 3D 位置
    out.push("## 3D 位置");
    out.push("");
    out.push(
      p.pos_x != null
        ? `- 坐标：[${p.pos_x.toFixed(6)}, ${p.pos_y.toFixed(6)}, ${p.pos_z.toFixed(6)}]`
        : "- 坐标：未导入",
    );
    if (region) out.push(`- 体表区域：${region}`);
    if (p.position_provenance) out.push(`- 来源：${p.position_provenance}`);
    out.push("");

    // 主治
    if (ind) {
      out.push("## 主治");
      out.push("");
      out.push(`**现代主治**（${ind.reference ?? "—"}${ind.page ? ` 第 ${ind.page} 页` : ""}）`);
      out.push("");
      out.push(`- ${ind.indications}`);
      out.push("");
      if (ind.curation) out.push(`> 整理方式：${ind.curation}`);
      out.push("");
    }

    // 刺灸
    if (tech.length) {
      out.push("## 刺灸");
      out.push("");
      out.push("| 书 | 卷 | 篇 | 刺 | 灸 |");
      out.push("|---|---|---|---|---|");
      for (const t of tech) {
        out.push(`| ${t.source.split("·")[0]} | ${t.volume ?? "—"} | ${t.chapter ?? "—"} | ${t.needle ?? "—"} | ${t.moxa ?? "—"} |`);
      }
      out.push("");
    }

    // 古籍记载（只给定位，不抄正文）
    if (classics.length) {
      out.push("## 古籍记载");
      out.push("");
      out.push("| 书 | 卷 | 篇 | 条数 |");
      out.push("|---|---|---|---|");
      for (const c of classics) out.push(`| ${c.book_name} | ${c.volume ?? "—"} | ${c.chapter ?? "—"} | ${c.n} |`);
      out.push("");
      out.push(`> 原文不在此页复制。取全文：工具 \`get_classic_text(point_code="${p.code}")\`；`);
      out.push(`> 逐字原文：\`data://book/{bookId}/{vol}\`（书名→ID 见 \`data://books\`）。`);
      out.push("");
      stat.classicsLines += classics.reduce((a, c) => a + c.n, 0);
    }

    // 配伍
    if (combs.length) {
      const byRole: Record<string, any[]> = {};
      for (const c of combs) (byRole[c.role ?? "other"] ||= []).push(c);
      out.push("## 配伍");
      out.push("");
      out.push(`共见于 ${combs.length} 方（按引文出处回溯：\`data://relations\` 的 point-combination 边）。`);
      out.push("");
      for (const [role, list] of Object.entries(byRole)) {
        out.push(`### ${ROLE_LABEL[role] ?? role}（${list.length}）`);
        out.push("");
        for (const c of list.slice(0, 30)) out.push(`- ${c.disease}${c.pattern ? ` 〔${c.pattern}〕` : ""} — ${c.source_name ?? ""}`);
        if (list.length > 30) out.push(`- …（其余 ${list.length - 30} 方略）`);
        out.push("");
      }
    }

    // 八脉交会 / 络脉
    if (confluent) {
      out.push("## 八脉交会");
      out.push("");
      out.push(`- 通 ${vName[confluent.vessel_id] ?? confluent.vessel_id}（${confluent.vessel_id}）`);
      if (confluent.pair_point_code) out.push(`- 配对穴：${confluent.pair_point_code}`);
      out.push("");
    }
    if (luo) {
      out.push("## 络脉");
      out.push("");
      out.push(`- ${luo.name}：${luo.summary ?? "—"}`);
      out.push(`- 别走：${luo.connection ?? "—"}（《灵枢·经脉》，原文见 \`get_classic_text\` 同名条）`);
      out.push("");
    }

    out.push("---");
    out.push("");
    out.push(`> 本页由 \`scripts/render-wiki-from-db.ts\` 从 \`data/tcm.db\` 生成，勿手工编辑。`);

    write(join("points", safe(`${p.code}-${p.name}.md`)), out.join("\n"));
    stat.points++;
    if (isExtra) stat.extras++;
  }
  console.log(`[wiki] 穴位页 ${stat.points}（其中奇穴 ${stat.extras}），古籍定位 ${stat.classicsLines} 条`);

  // ── 2. 经络页 ───────────────────────────────────────────────
  for (const m of meridians) {
    const mPoints = queryAll(db,
      "SELECT code, name FROM points WHERE meridian_id = ? AND catalog != 'extra' ORDER BY point_index", [m.id]) as any[];
    const channel = queryOne(db, "SELECT * FROM meridian_channel WHERE meridian_id = ?", [m.id]) as any;
    const course = queryOne(db, "SELECT * FROM meridian_sections WHERE meridian_id = ? AND section_type = 'course' ORDER BY ordinal LIMIT 1", [m.id]) as any;
    const luo = queryOne(db, "SELECT * FROM luo_vessels WHERE parent_meridian = ?", [m.id]) as any;
    const confluents = queryAll(db,
      "SELECT vc.point_code, vc.vessel_id, p.name FROM vessel_confluent vc JOIN points p ON p.code = vc.point_code WHERE p.meridian_id = ?", [m.id]) as any[];

    const out: string[] = [];
    out.push("---");
    out.push("type: meridian");
    out.push(`code: ${m.id}`);
    out.push(`name: ${m.name}`);
    out.push(`polarity: ${m.polarity ?? ""}`);
    out.push(`hour: ${m.hour ?? ""}`);
    out.push(`branch: ${m.branch ?? ""}`);
    out.push(`paired: ${m.paired_id ?? ""}`);
    out.push(`next: ${m.next_id ?? ""}`);
    out.push(`point_count: ${mPoints.length}`);
    const derived = ["meridians", "points", "location_facts"];
    if (channel) derived.push("meridian_channel");
    if (luo) derived.push("luo_vessels");
    if (confluents.length) derived.push("vessel_confluent");
    if (course) derived.push("meridian_sections");
    out.push(`derived_from: [${derived.join(", ")}]`);
    out.push("---");
    out.push("");
    out.push(`# ${m.name}`);
    out.push("");

    out.push("## 经脉循行");
    out.push("");
    if (m.origin) out.push(`- 起于${m.origin}，属${m.belonging ?? "—"}，络${m.connection ?? "—"}。`);
    if (m.junction) out.push(`- 交接：${m.junction}`);
    if (course) {
      out.push(`- 循行原文：《黄帝内经·灵枢》${course.chapter ?? ""}（段 ${course.para_start}–${course.para_end}，${String(course.text ?? "").length} 字）`);
      out.push(`  取全文：\`query_by_meridian(meridian_id="${m.id}")\` 的 \`course\`，或 \`data://book/lingshu/1\`。`);
    }
    if (channel) {
      out.push(`- 病候定位：《${channel.book}》${channel.chapter ?? ""}（「是动则病 / 所生病」两段）`);
      out.push(`  取全文：工具 \`query_by_meridian\` 的 \`channel\`，或 \`data://book/lingshu_jizhu/2\`。`);
    }
    if (m.note) out.push(`- 备注：${m.note}`);
    out.push("");

    out.push("## 属络关系");
    out.push("");
    out.push(`- 属：${m.belonging ?? "—"} / 络：${m.connection ?? "—"}`);
    if (m.paired_id && mName[m.paired_id]) {
      out.push(`- 表里经：[[meridians/${safe(m.paired_id + "-" + mName[m.paired_id])}|${mName[m.paired_id]}]]`);
    }
    if (m.next_id && mName[m.next_id]) {
      out.push(`- 下一条经：[[meridians/${safe(m.next_id + "-" + mName[m.next_id])}|${mName[m.next_id]}]]`);
    }
    out.push("");

    if (luo) {
      out.push("## 络脉");
      out.push("");
      out.push(`- ${luo.name}（络穴 [[points/${luo.point_code}-${queryOne(db, "SELECT name FROM points WHERE code = ?", [luo.point_code])?.name ?? ""}|${luo.point_code}]]）`);
      out.push(`- ${luo.summary ?? "—"}`);
      out.push(`- 别走：${luo.connection ?? "—"}`);
      out.push("");
    }

    out.push(`## 穴位序列（${mPoints.length}穴）`);
    out.push("");
    out.push(mPoints.map((p) => `[[points/${p.code}-${p.name}|${p.name}]]`).join(" → "));
    out.push("");

    if (confluents.length) {
      out.push("## 八脉交会");
      out.push("");
      for (const c of confluents) out.push(`- [[points/${c.point_code}-${c.name}|${c.name}]] 通 ${vName[c.vessel_id] ?? c.vessel_id}`);
      out.push("");
    }

    out.push("---");
    out.push("");
    out.push(`> 本页由 \`scripts/render-wiki-from-db.ts\` 从 \`data/tcm.db\` 生成，勿手工编辑。`);
    write(join("meridians", safe(`${m.id}-${m.name}.md`)), out.join("\n"));
    stat.meridians++;
  }
  console.log(`[wiki] 经络页 ${stat.meridians}`);

  // ── 3. 穴类页 ───────────────────────────────────────────────
  const cats = queryAll(db, "SELECT DISTINCT category FROM point_categories ORDER BY category") as any[];
  for (const c of cats) {
    const members = queryAll(db,
      `SELECT p.code, p.name, p.meridian_id, pc.source FROM point_categories pc
       JOIN points p ON p.code = pc.point_code WHERE pc.category = ? ORDER BY p.meridian_id, p.point_index`,
      [c.category]) as any[];
    const byMeridian: Record<string, any[]> = {};
    for (const m of members) (byMeridian[m.meridian_id] ||= []).push(m);
    const out: string[] = [];
    out.push("---");
    out.push("type: category");
    out.push(`name: ${c.category}`);
    out.push(`count: ${members.length}`);
    out.push(`derived_from: [point_categories, points]`);
    out.push("---");
    out.push("");
    out.push(`# ${c.category}`);
    out.push("");
    out.push(`## 成员穴位（${members.length}穴）`);
    out.push("");
    for (const [mid, list] of Object.entries(byMeridian)) {
      out.push(`**${mName[mid] ?? mid}**：${list.map((p) => `[[points/${p.code}-${p.name}|${p.name}]]`).join("、")}`);
      out.push("");
    }
    const src = members.find((m) => m.source)?.source;
    if (src) {
      out.push("## 出处");
      out.push("");
      out.push(`- 归类来源：${src}`);
      out.push("");
    }
    out.push("---");
    out.push("");
    out.push(`> 本页由 \`scripts/render-wiki-from-db.ts\` 从 \`data/tcm.db\` 生成，勿手工编辑。`);
    write(join("categories", `${c.category}.md`), out.join("\n"));
    stat.categories++;
  }
  console.log(`[wiki] 穴类页 ${stat.categories}`);

  // ── 4. INDEX.md ────────────────────────────────────────────
  const group: Record<string, any[]> = {};
  for (const p of points) (group[p.meridian_id] ||= []).push(p);

  const idx: string[] = [];
  idx.push("# 中医针灸知识库索引");
  idx.push("");
  idx.push("> 自动生成，勿手工编辑。重建：`npm run init-wiki`（全部页面，含本索引）。");
  idx.push("> 体量数字不写在这里（会过期）：运行时导航见 `data://index`。");
  idx.push("");
  idx.push("## 总览");
  idx.push("");
  idx.push("| 目录 | 内容 |");
  idx.push("|---|---|");
  idx.push("| `points/` | 每穴一页：归经、取穴、3D、主治、刺灸、古籍定位、配伍 |");
  idx.push("| `meridians/` | 十二经：循行、属络、络脉、穴位序列、八脉交会 |");
  idx.push("| `categories/` | 五输穴/原穴/络穴成员表 |");
  idx.push("| `principles/` | 配穴法与原理（手写叙述） |");
  idx.push("| `symptoms/` | 症状辨治（手写叙述） |");
  idx.push("");
  idx.push("## 古籍原文");
  idx.push("");
  idx.push("原文不落在 wiki：`data/books/` 逐字分卷，入口 `data://books`，按卷读 `data://book/{bookId}/{vol}`。");
  idx.push("");
  idx.push("## 穴位");
  idx.push("");
  for (const m of meridians) {
    const list = group[m.id] ?? [];
    if (!list.length) continue;
    idx.push(`### ${m.name}（${list.length}穴）`);
    idx.push("");
    for (const p of list) {
      const catStr = queryAll(db, "SELECT category FROM point_categories WHERE point_code = ?", [p.code]).map((c: any) => c.category).join("/");
      idx.push(`- [[points/${p.code}-${p.name}|${p.code} ${p.name}]]${catStr ? ` [${catStr}]` : ""}`);
    }
    idx.push("");
  }
  const extraList = points.filter((p) => p.catalog === "extra");
  if (extraList.length) {
    idx.push(`### 经外奇穴（${extraList.length}穴）`);
    idx.push("");
    for (const p of extraList) idx.push(`- [[points/${p.code}-${p.name}|${p.code} ${p.name}]]`);
    idx.push("");
  }
  idx.push("## 经络");
  idx.push("");
  for (const m of meridians) idx.push(`- [[meridians/${m.id}-${m.name}|${m.name}]] — ${m.polarity ?? ""}${m.hour != null ? ` ${m.hour}时` : ""}`);
  idx.push("");
  idx.push("## 穴类");
  idx.push("");
  for (const c of cats) idx.push(`- [[categories/${c.category}|${c.category}]]`);
  idx.push("");
  const principles = existsSync(join(WIKI, "principles")) ? readdirSync(join(WIKI, "principles")).filter((f) => f.endsWith(".md")) : [];
  if (principles.length) {
    idx.push("## 原理");
    idx.push("");
    for (const f of principles) idx.push(`- [[principles/${f.replace(/\.md$/, "")}|${f.replace(/\.md$/, "")}]]`);
    idx.push("");
  }
  const symptoms = existsSync(join(WIKI, "symptoms")) ? readdirSync(join(WIKI, "symptoms")).filter((f) => f.endsWith(".md")) : [];
  if (symptoms.length) {
    idx.push("## 症状");
    idx.push("");
    for (const f of symptoms) idx.push(`- [[symptoms/${f.replace(/\.md$/, "")}|${f.replace(/\.md$/, "")}]]`);
    idx.push("");
  }
  idx.push("---");
  idx.push("");
  idx.push(`> 本页由 \`scripts/render-wiki-from-db.ts\` 生成，勿手工编辑。`);
  write("INDEX.md", idx.join("\n"));
  console.log(`[wiki] INDEX.md：${meridians.length} 经 / ${extraList.length} 奇穴`);

  await closeDB();
  console.log("\n完成。" + (DRY ? "（--dry 未写盘）" : ""));
}

main().catch((e) => { console.error(e); process.exit(1); });
