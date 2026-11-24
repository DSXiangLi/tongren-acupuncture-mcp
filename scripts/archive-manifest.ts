/**
 * archive-manifest.ts — 归档资产登记与校验
 *
 * 职责：给 data/archive/ 与 ref/standards/ 下的每个原始资产算 sha256，
 *       写进 data/archive/MANIFEST.json，保证「原始数据可追溯、可复现」。
 *
 * Usage:
 *   npx tsx scripts/archive-manifest.ts          生成/更新 MANIFEST.json
 *   npx tsx scripts/archive-manifest.ts --verify 只校验，不写文件（哈希不符退出码 1）
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const ARCHIVE_DIR = join(ROOT, "data", "archive");
const MANIFEST_PATH = join(ARCHIVE_DIR, "MANIFEST.json");
const VERIFY = process.argv.includes("--verify");

type Tier = "A" | "B" | "C";

interface Asset {
  asset_id: string;
  source_id: string;
  path: string;
  bytes: number;
  sha256: string;
  license: string;
  tier: Tier;
  url?: string;
  locator?: string;
  note?: string;
}

/** ref/ 下的外部资产：只登记，不复制（Tier B/C） */
const REF_ASSETS: Omit<Asset, "bytes" | "sha256">[] = [
  {
    asset_id: "who-2008-pdf", source_id: "src.who.2008",
    path: "ref/standards/who_2008.pdf", license: "lic.who", tier: "B",
    url: "https://iris.who.int/handle/10665/353407",
    note: "361 穴定位扫描件，仅核对用，不再分发",
  },
  {
    asset_id: "gbt12346-2021-pdf", source_id: "src.gbt12346.2021",
    path: "ref/standards/gbt12346-2021.pdf", license: "lic.gb", tier: "B",
    note: "48 页扫描件，无文字层，需 OCR/看图核对",
  },
  {
    asset_id: "gbt40997-2021-preview-pdf", source_id: "src.gbt40997.2021",
    path: "ref/standards/gbt40997-2021.pdf", license: "lic.gb", tier: "B",
    note: "仅前 3 页预览；全文需在 openstd 逐页核对",
  },
  {
    asset_id: "jicheng-dcd-vol9", source_id: "src.dcd",
    path: "ref/jicheng/book/針灸大成/9.txt", license: "lic.cc0", tier: "B",
    locator: "卷九",
    note: "CC0 整理本；卷九含治症總要 151 条",
  },
  {
    asset_id: "acu361-points", source_id: "src.acu361",
    path: "ref/Acu361/data/points.csv", license: "lic.cc-by-sa", tier: "B",
    url: "https://github.com/Elwyn921/Acu361",
    note: "670 个 3D 点（mm），CC BY-SA 需署名",
  },
];

function sha256File(p: string): string {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function sourceIdOf(file: string, text: string): string {
  const m = text.match(/^source_id:\s*(\S+)/m);
  if (m) return m[1];
  const rel = relative(ARCHIVE_DIR, file).replace(/\\/g, "/");
  if (rel.startsWith("classics/dcd/")) return "src.dcd";
  return "src.unknown";
}

const assets: Asset[] = [];

// Tier A：随仓库提交的归档片段
for (const file of walk(ARCHIVE_DIR)) {
  if (file.endsWith("MANIFEST.json")) continue;
  if (/(^|[\\/])README\.md$/.test(file)) continue;
  const text = file.endsWith(".md") ? readFileSync(file, "utf-8") : "";
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const loc = text.match(/^locator:\s*(.+)$/m)?.[1]?.trim();
  const lic = text.match(/^license:\s*(\S+)/m)?.[1] ?? "lic.none";
  assets.push({
    asset_id: rel.replace(/^data\/archive\//, "").replace(/\.[^.]+$/, ""),
    source_id: sourceIdOf(file, text),
    path: rel,
    bytes: statSync(file).size,
    sha256: sha256File(file),
    license: lic,
    tier: "A",
    locator: loc,
    note: text.match(/^note:\s*(.+)$/m)?.[1]?.trim(),
  });
}

// Tier B/C：ref/ 外部资产（存在才登记）
for (const meta of REF_ASSETS) {
  const abs = join(ROOT, meta.path);
  if (!existsSync(abs)) continue;
  assets.push({ ...meta, bytes: statSync(abs).size, sha256: sha256File(abs) });
}

assets.sort((a, b) => a.path.localeCompare(b.path));

if (VERIFY) {
  if (!existsSync(MANIFEST_PATH)) {
    console.error("缺少 MANIFEST.json，先运行 npm run archive");
    process.exit(1);
  }
  const old = JSON.parse(readFileSync(MANIFEST_PATH, "utf-8")) as { assets: Asset[] };
  const byPath = new Map(old.assets.map((a) => [a.path, a]));
  let bad = 0;
  for (const a of assets) {
    const o = byPath.get(a.path);
    if (!o) { console.log(`新增未登记: ${a.path}`); bad++; continue; }
    if (o.sha256 !== a.sha256) { console.log(`哈希不符: ${a.path}\n  期望 ${o.sha256}\n  实际 ${a.sha256}`); bad++; }
  }
  console.log(bad === 0 ? `校验通过：${assets.length} 个资产` : `校验失败：${bad} 项`);
  process.exit(bad === 0 ? 0 : 1);
}

mkdirSync(ARCHIVE_DIR, { recursive: true });
const manifest = {
  generated_at: new Date().toISOString(),
  policy: {
    A: "随仓库提交的原始片段（不可变，逐字保留）",
    B: "ref/ 下可重建的外部资产（不入库，登记哈希）",
    C: "仅有元数据的外部资源（无法下载或体量过大）",
  },
  count: assets.length,
  assets,
};
writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n");
console.log(`已登记 ${assets.length} 个资产 → data/archive/MANIFEST.json`);
for (const a of assets) console.log(`  [${a.tier}] ${a.path}  ${(a.bytes / 1024).toFixed(0)}KB  ${a.sha256.slice(0, 12)}…`);
