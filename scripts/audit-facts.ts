/**
 * audit-facts.ts — 数据事实核验（27 号方案的可执行部分）
 *
 * 与 audit-data.ts 的区别：
 *   audit-data  → 「覆盖率够不够」（have/total）
 *   audit-facts → 「值对不对」（结构/格式/区间/回源/交叉/一致/语义）
 *
 * 每条断言都有 id，对应 docs/design/27-数据全面核验方案.md 的数据项编号。
 * 任一 must 级断言失败 → 退出码 1（可进 CI）。
 *
 * Usage: npm run audit:facts [-- --verbose]
 */
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { DB_PATH, DATA_DIR, PROJECT_ROOT } from "../server/paths.ts";
import { toSimp, pointNameKey } from "./lib/chinese.ts";
import { readXlsx } from "./lib/xlsx.ts";
import { buildLocationSteps, relationStepText } from "../server/location-steps.ts";

type Severity = "must" | "warn" | "unverifiable";
type Outcome = { checked: number; failures: string[]; note?: string };
type Row = { id: string; group: string; name: string; severity: Severity; ok: boolean; checked: number; failures: string[]; note?: string };

const VERBOSE = process.argv.includes("--verbose");
const results: Row[] = [];

const SQL = await initSqlJs({
  locateFile: (f: string) => join(process.cwd(), "node_modules/sql.js/dist", f),
  useOldExtensionFunctions: false,
});
const db = new SQL.Database(readFileSync(DB_PATH));
const all = (sql: string): any[][] => {
  const r = db.exec(sql);
  return r.length ? r[0].values : [];
};
const one = (sql: string): any => all(sql)[0]?.[0];
const hasTable = (t: string) => one(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='${t}'`) > 0;
const cols = (t: string): string[] => (db.exec(`PRAGMA table_info("${t}")`)[0]?.values ?? []).map((v: any[]) => String(v[1]));

function check(id: string, group: string, name: string, severity: Severity, fn: () => Outcome): void {
  let out: Outcome;
  try {
    out = fn();
  } catch (e: any) {
    out = { checked: 0, failures: [`断言抛错：${e?.message ?? e}`] };
  }
  results.push({
    id, group, name, severity,
    ok: out.failures.length === 0,
    checked: out.checked,
    failures: out.failures,
    note: out.note,
  });
}

const cap = (arr: string[], n = 6) => (arr.length <= n ? arr : [...arr.slice(0, n), `… 另 ${arr.length - n} 条`]);

/** 规范化：去标点空白，用于回源子串匹配 */
const normText = (s: string) =>
  (s ?? "").replace(/[\s\u3000，。、；：""''（）《》〈〉·—…！？,.;:!?"'()\[\]<>-]/g, "");

// ---------------- 共享数据 ----------------
const P = all("SELECT code,name,name_simp,pinyin,meridian_id,point_index,bilateral,region,standard_clause,standard_page,catalog,aliases,pos_x,pos_y,pos_z,normal_x,normal_y,normal_z,reviewed,position_provenance FROM points").map((r) => ({
  code: String(r[0]), name: String(r[1]), nameSimp: r[2] == null ? null : String(r[2]), pinyin: r[3] == null ? null : String(r[3]),
  meridianId: String(r[4]), index: Number(r[5]), bilateral: Number(r[6]), region: r[7] == null ? null : String(r[7]),
  clause: r[8] == null ? null : String(r[8]), page: r[9] == null ? null : Number(r[9]), catalog: String(r[10]),
  aliases: r[11] == null ? null : String(r[11]), x: Number(r[12]), y: Number(r[13]), z: Number(r[14]),
  nx: Number(r[15]), ny: Number(r[16]), nz: Number(r[17]), reviewed: Number(r[18]), prov: r[19] == null ? null : String(r[19]),
}));
const byCode = new Map(P.map((p) => [p.code, p]));
const MERIDIANS = all("SELECT id,name,short_name,polarity,hour,branch,paired_id,next_id FROM meridians").map((r) => ({
  id: String(r[0]), name: String(r[1]), short: String(r[2]), polarity: r[3] == null ? null : String(r[3]),
  hour: r[4] == null ? null : Number(r[4]), branch: r[5] == null ? null : String(r[5]),
  paired: r[6] == null ? null : String(r[6]), next: r[7] == null ? null : String(r[7]),
}));

// 古籍全文缓存
const bookText = new Map<string, string>();
const bookParas = new Map<string, string[]>();
const bookSecs = new Map<string, Array<{ title: string; paragraphs: string[] }>>();
function loadSections(id: string): Array<{ title: string; paragraphs: string[] }> {
  if (bookSecs.has(id)) return bookSecs.get(id)!;
  const out: Array<{ title: string; paragraphs: string[] }> = [];
  const dir = join(DATA_DIR, "books", id);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f))) {
      const j = JSON.parse(readFileSync(join(dir, f), "utf-8"));
      for (const s of j.sections ?? []) out.push({ title: String(s.title ?? ""), paragraphs: (s.paragraphs ?? []).map(String) });
    }
  }
  bookSecs.set(id, out);
  return out;
}
function loadBook(id: string): string {
  if (bookText.has(id)) return bookText.get(id)!;
  let text = "";
  const dir = join(DATA_DIR, "books", id);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))) {
      const j = JSON.parse(readFileSync(join(dir, f), "utf-8"));
      for (const s of j.sections ?? []) text += String(s.title ?? "") + "\n" + (s.paragraphs ?? []).join("\n") + "\n";
    }
  }
  bookText.set(id, text);
  return text;
}
function loadParas(id: string): string[] {
  if (bookParas.has(id)) return bookParas.get(id)!;
  const out: string[] = [];
  const dir = join(DATA_DIR, "books", id);
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))) {
      const j = JSON.parse(readFileSync(join(dir, f), "utf-8"));
      for (const s of j.sections ?? []) for (const p of s.paragraphs ?? []) out.push(String(p));
    }
  }
  bookParas.set(id, out);
  return out;
}

// 独立第二源：Acu361（CC BY-SA 4.0），670 点 = 361 穴 × 左右
type Acu = { code: string; side: string; meridian: string; index: number; pinyin: string; nameZh: string; x: number; y: number; z: number };
let ACU: Acu[] = [];
{
  const p = join(PROJECT_ROOT, "ref", "Acu361", "data", "points.csv");
  if (existsSync(p)) {
    const text = readFileSync(p, "utf-8").replace(/^\uFEFF/, "");
    // 最小 CSV 解析：字段可能被双引号包裹并含逗号/换行，不能直接 split(",")
    const recs: string[][] = [];
    let field = "", rec: string[] = [], q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') q = false;
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { rec.push(field); field = ""; }
      else if (ch === "\n") { rec.push(field); recs.push(rec); rec = []; field = ""; }
      else if (ch !== "\r") field += ch;
    }
    if (field || rec.length) { rec.push(field); recs.push(rec); }
    const rows = recs.filter((r) => r.length > 3);
    const head = rows[0];
    const ix = (n: string) => head.indexOf(n);
    for (const c of rows.slice(1)) {
      ACU.push({
        code: c[ix("code")], side: c[ix("side")], meridian: c[ix("meridian")], index: Number(c[ix("index")]),
        pinyin: c[ix("name_pinyin")], nameZh: c[ix("name_zh")],
        x: Number(c[ix("x_mm")]), y: Number(c[ix("y_mm")]), z: Number(c[ix("z_mm")]),
      });
    }
  }
}
const acuByCode = new Map<string, Acu>();
for (const a of ACU) if (a.side === "L" || !acuByCode.has(a.code)) acuByCode.set(a.code, a);

// ============================================================
// A. 穴位主表
// ============================================================
check("A1", "穴位", "code 唯一 + 编码格式", "must", () => {
  const f: string[] = [];
  const seen = new Set<string>();
  for (const p of P) {
    if (seen.has(p.code)) f.push(`${p.code} 重复`);
    seen.add(p.code);
    const stdOk = new RegExp(`^${p.meridianId}\\d+\\+?$`).test(p.code) && p.catalog === "standard";
    const extraOk = /^(EX-[A-Z]+\d+|M-[A-Z]+\d+|N-[A-Z]+\d+|EXTRA-[A-Z]+)$/.test(p.code) && p.catalog === "extra";
    if (!stdOk && !extraOk) f.push(`${p.code} 格式/分类不符（catalog=${p.catalog}, 经=${p.meridianId}）`);
  }
  return { checked: P.length, failures: cap(f) };
});

check("A2", "穴位", "标准穴中文名与 Acu361 一致", "must", () => {
  if (!ACU.length) return { checked: 0, failures: [], note: "未找到 ref/Acu361，跳过" };
  const f: string[] = [];
  let n = 0;
  for (const p of P.filter((x) => x.catalog === "standard")) {
    const a = acuByCode.get(p.code);
    if (!a) continue;
    n++;
    if (pointNameKey(p.name) !== pointNameKey(a.nameZh)) f.push(`${p.code} 库=${p.name} 源=${a.nameZh}`);
  }
  const missing = P.filter((x) => x.catalog === "standard" && !x.code.endsWith("+") && !acuByCode.has(x.code)).map((x) => x.code);
  return { checked: n, failures: cap([...f, ...(missing.length ? [`标准穴不在 Acu361：${missing.join(",")}`] : [])]) };
});

check("A3", "穴位", "繁简一致（name ↔ name_simp）", "must", () => {
  const f: string[] = [];
  for (const p of P) {
    const s = p.nameSimp ?? toSimp(p.name);
    if (toSimp(p.name) !== s) f.push(`${p.code} ${p.name}→${toSimp(p.name)} 但 name_simp=${p.nameSimp}`);
  }
  return { checked: P.length, failures: cap(f) };
});

check("A4", "穴位", "拼音与 Acu361 一致", "warn", () => {
  if (!ACU.length) return { checked: 0, failures: [] };
  const nk = (s: string) => (s ?? "").toLowerCase().replace(/[^a-z]/g, "").replace(/ü/g, "v");
  const f: string[] = [];
  let n = 0;
  for (const p of P) {
    if (!p.pinyin) continue;
    const a = acuByCode.get(p.code);
    if (!a) continue;
    n++;
    if (nk(p.pinyin) !== nk(a.pinyin)) f.push(`${p.code} 库=${p.pinyin} 源=${a.pinyin}`);
  }
  return { checked: n, failures: cap(f) };
});

check("A5", "穴位", "归经穴数与序号连续/无撞号", "must", () => {
  const f: string[] = [];
  if (ACU.length) {
    const cnt = new Map<string, number>();
    for (const a of ACU) if (a.side === "L") cnt.set(a.meridian, (cnt.get(a.meridian) ?? 0) + 1);
    for (const m of MERIDIANS) {
      const ours = P.filter((p) => p.catalog === "standard" && p.meridianId === m.id).length;
      const src = cnt.get(m.id) ?? 0;
      if (src && ours !== src) f.push(`${m.id} 库=${ours} 源=${src}`);
    }
  }
  for (const m of MERIDIANS) {
    const list = P.filter((p) => p.catalog === "standard" && p.meridianId === m.id).sort((a, b) => a.index - b.index);
    const uniq = [...new Set(list.map((p) => p.index))].sort((a, b) => a - b);
    for (let i = 0; i < uniq.length; i++) if (uniq[i] !== i + 1) { f.push(`${m.id} 序号不连续：期望 ${i + 1} 实得 ${uniq[i]}`); break; }
    // 同序号允许，但必须「恰好一个主穴 + 其余为 + 副穴」（如 GV24 神庭 / GV24+ 印堂）
    const byIdx = new Map<number, string[]>();
    for (const p of list) byIdx.set(p.index, [...(byIdx.get(p.index) ?? []), p.code]);
    for (const [i, codes] of byIdx) {
      const main = codes.filter((c) => !c.endsWith("+"));
      if (main.length !== 1) f.push(`${m.id} 序号 ${i} 主穴 ${main.length} 个：${codes.join(",")}`);
    }
  }
  return { checked: MERIDIANS.length, failures: cap(f) };
});

check("A6", "穴位", "region 值域（9 区，无整句）", "must", () => {
  const rj = JSON.parse(readFileSync(join(DATA_DIR, "regions.json"), "utf-8"));
  const valid = new Set<string>((rj.regions ?? []).map((r: any) => String(r.id)));
  const f: string[] = [];
  for (const p of P) {
    if (!p.region) { f.push(`${p.code} region 空`); continue; }
    if (!valid.has(p.region)) f.push(`${p.code} region=${p.region.slice(0, 30)}`);
  }
  return { checked: P.length, failures: cap(f) };
});

check("A7", "穴位", "国标条款格式/唯一/与定位表一致", "must", () => {
  const f: string[] = [];
  const seen = new Map<string, string>();
  for (const p of P) {
    if (!p.clause) continue;
    // 经穴走 GB/T 12346（5.x.y），奇穴走 GB/T 40997（7.x.y）
    const re = p.catalog === "extra" ? /^7\.\d+(\.\d+)*$/ : /^5\.\d+(\.\d+)*$/;
    if (!re.test(p.clause)) f.push(`${p.code}（${p.catalog}）条款格式 ${p.clause}`);
    const prev = seen.get(p.clause);
    if (prev) f.push(`条款 ${p.clause} 重复：${prev}/${p.code}`);
    seen.set(p.clause, p.code);
  }
  const mismatch = all(`SELECT f.point_code,f.clause,p.standard_clause,f.pdf_page,p.standard_page FROM location_facts f JOIN points p ON p.code=f.point_code WHERE IFNULL(f.clause,'')<>IFNULL(p.standard_clause,'') OR IFNULL(f.pdf_page,0)<>IFNULL(p.standard_page,0)`);
  for (const r of mismatch) f.push(`${r[0]} 定位表(${r[1]}/${r[3]}) ≠ 主表(${r[2]}/${r[4]})`);
  return { checked: P.length, failures: cap(f) };
});

check("A8", "穴位", "坐标区间 + 法线单位化 + 正中穴贴中线", "must", () => {
  const f: string[] = [];
  for (const p of P) {
    if (![p.x, p.y, p.z].every(Number.isFinite)) { f.push(`${p.code} 坐标非数`); continue; }
    if (p.x < -0.001 || p.x > 0.45 || p.y < 0 || p.y > 1.9 || p.z < -0.35 || p.z > 0.35) f.push(`${p.code} 越界 (${p.x},${p.y},${p.z})`);
    const len = Math.hypot(p.nx, p.ny, p.nz);
    if (!(len > 0.9 && len < 1.1)) f.push(`${p.code} 法线模长 ${len.toFixed(3)}`);
    if (p.meridianId === "GV" || p.meridianId === "CV") {
      if (Math.abs(p.x) > 0.012) f.push(`${p.code} 任督穴偏离中线 x=${p.x}`);
    }
  }
  return { checked: P.length, failures: cap(f) };
});

check("A9", "穴位", "坐标与 Acu361 同向（跨模型相对位置）", "warn", () => {
  if (!ACU.length) return { checked: 0, failures: [] };
  const pairs: Array<[number, number]> = [];
  const scale = 1.758 / 1.7095;
  for (const p of P) {
    const a = acuByCode.get(p.code);
    if (a && a.side === "L") pairs.push([p.y, (a.y / 1000) * scale]);
  }
  const n = pairs.length;
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
  const my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  const r = sxy / Math.sqrt(sxx * syy);
  const f: string[] = [];
  for (const p of P) {
    const a = acuByCode.get(p.code);
    if (!a || a.side !== "L") continue;
    const d = Math.abs(p.y - (a.y / 1000) * scale);
    if (d > 0.09) f.push(`${p.code} 高度差 ${(d * 100).toFixed(1)}cm（库 ${p.y.toFixed(3)} / 源 ${((a.y / 1000) * scale).toFixed(3)}）`);
  }
  if (!(r > 0.9)) f.unshift(`高度相关性 r=${r.toFixed(3)} < 0.9`);
  return { checked: n, failures: cap(f), note: `r=${r.toFixed(3)}，仅验证同向，不验证精度` };
});

check("A10", "穴位", "别名 JSON 合法/去重/非空", "must", () => {
  const f: string[] = [];
  let n = 0;
  for (const p of P) {
    if (!p.aliases) continue;
    let list: string[] = [];
    try { list = JSON.parse(p.aliases); } catch { f.push(`${p.code} aliases 非 JSON`); continue; }
    if (!Array.isArray(list)) { f.push(`${p.code} aliases 非数组`); continue; }
    const seen = new Set<string>();
    for (const a of list) {
      n++;
      if (!String(a).trim()) f.push(`${p.code} 空别名`);
      const k = pointNameKey(String(a));
      if (seen.has(k)) f.push(`${p.code} 别名重复「${a}」`);
      seen.add(k);
      if (k === pointNameKey(p.name)) f.push(`${p.code} 别名与正名相同「${a}」`);
    }
  }
  return { checked: n, failures: cap(f) };
});

check("A10b", "穴位", "别名可回源《甲乙经》且不与他人正名冲突", "warn", () => {
  const f: string[] = [];
  const normJiaji = normText(toSimp(loadBook("zhenjiu_jiaji")));
  const names = new Map<string, string>();
  for (const p of P) names.set(pointNameKey(p.name), p.code);
  let n = 0;
  for (const p of P) {
    if (!p.aliases) continue;
    let list: string[] = [];
    try { list = JSON.parse(p.aliases); } catch { continue; }
    for (const a of list) {
      n++;
      const k = pointNameKey(String(a));
      const owner = names.get(k);
      if (owner && owner !== p.code) f.push(`${p.code} 别名「${a}」= 他穴正名（${owner}），检索会歧义`);
      if (!normJiaji.includes(normText(toSimp(String(a))))) f.push(`${p.code} 别名「${a}」未在《甲乙经》逐字命中（疑异体/后世俗称，需补出处）`);
    }
  }
  return { checked: n, failures: cap(f) };
});

check("A11", "穴位", "catalog 与条款来源自洽", "must", () => {
  const f: string[] = [];
  for (const p of P) {
    if (p.catalog === "standard" && !p.clause) f.push(`${p.code} standard 但无国标条款（5.x）`);
    // 奇穴可有 GB/T 40997 的 7.x 条款，也可无（非国标奇穴）
    if (p.catalog === "extra" && p.clause && !/^7\./.test(p.clause)) f.push(`${p.code} extra 条款 ${p.clause} 不属 GB/T 40997（7.x）`);
  }
  const bad = all("SELECT COUNT(*) FROM points WHERE catalog NOT IN ('standard','extra')")[0][0];
  if (bad) f.push(`${bad} 行 catalog 非法`);
  return { checked: P.length, failures: cap(f) };
});

check("A12", "穴位", "坐标审校状态（reviewed）", "unverifiable", () => {
  const n = one("SELECT COUNT(*) FROM points WHERE reviewed=1");
  return {
    checked: P.length, failures: [],
    note: `reviewed=1 的穴位 ${n}/${P.length}；${P.filter((p) => /未经.*审核|未专业/.test(p.prov ?? "")).length} 穴来历写明「未经专业审核」→ 坐标精度不可宣称`,
  };
});

// ============================================================
// B. 定位
// ============================================================
check("B1", "定位", "location_facts 外键与部位值域", "must", () => {
  const f: string[] = [];
  // 注：location_facts.region 是国标「定位部位」（前胸部/臂前外侧…），不是 9 区归一 id，
  // 故只断言形态（2–10 字、无句读数字），不套 regions.json 的 9 区。
  const rows = all("SELECT point_code,region,clause,pdf_page FROM location_facts");
  for (const [code, region] of rows) {
    if (!byCode.has(String(code))) f.push(`${code} 不在 points`);
    const r = String(region ?? "").trim();
    if (!r) f.push(`${code} region 空`);
    else if (r.length < 2 || r.length > 10 || /[，。、；：,.;:]/.test(r)) f.push(`${code} region 形态异常「${r.slice(0, 20)}」`);
  }
  const nNotStd = one("SELECT COUNT(*) FROM location_facts f JOIN points p ON p.code=f.point_code WHERE p.catalog<>'standard'");
  if (nNotStd) f.push(`${nNotStd} 条定位挂在非标准穴上`);
  return { checked: rows.length, failures: cap(f) };
});

check("B2", "定位", "location_relations 枚举与区间", "must", () => {
  const f: string[] = [];
  const KINDS = new Set(["level", "anatomical", "distance", "axis", "intercostal", "line"]);
  const DIRS = new Set(["上", "下", "侧上方", "侧后方", "内下", "前", "后", "外侧", "内侧", "旁开", "直上", "直下", "内", "外"]);
  const rows = all("SELECT id,point_code,kind,direction,cun,reference,detail,line_names,line_points,space,approximate FROM location_relations");
  for (const [id, code, kind, dir, cun, ref, detail, lines, linePts, space, approx] of rows) {
    if (!byCode.has(String(code))) f.push(`#${id} ${code} 不在 points`);
    if (!KINDS.has(String(kind))) f.push(`#${id} kind=${kind}`);
    if (dir != null && !DIRS.has(String(dir))) f.push(`#${id} direction=${dir}`);
    if (cun != null && !(Number(cun) > 0 && Number(cun) <= 12)) f.push(`#${id} cun=${cun}`);
    if (cun != null && (dir == null || String(dir) === "")) f.push(`#${id} 有寸数无方向`);
    if (!String(ref ?? "").trim() && !String(detail ?? "").trim() && !String(lines ?? "").trim() && space == null) {
      f.push(`#${id} ${code} 无任何参照内容（kind=${kind}）`);
    }
    // line 型关系必须给出线名或线上穴位，否则这条记录不可解释
    if (String(kind) === "line" && !String(lines ?? "").trim() && !String(linePts ?? "").trim()) {
      f.push(`#${id} ${code} line 型缺 line_names/line_points`);
    }
    if (approx != null && ![0, 1].includes(Number(approx))) f.push(`#${id} approximate=${approx}`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("B4", "定位", "posture_note/定位关系 → 取穴步骤逐条回源", "must", () => {
  const srcPath = join(PROJECT_ROOT, "docs/source/meridian-atlas/lib/standard-location-facts.json");
  if (!existsSync(srcPath)) return { checked: 0, failures: ["源文件 standard-location-facts.json 不存在"] };
  const src = JSON.parse(readFileSync(srcPath, "utf-8")) as { points: Record<string, any> };
  const f: string[] = [];

  const facts = all("SELECT point_code,clause,pdf_page,posture_note FROM location_facts");
  const factMap = new Map(facts.map((r) => [String(r[0]), {
    clause: r[1] == null ? null : String(r[1]),
    pdfPage: r[2] == null ? null : Number(r[2]),
    postureNote: r[3] == null ? null : String(r[3]),
  }]));
  const relRows = all("SELECT point_code,ordinal,kind,reference,direction,cun,approximate,line_names,line_points,space,detail FROM location_relations ORDER BY point_code, ordinal");
  const relMap = new Map<string, any[]>();
  for (const r of relRows) {
    const list = relMap.get(String(r[0])) ?? [];
    list.push({
      kind: String(r[2]), reference: r[3], direction: r[4], cun: r[5],
      approximate: Number(r[6] ?? 0), line_names: r[7], line_points: r[8],
      space: r[9], detail: r[10],
    });
    relMap.set(String(r[0]), list);
  }

  let sourcePosture = 0, dbPosture = 0;
  for (const [code, s] of Object.entries(src.points)) {
    if (s.postureNote) sourcePosture++;
    const dbFact = factMap.get(code);
    if (!dbFact) { f.push(`${code} 源有定位、DB 无`); continue; }
    if (dbFact.postureNote) dbPosture++;
    if ((s.postureNote ?? null) !== dbFact.postureNote) {
      f.push(`${code} posture_note 与源不一致`);
    }
    if (String(s.clause ?? "") !== String(dbFact.clause ?? "")) f.push(`${code} clause 与源不一致`);
    if (Number(s.pdfPage ?? 0) !== Number(dbFact.pdfPage ?? 0)) f.push(`${code} pdfPage 与源不一致`);

    const dbRels = relMap.get(code) ?? [];
    if (dbRels.length !== s.relations.length) {
      f.push(`${code} 关系 ${dbRels.length} 条 ≠ 源 ${s.relations.length} 条`);
    }
    s.relations.forEach((r: any, i: number) => {
      const d = dbRels[i];
      if (!d) return;
      const same = (a: any, b: any) => String(a ?? "") === String(b ?? "");
      if (!same(r.kind, d.kind)) f.push(`${code} #${i} kind 与源不一致`);
      if (!same(r.reference, d.reference)) f.push(`${code} #${i} reference 与源不一致`);
      if (!same(r.direction, d.direction)) f.push(`${code} #${i} direction 与源不一致`);
      if (Number(r.cun ?? 0) !== Number(d.cun ?? 0)) f.push(`${code} #${i} cun 与源不一致`);
      if (Number(r.space ?? 0) !== Number(d.space ?? 0)) f.push(`${code} #${i} space 与源不一致`);
      if (!same(r.detail, d.detail)) f.push(`${code} #${i} detail 与源不一致`);
      const srcNames = r.names ?? r.line_names ?? [];
      const srcPoints = r.pointIds ?? r.line_points ?? [];
      const dbNames = d.line_names ? JSON.parse(d.line_names) : [];
      const dbPoints = d.line_points ? JSON.parse(d.line_points) : [];
      if (JSON.stringify(srcNames) !== JSON.stringify(dbNames)) f.push(`${code} #${i} line_names 与源不一致`);
      if (JSON.stringify(srcPoints) !== JSON.stringify(dbPoints)) f.push(`${code} #${i} line_points 与源不一致`);
      if (!relationStepText(d).trim()) f.push(`${code} #${i} 关系无法生成步骤文本（kind=${d.kind}）`);
    });

    const steps = buildLocationSteps(dbFact, dbRels);
    const expected = (dbFact.postureNote ? 1 : 0) + dbRels.length;
    if (steps.length !== expected) f.push(`${code} 步骤 ${steps.length} 条 ≠ 体位+关系 ${expected} 条`);
    if (steps.some((st) => !st.text.trim())) f.push(`${code} 存在空步骤`);
  }
  if (sourcePosture !== 50) f.push(`源体位注记 ${sourcePosture} 条 ≠ 预期 50`);
  if (dbPosture !== sourcePosture) f.push(`DB 体位注记 ${dbPosture} 条 ≠ 源 ${sourcePosture} 条`);
  if (factMap.size !== Object.keys(src.points).length) f.push(`DB 定位 ${factMap.size} 条 ≠ 源 ${Object.keys(src.points).length} 条`);
  if (relRows.length !== Object.values(src.points).reduce((n, p: any) => n + p.relations.length, 0)) {
    f.push(`DB 关系 ${relRows.length} 条 ≠ 源关系总数`);
  }
  return { checked: relRows.length + facts.length, failures: cap(f), note: `${sourcePosture} 条体位注记 / ${relRows.length} 条定位关系全部可生成步骤` };
});

check("B3", "定位", "regions.json 与 points.region 双向一致", "must", () => {
  const rj = JSON.parse(readFileSync(join(DATA_DIR, "regions.json"), "utf-8"));
  const f: string[] = [];
  const map = rj.byPoint ?? {};
  const keys = Object.keys(map);
  if (keys.length !== P.length) f.push(`映射 ${keys.length} 条 ≠ 穴位 ${P.length}`);
  for (const p of P) {
    if (!map[p.code]) f.push(`${p.code} 无区域映射`);
    else if (map[p.code] !== p.region) f.push(`${p.code} 映射=${map[p.code]} 表内=${p.region}`);
  }
  for (const k of keys) if (!byCode.has(k)) f.push(`映射含未知穴 ${k}`);
  return { checked: P.length, failures: cap(f) };
});

// ============================================================
// C. 穴类
// ============================================================
check("C1", "穴类", "(穴,类) 唯一 + 值域", "must", () => {
  const rows = all("SELECT point_code,category,sub_category FROM point_categories");
  const f: string[] = [];
  const seen = new Set<string>();
  const VALID = new Set(["井", "荥", "输", "经", "合", "原", "络", "郄", "募", "俞", "八会", "八脉交会", "下合", "交会"]);
  for (const [code, cat, sub] of rows) {
    if (!byCode.has(String(code))) f.push(`${code} 不在 points`);
    if (!VALID.has(String(cat))) f.push(`${code} category=${cat}`);
    const k = `${code}|${cat}`;
    if (seen.has(k)) f.push(`${k} 重复`);
    seen.add(k);
    if (sub != null && String(sub).trim() && sub === cat) f.push(`${code} sub_category 与 category 相同`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("C2", "穴类", "十二经五输穴完备且序号递增", "must", () => {
  const f: string[] = [];
  const order = ["井", "荥", "输", "经", "合"];
  let n = 0;
  for (const m of MERIDIANS.filter((x) => x.id !== "CV" && x.id !== "GV")) {
    const rows = all(`SELECT c.category,p.point_index FROM point_categories c JOIN points p ON p.code=c.point_code WHERE p.meridian_id='${m.id}' AND c.category IN ('井','荥','输','经','合')`);
    n += rows.length;
    const got = rows.map((r) => String(r[0]));
    for (const o of order) {
      const cnt = got.filter((g) => g === o).length;
      if (cnt !== 1) f.push(`${m.id} ${o} 穴 ${cnt} 个（应 1）`);
    }
    // 井在指/趾端、合在肘/膝。经内序号沿「经络走向」递增：
    //   手三阴（胸→手）、足三阳（头→足）→ 序号越大越靠肢端，故 井>荥>输>经>合
    //   手三阳（手→头）、足三阴（足→腹）→ 序号越小越靠肢端，故 井<荥<输<经<合
    const distalBig = m.polarity === "手三阴" || m.polarity === "足三阳";
    const idx = rows.map((r) => [String(r[0]), Number(r[1])] as [string, number]);
    for (let i = 1; i < order.length; i++) {
      const a = idx.find((x) => x[0] === order[i - 1]);
      const b = idx.find((x) => x[0] === order[i]);
      if (!a || !b) continue;
      const ok = distalBig ? a[1] > b[1] : a[1] < b[1];
      if (!ok) f.push(`${m.id}(${m.polarity}) ${order[i - 1]}(${a[1]}) / ${order[i]}(${b[1]}) 与走向不符`);
    }
  }
  return { checked: n, failures: cap(f) };
});

check("C3", "穴类", "络穴与 luo_vessels 一致", "must", () => {
  const luo = all("SELECT point_code,name FROM luo_vessels");
  const cat = new Set(all("SELECT point_code FROM point_categories WHERE category='络'").map((r) => String(r[0])));
  const f: string[] = [];
  for (const [code, name] of luo) {
    const c = String(code);
    if (!byCode.has(c)) f.push(`${name} 络穴 ${c} 不在 points`);
    else if (!cat.has(c)) f.push(`${name} ${c} 未标「络」`);
  }
  return { checked: luo.length, failures: cap(f) };
});

// ============================================================
// D. 主治
// ============================================================
check("D1", "主治", "覆盖 361 标准穴 + source_id 对齐", "must", () => {
  const rows = all("SELECT point_code,source_id,indications,page FROM point_indications_modern");
  const f: string[] = [];
  const have = new Set(rows.map((r) => String(r[0])));
  for (const p of P.filter((x) => x.catalog === "standard" && !x.code.endsWith("+"))) if (!have.has(p.code)) f.push(`${p.code} 无现代主治`);
  // WHO 2008 对任督用 Ren/Du 罗马名，库内用 CV/GV，属同一事实的两种写法
  const canon = (s: string) => String(s ?? "").replace(/\s/g, "").replace(/^Du(?=\d)/, "GV").replace(/^Ren(?=\d)/i, "CV").replace(/^RN(?=\d)/, "CV");
  for (const [code, sid] of rows) {
    if (canon(String(sid)) !== canon(String(code))) f.push(`${code} source_id=${sid}（应为 ${code.replace(/^([A-Z]+)(\d+\+?)$/, "$1 $2")}）`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("D2", "主治", "主治跨穴整串雷同（源关键词重合）", "warn", () => {
  const rows = all("SELECT indications,GROUP_CONCAT(point_code) FROM point_indications_modern GROUP BY indications HAVING COUNT(*)>1");
  const f = rows.map(([ind, codes]) => `${String(codes).split(",").join("/")} 共用「${String(ind).slice(0, 24)}」`);
  const len = all("SELECT MIN(LENGTH(indications)),MAX(LENGTH(indications)),AVG(LENGTH(indications)) FROM point_indications_modern")[0];
  return { checked: one("SELECT COUNT(*) FROM point_indications_modern"), failures: cap(f), note: `长度 ${len[0]}–${len[1]}，均 ${Number(len[2]).toFixed(1)} 字；关键词级二手摘录，非原文翻译，共用组不宣称穴位特异` };
});

check("D3", "主治", "主治不得混入定位/禁针说明", "warn", () => {
  const rows = all("SELECT point_code,indications FROM point_indications_modern");
  const BAD = /(用作定位|禁针|禁灸|定位标志|不作为操作穴|体表标志)/;
  const f = rows.filter((r) => BAD.test(String(r[1]))).map((r) => `${r[0]}：${String(r[1]).slice(0, 40)}`);
  return { checked: rows.length, failures: cap(f) };
});

// ============================================================
// E. 古籍
// ============================================================
check("E1", "古籍", "条文 excerpt 逐条回源", "must", () => {
  const rows = all("SELECT point_code,book_id,volume,chapter,excerpt FROM point_classics");
  const f: string[] = [];
  for (const [code, bid, vol, ch, ex] of rows) {
    const e = normText(String(ex ?? ""));
    if (!e) { f.push(`${code} ${bid} 空摘录`); continue; }
    if (!normText(loadBook(String(bid))).includes(e)) f.push(`${code} ${bid} ${vol} 未命中：${String(ex).slice(0, 30)}`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("E2", "古籍", "book/volume/chapter 均存在于书目", "must", () => {
  const man = JSON.parse(readFileSync(join(DATA_DIR, "books", "manifest.json"), "utf-8"));
  const books = new Map<string, any>(man.books.map((b: any) => [b.id, b]));
  const f: string[] = [];
  const rows = all("SELECT DISTINCT book_id,volume,chapter FROM point_classics");
  for (const [bid, vol, ch] of rows) {
    const b = books.get(String(bid));
    if (!b) { f.push(`未知书 ${bid}`); continue; }
    const titles = b.volumes.map((v: any) => v.title);
    if (!titles.includes(String(vol))) f.push(`${bid} 无卷 ${vol}`);
    if (String(ch ?? "").trim()) {
      const idx = Number(String(vol).replace(/\D/g, ""));
      const j = join(DATA_DIR, "books", String(bid), `v${idx}.json`);
      if (existsSync(j)) {
        const sec = JSON.parse(readFileSync(j, "utf-8")).sections.map((s: any) => String(s.title));
        if (!sec.some((t: string) => t.includes(String(ch)) || String(ch).includes(t))) f.push(`${bid} ${vol} 无篇「${ch}」`);
      }
    }
  }
  return { checked: rows.length, failures: cap(f) };
});

check("E3", "古籍", "(穴,书,摘录) 唯一", "must", () => {
  const rows = all("SELECT point_code,book_id,excerpt,COUNT(*) FROM point_classics GROUP BY point_code,book_id,excerpt HAVING COUNT(*)>1");
  return { checked: one("SELECT COUNT(*) FROM point_classics"), failures: cap(rows.map((r) => `${r[0]}/${r[1]} 重复 ${r[3]} 次：${String(r[2]).slice(0, 24)}`)) };
});

check("E4", "古籍", "摘录有效性（≥8 字且非纯穴名索引）", "warn", () => {
  const rows = all("SELECT point_code,book_id,excerpt FROM point_classics");
  const f: string[] = [];
  const byBook = new Map<string, number>();
  for (const [code, bid, ex] of rows) {
    const t = String(ex ?? "");
    const nameIdx = /^[^，。]{2,6}[一二三四五六七八九十]+穴。?$/.test(t.trim());
    if (normText(t).length < 8 || nameIdx) {
      f.push(`${code}/${bid}：${t.slice(0, 24)}`);
      byBook.set(String(bid), (byBook.get(String(bid)) ?? 0) + 1);
    }
  }
  return { checked: rows.length, failures: cap(f), note: [...byBook].map(([k, v]) => `${k} ${v}`).join(" / ") + "（穴名索引型，非主治条文）" };
});

check("E5", "古籍", "刺灸 needle/moxa 格式与回源", "must", () => {
  const rows = all("SELECT point_code,needle,moxa,excerpt FROM point_technique");
  const f: string[] = [];
  for (const [code, needle, moxa, ex] of rows) {
    for (const [k, v] of [["needle", needle], ["moxa", moxa]] as const) {
      if (v == null || !String(v).trim()) continue;
      if (!/刺|灸|禁/.test(String(v))) f.push(`${code} ${k}=${v}`);
    }
    if (!normText(loadBook("zhenjiu_jiaji")).includes(normText(String(ex ?? "")))) f.push(`${code} 摘录未回源`);
  }
  const noNeedleNoMoxa = rows.filter((r) => !String(r[1] ?? "").trim() && !String(r[2] ?? "").trim());
  if (noNeedleNoMoxa.length) f.push(`${noNeedleNoMoxa.length} 条刺灸皆空`);
  return { checked: rows.length, failures: cap(f) };
});

check("E6", "古籍", "标题残缺条目已登记 gaps", "must", () => {
  const gaps = JSON.parse(readFileSync(join(DATA_DIR, "known-source-gaps.json"), "utf-8")).entries as any[];
  const reg = new Set(gaps.map((g) => `${g.pointCode}|${g.bookId}|${g.volume}`));
  const f: string[] = [];
  let need = 0;
  const rows = all("SELECT c.point_code,c.book_id,c.volume,p.name FROM point_classics c JOIN points p ON p.code=c.point_code");
  for (const [code, bid, vol, name] of rows) {
    // 摘录里既无穴名也无简称 → 归属靠人工核对，必须在 gaps 登记
    if (!normText(toSimp(loadBook(String(bid)))).includes(normText(pointNameKey(String(name))))) {
      // 全书不含该穴名（如「上/次/中/下」等残缺标题）时才要求登记
      need++;
      if (!reg.has(`${code}|${bid}|${vol}`)) f.push(`${code} ${bid} ${vol} 全书无穴名且未登记`);
    }
  }
  return { checked: need, failures: cap(f), note: `gaps 已登记 ${gaps.length} 条` };
});

// ============================================================
// F. 经络
// ============================================================
check("F1", "经络", "14 经主键/时辰/地支", "must", () => {
  const f: string[] = [];
  if (MERIDIANS.length !== 14) f.push(`经络 ${MERIDIANS.length} 条（应 14）`);
  const hours = new Map<number, string>();
  const branches = new Map<string, string>();
  for (const m of MERIDIANS) {
    if (m.id === "CV" || m.id === "GV") {
      if (m.hour != null || m.branch != null) f.push(`${m.id} 不应有时辰/地支`);
      continue;
    }
    if (m.hour == null || m.hour % 2 !== 1) f.push(`${m.id} hour=${m.hour}`);
    const h = hours.get(m.hour!);
    if (h) f.push(`时辰 ${m.hour} 重复：${h}/${m.id}`);
    hours.set(m.hour!, m.id);
    const b = branches.get(String(m.branch));
    if (b) f.push(`地支 ${m.branch} 重复：${b}/${m.id}`);
    branches.set(String(m.branch), m.id);
  }
  return { checked: MERIDIANS.length, failures: cap(f) };
});

check("F2", "经络", "表里配对互为反向", "must", () => {
  const map = new Map(MERIDIANS.map((m) => [m.id, m]));
  const f: string[] = [];
  for (const m of MERIDIANS) {
    // 任督二脉不参与十二经表里配对
    if ((m.id === "CV" || m.id === "GV") && !m.paired) continue;
    if (!m.paired) { f.push(`${m.id} 无表里配对`); continue; }
    const o = map.get(m.paired);
    if (!o) f.push(`${m.id} 配对 ${m.paired} 不存在`);
    else if (o.paired !== m.id) f.push(`${m.id}→${m.paired} 但反向为 ${o.paired}`);
    if (o && o.id === m.id) f.push(`${m.id} 自己配自己`);
  }
  return { checked: MERIDIANS.length, failures: cap(f) };
});

check("F3", "经络", "流注环 12 步闭合且随时辰升序", "must", () => {
  const map = new Map(MERIDIANS.map((m) => [m.id, m]));
  const f: string[] = [];
  const start = MERIDIANS.find((m) => m.id === "LU");
  if (!start) return { checked: 0, failures: ["找不到起点 LU"] };
  const seq: string[] = [];
  let cur = start;
  for (let i = 0; i < 12; i++) {
    seq.push(cur.id);
    const nx = cur.next ? map.get(cur.next) : undefined;
    if (!nx) { f.push(`${cur.id} next=${cur.next} 断裂`); break; }
    cur = nx;
  }
  if (seq.length === 12 && seq[0] !== cur.id) f.push(`12 步未闭合：结束于 ${cur.id}`);
  if (new Set(seq).size !== 12) f.push(`环内重复：${seq.join("→")}`);
  // 十二时辰流注每经间隔 2 小时（跨午夜取模），不能简单比大小
  const hours = seq.map((id) => map.get(id)!.hour ?? 99);
  for (let i = 1; i < hours.length; i++) {
    const d = (hours[i] - hours[i - 1] + 24) % 24;
    if (d !== 2) { f.push(`流注间隔异常：${seq[i - 1]}(${hours[i - 1]})→${seq[i]}(${hours[i]})，差 ${d} 小时`); break; }
  }
  return { checked: 12, failures: cap(f), note: seq.join("→") };
});

check("F4", "经络", "经脉病候 text 回源灵枢集注", "must", () => {
  const rows = all("SELECT meridian_id,book,chapter,text FROM meridian_channel");
  const f: string[] = [];
  for (const [mid, book, ch, text] of rows) {
    if (!byCode.has(`${mid}1`)) f.push(`${mid} 无对应穴位编码`);
    const bid = String(book).includes("集注") ? "lingshu_jizhu" : "lingshu";
    if (!normText(loadBook(bid)).includes(normText(String(text ?? "")))) f.push(`${mid} 病候未在 ${bid} 命中`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("F5", "经络", "循行段落 para_start/end 可切出 text", "must", () => {
  const rows = all("SELECT id,meridian_id,book_id,volume,para_start,para_end,text FROM meridian_sections");
  const f: string[] = [];
  for (const [id, mid, bid, vol, ps, pe, text] of rows) {
    // para_start/end 是「该篇内」的段落序号，必须先按 chapter 定位到那一篇
    const secs = loadSections(String(bid));
    const ch = String(one(`SELECT chapter FROM meridian_sections WHERE id=${Number(id)}`) ?? "");
    const sec = secs.find((s) => s.title.includes(ch) || ch.includes(s.title));
    const paras = sec ? sec.paragraphs : loadParas(String(bid));
    if (ps == null || pe == null) { f.push(`#${id} ${mid} 无段落定位`); continue; }
    const slice = normText(paras.slice(Number(ps) - 1, Number(pe)).join(""));
    if (!slice.includes(normText(String(text ?? "")))) f.push(`#${id} ${mid} 篇「${sec?.title ?? ch}」段落 ${ps}-${pe} 切不出 text`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("F6", "经络", "八脉交会 8 组配对正确", "must", () => {
  const rows = all("SELECT point_code,vessel_id,pair_point_code FROM vessel_confluent");
  const f: string[] = [];
  const want: Array<[string, string]> = [["SP4", "PC6"], ["TE5", "GB41"], ["SI3", "BL62"], ["LU7", "KI6"]];
  const got = new Set(rows.map((r) => [String(r[0]), String(r[2])].sort().join("+")));
  if (rows.length !== 8) f.push(`共 ${rows.length} 条（应 8）`);
  for (const [a, b] of want) if (!got.has([a, b].sort().join("+"))) f.push(`缺配对 ${a}-${b}`);
  for (const [c, v, pc] of rows) {
    if (!byCode.has(String(c)) || !byCode.has(String(pc))) f.push(`${c}/${pc} 编码不存在`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("F7", "经络", "奇经 members 穴属该经/交会 + 计数自述一致", "must", () => {
  const rows = all("SELECT vessel_id,point_code,ordinal FROM vessel_members");
  const f: string[] = [];
  const cnt = new Map<string, number>();
  for (const [v, code, ord] of rows) {
    if (!byCode.has(String(code))) f.push(`${v} ${code} 不存在`);
    cnt.set(String(v), (cnt.get(String(v)) ?? 0) + 1);
    if (ord == null) f.push(`${v} ${code} 无 ordinal`);
  }
  const notes = all("SELECT id,name,note FROM vessels");
  for (const [id, name, note] of notes) {
    const noteS = String(note ?? "");
    const m = /共\s*(\d+)\s*个穴名/.exec(noteS) ?? /凡\s*([一二三四五六七八九十]+)\s*穴/.exec(noteS);
    if (m) {
      const cn: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16 };
      const want = /^\d+$/.test(m[1]) ? Number(m[1]) : cn[m[1]];
      const got = cnt.get(String(id)) ?? 0;
      // 原文「左右各N」时，按单侧穴名计只有 N 个（库里不重复造左右编号）
      const half = /左右|不重复/.test(noteS) ? want / 2 : want;
      if (want && got !== want && got !== half) f.push(`${name} 自述 ${want} 实有 ${got}`);
    }
  }
  return { checked: rows.length, failures: cap(f) };
});

// ============================================================
// G. 配伍与指南
// ============================================================
check("G1", "配伍", "combinations 主键/来源/原文命中", "must", () => {
  const rows = all("SELECT id,name,disease,source,source_name FROM combinations");
  const f: string[] = [];
  const seen = new Set<string>();
  const v9 = normText(toSimp(loadBook("zhenjiu_dajeng")));
  for (const [id, name, disease, src, srcName] of rows) {
    if (seen.has(String(id))) f.push(`${id} 重复`);
    seen.add(String(id));
    if (!String(src ?? "").trim()) f.push(`${id} 无 source`);
    if (!String(srcName ?? "").trim()) f.push(`${id} 无 source_name`);
    if (String(srcName).includes("治症總要")) {
      if (!v9.includes(normText(toSimp(String(name))))) f.push(`${id} 方名「${name}」未在《大成》命中`);
    }
  }
  return { checked: rows.length, failures: cap(f) };
});

check("G2", "配伍", "combination_points 外键/唯一/角色", "must", () => {
  const rows = all("SELECT combination_id,point_code,role FROM combination_points");
  const f: string[] = [];
  const seen = new Set<string>();
  const VALID = new Set(["core", "main", "addition", "repeat", "classical", "adjunct"]);
  for (const [cid, code, role] of rows) {
    if (!byCode.has(String(code))) f.push(`${cid} ${code} 不存在`);
    if (!VALID.has(String(role))) f.push(`${cid} role=${role}`);
    const k = `${cid}|${code}`;
    if (seen.has(k)) f.push(`${k} 重复`);
    seen.add(k);
  }
  const orphan = all("SELECT c.id FROM combinations c WHERE NOT EXISTS(SELECT 1 FROM combination_points p WHERE p.combination_id=c.id)");
  if (orphan.length) f.push(`${orphan.length} 个方案无穴位`);
  return { checked: rows.length, failures: cap(f) };
});

// 读 Acu-EBG 源表（前向填充，复现迁移口径）
let XLSX: string[][] | null = null;
{
  const p = join(PROJECT_ROOT, "ref", "Acu-EBG-dataset", "Acu-EBG dataset.xlsx");
  if (existsSync(p)) {
    const rows = readXlsx(readFileSync(p)).rows;
    XLSX = rows[0]?.[0] === "指南名称" ? rows.slice(1) : rows;
    const FILL = [0, 1, 2, 3, 6, 7, 10, 11];
    for (let i = 1; i < XLSX.length; i++) for (const c of FILL) if (!(XLSX[i][c] ?? "").trim()) XLSX[i][c] = XLSX[i - 1][c] ?? "";
  }
}

check("G3", "指南", "临床指南逐行逐字段与源表一致", "must", () => {
  if (!XLSX) return { checked: 0, failures: [], note: "未找到源 xlsx，跳过" };
  const rows = all("SELECT source_row,guideline_name,disease_modern,disease_tcm,population,intervention,points_raw,manipulation,course,precautions,outcome_measures,recommendation,evidence_note FROM clinical_guidelines");
  const f: string[] = [];
  const MAP: Array<[number, number]> = [[1, 0], [2, 1], [3, 2], [4, 6], [5, 7], [6, 8], [7, 10], [8, 11], [9, 12], [10, 13], [11, 14], [12, 15]];
  const nz = (s: unknown) => String(s ?? "").replace(/\s+/g, "").replace(/[，,。、；;：:（）()]/g, "");
  for (const r of rows) {
    const src = XLSX[Number(r[0]) - 1];
    if (!src) { f.push(`source_row=${r[0]} 超出源表`); continue; }
    for (const [dbI, srcI] of MAP) {
      if (nz(r[dbI]) !== nz(src[srcI])) f.push(`行 ${r[0]} 字段#${dbI} 库「${String(r[dbI]).slice(0, 18)}」≠ 源「${String(src[srcI]).slice(0, 18)}」`);
    }
  }
  return { checked: rows.length, failures: cap(f) };
});

check("G4", "指南", "列语义：symptoms_signs 与源表「症状及体征」一致", "must", () => {
  if (!XLSX) return { checked: 0, failures: [] };
  const cols = (db.exec(`PRAGMA table_info(clinical_guidelines)`)[0]?.values ?? []).map((v: any[]) => String(v[1]));
  const f: string[] = [];
  // 旧列名 pattern 不得再存在（曾把「症状及体征」整段当证型展示给用户）
  if (cols.includes("pattern")) f.push("clinical_guidelines 仍存在 pattern 列（语义错标）");
  if (!cols.includes("symptoms_signs")) return { checked: 0, failures: ["缺 symptoms_signs 列"] };
  const rows = all("SELECT source_row,symptoms_signs FROM clinical_guidelines");
  const nz = (s: unknown) => String(s ?? "").replace(/\s+/g, "");
  let same = 0, diff = 0;
  for (const [sr, v] of rows) {
    const src = XLSX[Number(sr) - 1]?.[3] ?? "";
    if (!nz(src) && !nz(v)) { same++; continue; }
    if (nz(v) === nz(src)) same++; else diff++;
  }
  if (diff > 0) f.push(`${diff} 行 symptoms_signs 与源表第 3 列不一致`);
  return { checked: rows.length, failures: cap(f), note: `${same}/${rows.length} 行与源表第 3 列逐字一致（前向填充后）` };
});

check("G5", "指南", "guideline_points 外键 + 字面可溯源", "must", () => {
  const rows = all("SELECT g.guideline_id,g.point_code,g.role,c.points_raw,c.points_json,p.name FROM guideline_points g JOIN clinical_guidelines c ON c.id=g.guideline_id JOIN points p ON p.code=g.point_code");
  const f: string[] = [];
  let variant = 0;
  for (const [gid, code, role, raw, pjson, name] of rows) {
    if (!byCode.has(String(code))) f.push(`${gid} ${code} 不存在`);
    if (!["main", "adjunct"].includes(String(role))) f.push(`${gid} role=${role}`);
    const nm = String(name);
    const rawS = toSimp(String(raw ?? "")).replace(/醪/g, "髎").replace(/腧/g, "俞").replace(/谿/g, "溪");

    // variant（等长差一字）必须能证明是同一穴的异体：原词与正名首尾字相同
    let hit: any = null;
    try { hit = JSON.parse(String(pjson ?? "[]")).find((x: any) => x.code === code && x.role === role); } catch { /* 下方按无依据处理 */ }
    if (hit?.how === "variant") {
      variant++;
      const a = pointNameKey(toSimp(String(hit.src ?? "")));
      const b = pointNameKey(nm);
      const same = a.length === b.length && a.length >= 3 && a[0] === b[0] && a[a.length - 1] === b[b.length - 1];
      if (!same) f.push(`${gid} ${code}(${nm}) 的 variant 原词「${hit.src}」与正名不满足首尾同字`);
      if (rawS.includes(pointNameKey(nm))) f.push(`${gid} ${code} 正名已在原文出现，却标为 variant`);
      continue;
    }

    // 其余：穴名、别名、省称（≥2 字前缀/后缀，如 百劳→颈百劳、金津→金津玉液）都应能在原文找到
    const shorts: string[] = [];
    for (let i = 2; i < nm.length; i++) shorts.push(nm.slice(0, i), nm.slice(nm.length - i));
    const variants = new Set([
      nm, nm.replace(/\s/g, ""), ...shorts,
      ...(byCode.get(String(code))?.aliases ? JSON.parse(byCode.get(String(code))!.aliases!) : []),
    ].map((x) => toSimp(String(x))));
    if (![...variants].some((v) => v && rawS.includes(v))) f.push(`${gid} ${code}(${nm}) 在 points_raw 无字面依据`);
  }
  return { checked: rows.length, failures: cap(f), note: `其中 variant（异体/错字）${variant} 条，已逐条校验首尾同字` };
});

check("G6", "指南", "grade 与推荐建议内标记一致", "must", () => {
  const rows = all("SELECT id,grade,recommendation FROM clinical_guidelines");
  const f: string[] = [];
  const VALID = /^(1A|1B|1C|1D|2A|2B|2C|2D)$/;
  for (const [id, grade, rec] of rows) {
    const g = String(grade ?? "").trim();
    if (g && !VALID.test(g)) f.push(`${id} grade=${g}`);
    const m = /GRADE\s*([12][A-D])/i.exec(String(rec ?? ""));
    if (m && g && m[1].toUpperCase() !== g.toUpperCase()) f.push(`${id} grade=${g} 但推荐建议为 ${m[1]}`);
    if (m && !g) f.push(`${id} 推荐建议有 ${m[1]} 但 grade 为空`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("G7", "指南", "未映射词结构合法 + 未识别率", "warn", () => {
  const rows = all("SELECT id,points_unmapped FROM clinical_guidelines WHERE points_unmapped IS NOT NULL AND points_unmapped NOT IN ('','[]')");
  const f: string[] = [];
  const KINDS = new Set(["ashi", "ear", "organ", "meridian", "symptom", "pattern", "text", "unknown"]);
  let unknown = 0, total = 0;
  const unkTop = new Map<string, number>();
  for (const [id, u] of rows) {
    let arr: any[] = [];
    try { arr = JSON.parse(String(u)); } catch { f.push(`${id} points_unmapped 非 JSON`); continue; }
    if (!Array.isArray(arr)) { f.push(`${id} points_unmapped 非数组`); continue; }
    for (const x of arr) {
      total++;
      const k = typeof x === "string" ? "" : String(x.kind ?? "");
      if (!KINDS.has(k)) f.push(`${id} 非法 kind「${k}」`);
      if (k === "unknown") { unknown++; unkTop.set(String(x.text), (unkTop.get(String(x.text)) ?? 0) + 1); }
    }
  }
  const rate = total ? unknown / total : 0;
  // 未识别 ≠ 错误：宁可标 unknown 也不能猜。这里只告警，不判失败。
  const top = [...unkTop].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([t, n]) => `${t}×${n}`).join(" ");
  return { checked: total, failures: cap(f), note: `unknown ${unknown}/${total} = ${(rate * 100).toFixed(1)}%；高频：${top}` };
});

// ============================================================
// H. 解剖 / 其他
// ============================================================
check("H1", "解剖", "anatomy_parts 归属/计数/包围盒", "must", () => {
  const systems = new Set(all("SELECT id FROM anatomy_systems").map((r) => String(r[0])));
  const rows = all("SELECT id,name,system,bounds_min,bounds_max,vertex_count,index_count FROM anatomy_parts");
  const f: string[] = [];
  const seen = new Set<string>();
  for (const [id, name, sys, bmin, bmax, vc, ic] of rows) {
    if (seen.has(String(id))) f.push(`${id} 重复`);
    seen.add(String(id));
    if (!systems.has(String(sys))) f.push(`${id} system=${sys}`);
    if (!(Number(vc) > 0) || !(Number(ic) > 0)) f.push(`${id} 顶点/索引数异常`);
    try {
      const a = JSON.parse(String(bmin)), b = JSON.parse(String(bmax));
      if (a.some((v: number, i: number) => v > b[i])) f.push(`${id} bounds_min > max`);
    } catch { if (bmin != null) f.push(`${id} bounds 非 JSON`); }
  }
  return { checked: rows.length, failures: cap(f) };
});

check("H2", "其他", "char_simp 与 opencc 一致", "must", () => {
  const rows = all("SELECT trad,simp FROM char_simp");
  const f: string[] = [];
  const seen = new Set<string>();
  for (const [t, s] of rows) {
    if (seen.has(String(t))) f.push(`${t} 重复`);
    seen.add(String(t));
    if (toSimp(String(t)) !== String(s)) f.push(`${t}→库内 ${s}，opencc=${toSimp(String(t))}`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("H3", "其他", "point_duplicates 指向有效主编码", "must", () => {
  const rows = all("SELECT point_code,canonical_code,reason FROM point_duplicates");
  const f: string[] = [];
  for (const [a, b, r] of rows) {
    if (!byCode.has(String(a))) f.push(`${a} 不存在`);
    if (!byCode.has(String(b))) f.push(`${b} 不存在`);
    if (String(a) === String(b)) f.push(`${a} 指向自己`);
    if (!String(r ?? "").trim()) f.push(`${a} 无理由`);
  }
  return { checked: rows.length, failures: cap(f) };
});

check("H4", "其他", "relations.json 与 DB 一致", "must", () => {
  const rj = JSON.parse(readFileSync(join(DATA_DIR, "relations.json"), "utf-8"));
  const f: string[] = [];
  const pr = Object.keys(rj.pointRelations ?? {});
  if (pr.length !== P.length) f.push(`pointRelations ${pr.length} ≠ 穴位 ${P.length}`);
  for (const k of pr) if (!byCode.has(k)) f.push(`pointRelations 含未知穴 ${k}`);
  const nCombo = one("SELECT COUNT(*) FROM combinations");
  if ((rj.diseases ?? []).length !== nCombo) f.push(`diseases ${(rj.diseases ?? []).length} ≠ combinations ${nCombo}`);
  for (const d of rj.diseases ?? []) {
    for (const pt of d.points ?? []) if (!byCode.has(String(pt.code))) f.push(`病「${d.name}」含未知穴 ${pt.code}`);
  }
  return { checked: pr.length, failures: cap(f) };
});

check("H5", "其他", "古籍 52 卷文件与字符数完整", "must", () => {
  const man = JSON.parse(readFileSync(join(DATA_DIR, "books", "manifest.json"), "utf-8"));
  const f: string[] = [];
  let vols = 0, chars = 0;
  for (const b of man.books) {
    for (const v of b.volumes) {
      vols++;
      chars += v.chars;
      const p = join(DATA_DIR, "books", b.id, `v${v.vol}.json`);
      if (!existsSync(p)) { f.push(`缺文件 ${b.id}/v${v.vol}.json`); continue; }
      const j = JSON.parse(readFileSync(p, "utf-8"));
      const actual = (j.sections ?? []).reduce((s: number, x: any) => s + (x.paragraphs ?? []).join("").length, 0);
      if (v.chars && Math.abs(actual - v.chars) / v.chars > 0.01) f.push(`${b.id} 卷${v.vol} 字符 ${actual} ≠ manifest ${v.chars}`);
    }
  }
  if (vols !== 52) f.push(`卷数 ${vols} ≠ 52`);
  return { checked: vols, failures: cap(f), note: `合计 ${chars} 字` };
});

check("H6", "其他", "空表不得被展示", "must", () => {
  const f: string[] = [];
  for (const t of ["innervation", "section_points"]) {
    if (!hasTable(t)) continue;
    const n = one(`SELECT COUNT(*) FROM ${t}`);
    if (n !== 0) f.push(`${t} 有 ${n} 行，需确认展示逻辑`);
  }
  return { checked: 2, failures: cap(f) };
});

// ============================================================
// 输出
// ============================================================
const must = results.filter((r) => r.severity === "must");
const failMust = must.filter((r) => !r.ok);
const failWarn = results.filter((r) => r.severity === "warn" && !r.ok);
const unver = results.filter((r) => r.severity === "unverifiable");

let lastGroup = "";
console.log("\n=== 数据事实核验 ===\n");
for (const r of results) {
  const g = r.group === lastGroup ? "" : r.group;
  lastGroup = r.group;
  const badge = r.severity === "unverifiable" ? "N/A " : r.ok ? "PASS" : r.severity === "must" ? "FAIL" : "WARN";
  console.log(`${badge} [${r.id}] ${g.padEnd(3)} ${r.name}  (checked ${r.checked})`);
  if (!r.ok || VERBOSE) {
    for (const x of r.failures) console.log(`      · ${x}`);
  }
  if (r.note) console.log(`      note: ${r.note}`);
}
console.log("\n" + "-".repeat(96));
console.log(`断言 ${results.length} 条：must ${must.length}（失败 ${failMust.length}）· warn ${results.filter(r=>r.severity==="warn").length}（失败 ${failWarn.length}）· 未核验 ${unver.length}`);

// 机器可读报告
const outDir = join(PROJECT_ROOT, "docs", "progress");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "audit-facts.json"), JSON.stringify({
  generatedAt: new Date().toISOString(),
  summary: { total: results.length, must: must.length, mustFailed: failMust.length, warnFailed: failWarn.length, unverifiable: unver.length },
  results,
}, null, 2), "utf-8");
console.log(`报告：docs/progress/audit-facts.json`);

if (failMust.length) process.exitCode = 1;
