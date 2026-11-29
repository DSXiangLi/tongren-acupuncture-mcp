/**
 * audit-layout.ts — 数据落位校验（规范 docs/design/22 的可执行部分）
 *
 * 只做「结构/落位」检查，不做覆盖率（那是 audit-data.ts）也不做界面（那是 test:ui）。
 * 任何一条不过 → 退出码 1。
 *
 * 七条断言：
 *   1. data/books/manifest.json 存在，≥1 部书；卷目录与磁盘文件一一对应
 *   2. wiki/sources 不存在（原文只在 data/books）
 *   3. ref/ 每个子目录在 ref/MANIFEST.md 有登记；legacy-excerpts 有 README
 *   4. package.json 里每个 scripts/*.ts 目标存在
 *   5. point_classics.book_id ⊆ manifest 书 id（不能引用不存在的书）
 *   6. 运行时目录不得出现 docs/source/（AGPL 项目只在构建期用）
 *   7. README 必须提到 data/books 与 ref/MANIFEST.md
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import initSqlJs from "sql.js";
import { loadSkinSurface, closestOnSkin } from "./lib/skin-surface.ts";

const ROOT = process.cwd();
const rows: Array<[string, string, boolean, string]> = [];
const add = (name: string, detail: string, ok: boolean) => rows.push([name, detail, ok, ok ? "✔" : "✘"]);

void (async () => {
  // ---------- 1. 书目与磁盘 ----------
  const manifestPath = join(ROOT, "data/books/manifest.json");
  const manifest = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, "utf-8"))
    : { books: [] };
  const books: any[] = manifest.books ?? [];
  add("1.1 书目存在", `data/books/manifest.json（${books.length} 部）`, books.length > 0);

  let volMismatch: string[] = [];
  let volTotal = 0;
  for (const b of books) {
    const dir = join(ROOT, "data/books", b.id);
    if (!existsSync(dir)) { volMismatch.push(`${b.id} 目录缺失`); continue; }
    const files = readdirSync(dir).filter((f) => /^v\d+\.json$/.test(f));
    volTotal += files.length;
    const declared = new Set(b.volumes.map((v: any) => `v${v.vol}.json`));
    for (const f of files) if (!declared.has(f)) volMismatch.push(`${b.id}/${f} 未在 manifest`);
    for (const d of declared) if (!files.includes(d as string)) volMismatch.push(`${b.id}/${d} 文件缺失`);
  }
  add("1.2 卷目录与磁盘一致", `${books.length} 部 / ${volTotal} 卷${volMismatch.length ? "：" + volMismatch.slice(0, 3).join("；") : ""}`,
    volMismatch.length === 0);

  // ---------- 2. wiki/sources 必须为空 ----------
  const sourcesDir = join(ROOT, "wiki/sources");
  add("2. wiki 不得存原文摘录", sourcesDir, !existsSync(sourcesDir));

  // ---------- 3. ref 登记 ----------
  const refDir = join(ROOT, "ref");
  const refManifest = existsSync(join(refDir, "MANIFEST.md")) ? readFileSync(join(refDir, "MANIFEST.md"), "utf-8") : "";
  const unregistered = readdirSync(refDir).filter((n) => {
    const p = join(refDir, n);
    if (!statSync(p).isDirectory()) return false;
    return !refManifest.includes(n);
  });
  add("3.1 ref 目录全部登记", unregistered.length ? `未登记：${unregistered.join("、")}` : "全部在 ref/MANIFEST.md",
    unregistered.length === 0);
  add("3.2 legacy-excerpts 有限制说明",
    "只参考、不入库、不分发",
    existsSync(join(refDir, "legacy-excerpts/README.md"))
    && readFileSync(join(refDir, "legacy-excerpts/README.md"), "utf-8").includes("不得"));

  // ---------- 4. npm scripts 目标存在 ----------
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
  const missing: string[] = [];
  for (const [name, cmd] of Object.entries(pkg.scripts as Record<string, string>)) {
    const m = String(cmd).match(/scripts\/[\w.-]+\.ts/);
    if (m && !existsSync(join(ROOT, m[0]))) missing.push(`${name} → ${m[0]}`);
  }
  add("4. npm 脚本无失效目标", missing.length ? missing.join("；") : `${Object.keys(pkg.scripts).length} 个命令全部有效`,
    missing.length === 0);

  // ---------- 5. point_classics 的书必须在 manifest 里 ----------
  const SQL = await initSqlJs();
  const db = new SQL.Database(readFileSync(join(ROOT, "data/tcm.db")));
  const bookIds = new Set(books.map((b) => b.id));
  const classicBooks = (db.exec("SELECT DISTINCT book_id FROM point_classics")[0]?.values ?? []).map((r) => String(r[0]));
  const unknown = classicBooks.filter((id) => !bookIds.has(id));
  add("5. 条文引用的书都在书目里", unknown.length ? `未知书：${unknown.join("、")}` : `${classicBooks.length} 部：${classicBooks.join("、")}`,
    unknown.length === 0);

  // ---------- 6. 运行时不得依赖 docs/source ----------
  const runtimeHits: string[] = [];
  for (const dir of ["server", "src"]) {
    for (const f of readdirSync(join(ROOT, dir))) {
      if (!/\.(ts|tsx)$/.test(f)) continue;
      const text = readFileSync(join(ROOT, dir, f), "utf-8");
      if (text.includes("docs/source")) runtimeHits.push(`${dir}/${f}`);
    }
  }
  add("6. 运行时不含 docs/source 路径", runtimeHits.length ? runtimeHits.join("、") : "server/ 与 src/ 均无",
    runtimeHits.length === 0);

  // ---------- 7. 开发者文档提到规范入口 ----------
  // 2026-11-26 起判据从 README.md 改为 AGENTS.md：README 面向使用者（功能、用法、数据表），
  // 设计文档/目录结构/脚本命令属于开发者内容，统一收在 AGENTS.md。
  // 校验的实质没变——书目清单、外部参考登记、数据分层规范仍必须在公开文档里可查。
  const devDoc = readFileSync(join(ROOT, "AGENTS.md"), "utf-8");
  add("7. AGENTS.md 登记数据规范与清单", "data/books + ref/MANIFEST.md + 22-数据分层",
    devDoc.includes("data/books") && devDoc.includes("ref/MANIFEST.md") && devDoc.includes("22-数据分层"));

  // ---------- 8. 经络路径贴肤（docs/design/26 §3） ----------
  // 判据：数据顶点到皮肤的抽样中位数 ≤ 0.002（世界单位≈米）。
  // 改前是恒定 0.0040（tcm-3d 烘死的 4mm 偏移），会让加粗后的经络管像浮在体外。
  try {
    const skin = loadSkinSurface(ROOT);
    const ms = JSON.parse(readFileSync(join(ROOT, "data/models/meridian-surface.json"), "utf-8"));
    const paths: Array<{ id: string; vertices: number[]; normals?: number[] }> = ms.paths ?? [];
    const noNormals = paths.filter((p) => !p.normals || p.normals.length !== p.vertices.length).map((p) => p.id);
    const ds: number[] = [];
    // 抽样：每条路径最多取 12 个顶点（全量 1 万点 × 5368 面会把审计拖到十几秒）
    for (const p of paths) {
      const n = p.vertices.length / 3;
      const step = Math.max(1, Math.floor(n / 12));
      for (let i = 0; i < n; i += step) {
        const h = closestOnSkin(skin, p.vertices[i * 3], p.vertices[i * 3 + 1], p.vertices[i * 3 + 2]);
        ds.push(h.d);
      }
    }
    ds.sort((a, b) => a - b);
    const med = ds.length ? ds[ds.length >> 1] : 1;
    add(
      "8. 经络路径贴肤（顶点离皮肤 med ≤ 0.002）",
      `med=${med.toFixed(4)} n=${ds.length}${noNormals.length ? ` · 缺 normals：${noNormals.slice(0, 3).join("、")}` : ""}`,
      noNormals.length === 0 && med <= 0.002,
    );

    // ---------- 9. 经络小断点（docs/progress/2026-11-28 §F） ----------
    // 0.03–0.12m 的意外断点由 scripts/bridge-meridian-gaps.ts 沿皮肤桥接。
    // 指缝/关节处弦从两指之间穿过，最近皮肤只会回到两侧端点（插了也还是断），
    // 这类「退化断点」保留并靠端帽收口；当前 8 处（SI 4 / KI 4），超过就是桥接脚本没跑或跑坏了。
    let small = 0, big = 0, frontBig = 0;
    for (const p of paths) {
      const v = p.vertices;
      for (let i = 3; i < v.length; i += 3) {
        const d = Math.hypot(v[i] - v[i - 3], v[i + 1] - v[i - 2], v[i + 2] - v[i - 1]);
        if (d > 0.03 && d <= 0.12) small++;
        else if (d > 0.12) {
          big++;
          // 前侧（中下腹）大断点必须为 0；背侧支脉仍允许保留
          if (v[i + 2] > 0 && v[i - 1] > 0) frontBig++;
        }
      }
    }
    add(
      "9. 经络断点（小断点 ≤8 / 前腹大断点 0）",
      `small=${small} big=${big} frontBig=${frontBig}（big 为背侧支脉，靠端帽收口）`,
      small <= 8 && frontBig === 0,
    );
  } catch (e) {
    add("8. 经络路径贴肤（顶点离皮肤 med ≤ 0.002）", `无法测量：${String(e).slice(0, 80)}`, false);
  }

  // ---------- 输出 ----------
  const width = Math.max(...rows.map((r) => r[0].length));
  for (const [name, detail, , mark] of rows) {
    console.log(`${mark} ${name.padEnd(width)}  ${detail}`);
  }
  const failed = rows.filter((r) => !r[2]);
  console.log(`\n[落位] ${rows.length - failed.length}/${rows.length} 通过`);
  if (failed.length) {
    console.error("[落位] 失败项：" + failed.map((f) => f[0]).join("；"));
    console.error("规范见 docs/design/22-数据分层与清理规范.md");
    process.exit(1);
  }
})();
