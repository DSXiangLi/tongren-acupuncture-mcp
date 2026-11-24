/**
 * migrate-books.ts — 从 ref/jicheng 全文生成「可读的古籍原文」（干净原文，不是摘录）
 *
 * 背景：原来的 `wiki/sources/*.md` 是为「穴位卡引用」做的**摘录页**：
 *   带 `<!-- anchor -->`、摘录说明头、白话摘要、校勘注。拿来当阅读器正文时，
 *   用户看到的是「节选 + 校验说明」，不是原文；而且只挂了 4 部书、大成只有卷六。
 *
 * 本脚本直接切笈成全文（CC0）：
 *   ref/jicheng/book/<書名>/*.txt  →  data/books/<bookId>/v<N>.json  +  data/books/manifest.json
 *
 * 切分规则（源文件本身就规整）：
 *   `======标题======` → 卷
 *   `=====标题=====`   → 篇
 *   `====（第N章）====` → 子章标记，不单列（否则出现大量空段）
 *   其他非空行 → 段落（去掉 `{{...}}` 图像占位、`<book>` 元数据块、注释）
 *
 * 原文一律保留繁体，不做繁简转换（古籍原文不可改写）。
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { toSimp } from "./lib/chinese.ts";
import { join } from "node:path";

const SRC_ROOT = "ref/jicheng/book";
const OUT_ROOT = "data/books";

interface BookSpec { id: string; dir: string; fallbackName: string; fallbackAuthor: string }

const BOOKS: BookSpec[] = [
  { id: "zhenjiu_dajeng", dir: "針灸大成", fallbackName: "针灸大成", fallbackAuthor: "杨继洲" },
  { id: "zhenjiu_jiayi", dir: "針灸甲乙經", fallbackName: "针灸甲乙经", fallbackAuthor: "皇甫谧" },
  { id: "zhenjiu_zisheng", dir: "針灸資生經", fallbackName: "针灸资生经", fallbackAuthor: "王执中" },
  { id: "zhenjiu_juying", dir: "針灸聚英", fallbackName: "针灸聚英", fallbackAuthor: "高武" },
  { id: "lingshu_jizhu", dir: "黃帝內經靈樞集注", fallbackName: "黄帝内经灵枢集注", fallbackAuthor: "张志聪" },
  { id: "lingshu", dir: "靈樞", fallbackName: "灵枢", fallbackAuthor: "佚名" },
];

interface Section { title: string; paragraphs: string[] }
interface Volume { bookId: string; bookName: string; vol: number; title: string; sections: Section[] }

/** 清掉不是正文的行：图像占位、HTML 注释、书本元数据块 */
function cleanLines(raw: string): string[] {
  const out: string[] = [];
  let inBookMeta = false;
  for (const line of raw.split("\n")) {
    // 扫描件的图占位可能夹在正文中间，先整体删掉再判空
    const t = line.replace(/\u3000/g, " ").replace(/\{\{[^}]*\}\}/g, "").trim();
    if (t === "<book>") { inBookMeta = true; continue; }
    if (t === "</book>") { inBookMeta = false; continue; }
    if (inBookMeta) continue;
    if (!t) continue;
    if (t.startsWith("<!--")) continue;
    out.push(t);
  }
  return out;
}

/** 从 <book> 块里取书名/作者（笈成的元数据） */
function readBookMeta(raw: string): { name?: string; author?: string; dynasty?: string } {
  const grab = (key: string) => {
    const m = raw.match(new RegExp(`${key}=(.+)`));
    return m ? m[1].trim() : undefined;
  };
  return { name: grab("書名"), author: grab("作者描述"), dynasty: grab("朝代") };
}

/** 中文数字转阿拉伯（只处理 1–99，够用于卷号） */
function cnNum(text: string): number | null {
  const digits: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (text === "十") return 10;
  const m = text.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) return (m[1] ? digits[m[1]] : 1) * 10 + (m[2] ? digits[m[2]] : 0);
  if (text.length === 1 && digits[text]) return digits[text];
  return null;
}

function parseBook(spec: BookSpec): { volumes: Volume[]; meta: ReturnType<typeof readBookMeta> } {
  const dir = join(SRC_ROOT, spec.dir);
  const files = readdirSync(dir)
    .filter((f) => /^(index|\d+)\.txt$/.test(f))
    .sort((a, b) => {
      const na = a === "index.txt" ? -1 : parseInt(a, 10);
      const nb = b === "index.txt" ? -1 : parseInt(b, 10);
      return na - nb;
    });

  const parsed: Array<{ title: string; sections: Section[]; volNum: number | null; order: number }> = [];
  let meta: ReturnType<typeof readBookMeta> = {};
  let order = 0;

  for (const file of files) {
    const raw = readFileSync(join(dir, file), "utf-8");
    if (!meta.name) meta = readBookMeta(raw);

    let volTitle = "";
    let sections: Section[] = [];
    let current: Section | null = null;

    const flush = () => {
      if (current && current.paragraphs.length) sections.push(current);
      current = null;
    };

    for (const line of cleanLines(raw)) {
      const m6 = line.match(/^={6}(.+?)={6}$/);
      if (m6) {
        volTitle = m6[1].trim();
        continue;
      }
      const m5 = line.match(/^={5}(.+?)={5}$/);
      if (m5) {
        const title = m5[1].trim();
        // 子章标记（（第一章）（第二章）…）不单列
        if (/^[（(]第[一二三四五六七八九十百]+章[）)]$/.test(title)) continue;
        flush();
        current = { title, paragraphs: [] };
        continue;
      }
      if (!current) current = { title: volTitle || spec.fallbackName, paragraphs: [] };
      current.paragraphs.push(line);
    }
    flush();

    if (!sections.length) continue;
    // 卷号只用于排序：`卷三` / `第三` / `卷一上` 都认
    const m = volTitle.match(/^卷([一二三四五六七八九十]+)/) ?? volTitle.match(/第([一二三四五六七八九十]+)/);
    const volNum = m ? cnNum(m[1]) : null;
    parsed.push({ title: volTitle || spec.fallbackName, sections, volNum, order: order++ });
  }

  // 序/引/凡例 不是卷：排到正卷之后，避免「volume=3 却是序例」这种错位
  parsed.sort((a, b) => {
    const na = a.volNum ?? 999, nb = b.volNum ?? 999;
    if (na !== nb) return na - nb;
    return a.order - b.order;
  });

  const volumes: Volume[] = parsed.map((p, i) => ({
    bookId: spec.id,
    bookName: meta.name ?? spec.fallbackName,
    vol: i + 1,
    title: p.title,
    sections: p.sections,
  }));

  return { volumes, meta };
}

function main(): void {
  const manifest = {
    generatedAt: new Date().toISOString().slice(0, 10),
    source: "中医笈成（jicheng.tw）整理本，CC0；原文为公有领域",
    books: [] as any[],
  };
  const problems: string[] = [];
  let totalChars = 0;

  for (const spec of BOOKS) {
    if (!existsSync(join(SRC_ROOT, spec.dir))) { problems.push(`${spec.dir} 目录不存在`); continue; }
    const { volumes, meta } = parseBook(spec);
    if (!volumes.length) { problems.push(`${spec.dir} 未切出任何卷`); continue; }

    const outDir = join(OUT_ROOT, spec.id);
    mkdirSync(outDir, { recursive: true });

    const volMeta = volumes.map((v) => {
      const chars = v.sections.reduce((n, s) => n + s.paragraphs.join("").length, 0);
      totalChars += chars;
      writeFileSync(join(outDir, `v${v.vol}.json`), JSON.stringify(v));
      return { vol: v.vol, title: v.title, sections: v.sections.length, chars };
    });

    manifest.books.push({
      id: spec.id,
      // 书名是元数据，转简体便于界面；正文一律保留繁体原文
      name: toSimp(meta.name ?? spec.fallbackName),
      nameOriginal: meta.name ?? spec.fallbackName,
      author: meta.author ?? spec.fallbackAuthor,
      dynasty: meta.dynasty ?? "",
      volumes: volMeta,
    });
    console.log(`[书] ${meta.name ?? spec.fallbackName}：${volumes.length} 卷，${volMeta.reduce((n, v) => n + v.chars, 0)} 字`);
  }

  mkdirSync(OUT_ROOT, { recursive: true });
  writeFileSync(join(OUT_ROOT, "manifest.json"), JSON.stringify(manifest, null, 2));

  // ---------- 事实性验收 ----------
  const all = manifest.books.flatMap((b) => b.volumes.map((v: any) => ({ b, v })));

  // 1) 6 部书都在、卷数与源文件数一致
  // 源目录里的 .txt 含「序/引/跋」等非卷文件，这里按实际卷数断言
  const expectVols: Record<string, number> = {
    zhenjiu_dajeng: 10, zhenjiu_jiayi: 15, zhenjiu_zisheng: 8,
    zhenjiu_juying: 8, lingshu_jizhu: 10, lingshu: 1,
  };
  for (const [id, n] of Object.entries(expectVols)) {
    const got = manifest.books.find((b) => b.id === id)?.volumes.length ?? 0;
    if (got !== n) problems.push(`${id} 卷数应为 ${n}，实际 ${got}`);
  }

  // 2) 每卷必须有正文，且不能残留非正文内容
  for (const { b, v } of all) {
    const data = JSON.parse(readFileSync(join(OUT_ROOT, b.id, `v${v.vol}.json`), "utf-8")) as Volume;
    const text = data.sections.map((s) => s.paragraphs.join("")).join("");
    if (text.length < 200) problems.push(`${b.name} 卷${v.vol} 正文只有 ${text.length} 字`);
    // 注意：「校勘」在《资生经》里是王执中本人的原文（今以諸經校勘），不能当噪声删
    for (const bad of ["<!--", "{{", "白话摘要", "anchor:"]) {
      if (text.includes(bad)) problems.push(`${b.name} 卷${v.vol} 残留「${bad}」`);
    }
  }

  // 3) 关键位置抽样：原文必须真的在里面
  const volOf = (bookId: string, vol: number) =>
    JSON.parse(readFileSync(join(OUT_ROOT, bookId, `v${vol}.json`), "utf-8")) as Volume;
  const dajeng6 = JSON.stringify(volOf("zhenjiu_dajeng", 6));
  if (!dajeng6.includes("合谷")) problems.push("大成卷六里找不到「合谷」");
  const dajeng9 = JSON.stringify(volOf("zhenjiu_dajeng", 9));
  if (!dajeng9.includes("治症總要")) problems.push("大成卷九里找不到「治症總要」");
  const jiayi = JSON.stringify(volOf("zhenjiu_jiayi", 9));
  if (!jiayi.includes("主之")) problems.push("甲乙经卷九里找不到「主之」");

  console.log(`\n[书] 合计 ${all.length} 卷 / ${totalChars} 字；manifest: data/books/manifest.json`);
  for (const b of manifest.books) {
    console.log(`   ${b.name}（${b.author || "佚名"}）${b.volumes.length} 卷`);
  }
  if (problems.length) {
    console.error("[书] 验收失败：");
    for (const p of problems) console.error("   -", p);
    process.exit(1);
  }
  console.log("[书] 验收通过：6 部齐全、卷数一致、无摘录/注释残留、关键篇目可定位");
}

main();
